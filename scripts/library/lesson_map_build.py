#!/usr/bin/env python3
"""听到课程短号 -> 资源库讲道 id 的映射（多信号匹配，把握低的宁可不挂）。

为什么要有：课页的「相关讲道 / 相关主题」要先知道这一课对应资源库里哪一篇讲道。老办法只认课里带的原讲道网址（约 115 课），
其余 7000 多课对不上。这里用多个信号（硬关联 + 日期 + 标题 + 主经文 + 讲员）把课和讲道对起来：

  硬关联（直接指向某一篇）  语料库记录的课短号 / 朗读文件名里的讲道编号 / 官方中文音频地址里的讲道编号
  印证信号                  日期相同、标题相近（简繁统一后字二元组相似度）、主经文范围重合、讲员一致
  没有硬关联的课            在同一讲员的讲道里按日期 + 标题 + 主经文打分，要求第一名明显高于第二名

规则：硬关联遇到明确矛盾（日期不同且标题也不像，或经文书卷不同）不挂；没有硬关联的，分数不够或第一第二名太接近不挂。
不挂的原因都记在 unmatched 里，方便复核。不改库结构，不碰 D1：产物是两个文件，进 git：
  scripts/library/data/lesson-map.json              完整记录（含信号、不挂原因、统计），人看
  workers/tingdao-library/src/lessonmap.generated.js Worker 内置的紧凑映射（短号 -> 讲道 id），接口 /api/library/lesson 用

  python3 scripts/library/lesson_map_build.py            # 生成
  python3 scripts/library/lesson_map_build.py --sample 50   # 另抽 50 课写成人工核对表 docs/library/lesson-map-sample.md
"""
from __future__ import annotations

import argparse, collections, json, random, re, sqlite3, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa
from bible_refs import normalize_book_name_to_code  # noqa

CATALOG = REPO / "public/data/v2/catalog-zh.json"
OUT_JSON = LIB_DATA / "lesson-map.json"
OUT_JS = REPO / "workers/tingdao-library/src/lessonmap.generated.js"
T2S_JS = REPO / "workers/tingdao-library/src/t2s.generated.js"

_t = T2S_JS.read_text(encoding="utf-8")
_frm = re.search(r'T2S_FROM = "([^"]*)"', _t).group(1)
_to = re.search(r'T2S_TO = "([^"]*)"', _t).group(1)
T2S = dict(zip(_frm, _to))

SPEAKER_GROUP = {"麦克阿瑟": "mac", "麦克阿瑟（官方中文）": "mac", "约翰·麦克阿瑟": "mac", "约翰·派博": "piper", "高路": "gaolu"}


def norm(s: str) -> str:
    s = "".join(T2S.get(ch, ch) for ch in (s or ""))
    s = re.sub(r"[（(][^）)]*[）)]", "", s)  # 去括号里的经文
    s = re.sub(r"第\s*\d+\s*[课讲场]", "", s)
    s = re.sub(r"[^一-鿿A-Za-z0-9]", "", s).lower()
    return s


def bigrams(s: str) -> set[str]:
    return {s[i : i + 2] for i in range(len(s) - 1)} if len(s) > 1 else ({s} if s else set())


PART_MARK = re.compile(r"[（(]\s*([一二三四五六七八九十]|[上中下]|\d{1,2})\s*[）)]|第\s*([一二三四五六七八九十]|\d{1,2})\s*部分|[Pp]art\s*(\d{1,2})|之([一二三四五六七八九十])")
CN_N = {c: i for i, c in enumerate("零一二三四五六七八九十")}


def parts_of(*texts: str):
    """标题里的「第几部分」：返回集合，元素是 数字 或 'L'（下 = 最后一部分，至少第 2 部分）。没有标注返回 None"""
    out = set()
    for t in texts:
        for m in PART_MARK.finditer(t or ""):
            g = next(x for x in m.groups() if x)
            if g == "上":
                out.add(1)
            elif g == "中":
                out.add(2)
            elif g == "下":
                out.add("L")
            elif g.isdigit():
                out.add(int(g))
            else:
                out.add(CN_N[g])
    return out or None


def part_compat(a, b):
    """两边都标了第几部分才比；返回 True/False/None"""
    if not a or not b:
        return None
    for x in a:
        for y in b:
            if x == y or (x == "L" and (y == "L" or (isinstance(y, int) and y >= 2))) or (y == "L" and isinstance(x, int) and x >= 2):
                return True
    return False


def strip_part(t: str) -> str:
    return PART_MARK.sub("", t or "")


def title_sim(a: str, b: str, bigram_only: bool = False) -> float:
    """标题相似度 0~1（没法比返回 -1）。默认取「字二元组」与「单字」两者的较大值（译名不同的短标题也能比）；bigram_only 只看二元组，更严"""
    a, b = norm(strip_part(a)), norm(strip_part(b))
    if not a or not b:
        return -1.0
    if a == b:
        return 1.0
    x, y = bigrams(a), bigrams(b)
    bi = 2 * len(x & y) / (len(x) + len(y)) if x and y else 0.0
    if bigram_only:
        return bi
    ua, ub = set(a), set(b)
    uni = 2 * len(ua & ub) / (len(ua) + len(ub))
    return max(bi, 0.9 * uni if min(len(ua), len(ub)) >= 2 else 0.0)


CN_NUM = "〇一二三四五六七八九十"
PASS = re.compile(r"(\d{1,3})\s*[:：]\s*(\d{1,3})(?:\s*[-–~～]\s*(?:(\d{1,3})\s*[:：]\s*)?(\d{1,3}))?")


def lesson_passage(title: str, book_zh: str):
    """从课标题里取经文：返回 (book, sc, sv, ec, ev) 或 None。只认 章:节 写法。"""
    m = PASS.search(title or "")
    if not m:
        return None
    book = normalize_book_name_to_code(book_zh) if book_zh else None
    if not book:
        return None
    sc, sv = int(m.group(1)), int(m.group(2))
    if m.group(4):
        if m.group(3):
            ec, ev = int(m.group(3)), int(m.group(4))
        else:
            ec, ev = sc, int(m.group(4))
    else:
        ec, ev = sc, sv
    return (book, sc, sv, ec, ev)


def vkey(c, v):
    return c * 1000 + v


def passage_overlap(p, refs):
    """p 与一篇讲道的主经文范围列表重合度：返回 (best_jaccard, book_match)。"""
    if not p:
        return None, None
    book, sc, sv, ec, ev = p
    a0, a1 = vkey(sc, sv), vkey(ec, ev)
    same_book = [r for r in refs if r[0] == book]
    if not refs:
        return None, None
    if not same_book:
        return 0.0, False
    best = 0.0
    for r in same_book:
        b0, b1 = vkey(r[1], r[2]), vkey(r[3], r[4])
        lo, hi = max(a0, b0), min(a1, b1)
        if hi < lo:
            continue
        inter = hi - lo + 1
        union = max(a1, b1) - min(a0, b0) + 1
        best = max(best, inter / union)
    return best, True


def load():
    cat = json.loads(CATALOG.read_text(encoding="utf-8"))
    lessons = []
    for b in cat["books"]:
        for s in b["series"]:
            for l in s["lessons"]:
                l = dict(l)
                l["_book"], l["_series"] = b["name"], s["teacher"]
                lessons.append(l)
    lib = lib_conn()
    S = {}
    for r in lib.execute("select s.id,s.speaker,s.date,s.title_en,s.title_zh,s.series,s.scripture_raw,s.tingdao_short,s.tingdao_lesson_id,c.title_zh as ct from sermons s left join cards c on c.sermon_id=s.id"):
        S[r["id"]] = dict(id=r["id"], sp=r["speaker"], date=r["date"] or "", title_zh=r["ct"] or r["title_zh"] or "", title_en=r["title_en"] or "", series=r["series"] or "", scripture=r["scripture_raw"] or "", short=r["tingdao_short"] or "", lid=r["tingdao_lesson_id"] or "", refs=[])
    for r in lib.execute("select sermon_id,book,sc,sv,ec,ev from sermon_refs where source = 'corpus'"):
        if r["sermon_id"] in S:
            S[r["sermon_id"]]["refs"].append((r["book"], r["sc"], r["sv"], r["ec"], r["ev"]))
    return lessons, S


def orig_id(l):
    """课目录里带的原讲道网址 -> 资源库讲道 id（麦克阿瑟 gty.org、派博 desiringgod.org）。没有返回 ''"""
    for x in (l.get("src") or [])[1:]:
        u = x.get("u") if isinstance(x, dict) else (x if isinstance(x, str) else "")
        g = re.search(r"gty\.org/sermons/(\d+-\d+)", u or "")
        if g:
            return "mac:" + g.group(1)
        d = re.search(r"desiringgod\.org/messages/([^/?#]+)", u or "")
        if d:
            return "piper:" + d.group(1)
    return ""


def hard_candidates(l, S, by_short):
    """课自带的硬关联：[(sermon_id, 来源)]"""
    out = []
    oid = orig_id(l)
    if oid:  # 原讲道网址是这一课的出处，最权威：在资源库里就直接用它，其他来源一律不看
        return [(oid, "原讲道网址")] if oid in S else []
    for sid in by_short.get(l["short"], []):
        out.append((sid, "短号"))
    if "gaolu:" + l["key"] in S:  # 高路：资源库的讲道 id 就是课的目录键
        out.append(("gaolu:" + l["key"], "课键"))
    rk = l.get("readingKey") or ""
    sp, ed = l["speakerName"], l["edition"]
    if rk.startswith("gty-") and not rk.endswith("-en") and ed == "中文配音" and sp == "麦克阿瑟":
        sid = "mac:" + rk[4:]
        if sid in S:
            out.append((sid, "朗读文件名"))
    if sp == "约翰·派博" and ed == "译本朗读" and rk:
        sid = "piper:" + (rk[7:] if rk.startswith("gty-dg-") else rk)
        if sid in S:
            out.append((sid, "朗读文件名"))
    if ed == "中文配音":
        # 凡火特会各场：音频名 strange_fire_NN 就是官网讲道编号 TM13-NN（库里记的课短号对不上，不信它）
        m = re.search(r"strange_fire_(\d+)\.m4a", l.get("audioUrl") or "")
        if m and f"mac:TM13-{int(m.group(1))}" in S:
            out.append((f"mac:TM13-{int(m.group(1))}", "朗读文件名"))
        # 听到自己译稿入库的讲道（ingest_extra.py）：id = other:<音频文件名>
        m = re.match(r"audio/hope/([^/]+)\.m4a$", l.get("audioUrl") or "")
        if m and f"other:{m.group(1)}" in S:
            out.append((f"other:{m.group(1)}", "朗读文件名"))
    if ed == "官方中文":
        m = re.search(r"ZHS[_-]([0-9A-Za-z]+(?:-[0-9A-Za-z]+)*?)_[0-9a-f]{8,}", l.get("audioUrl") or "")
        if m and "mac:" + m.group(1) in S:
            out.append(("mac:" + m.group(1), "官方音频编号"))
    m = re.search(r"gty\.org/sermons/(\d+-\d+)", (l.get("source") or {}).get("orig", {}).get("u", "") if isinstance(l.get("source"), dict) else "")
    # 同一篇的多个来源合并（保序）；返回 [(sid, 来源)]，来源多个时 用 + 连接
    merged = {}
    for sid, how in out:
        merged.setdefault(sid, []).append(how)
    return [(sid, "+".join(h)) for sid, h in merged.items()]


def merged_of(out):
    m = {}
    for sid, how in out:
        m.setdefault(sid, []).append(how)
    return {k: "+".join(v) for k, v in m.items()}


def signals(l, s, psg):
    day = l.get("day") or ""
    sig = {}
    sig["date"] = None if not (day and s["date"]) else (day == s["date"])
    ts = title_sim(l["title"], s["title_zh"])
    ser_t = s["series"].split("·", 1)[-1] if "·" in s["series"] else ""  # 高路等：入库时「系列」里带的是课的原标题
    if ser_t:
        ts = max(ts, title_sim(l["title"], ser_t))
    sig["title"] = None if ts < 0 else round(ts, 2)
    tb = title_sim(l["title"], s["title_zh"], True)
    sig["title_bi"] = None if tb < 0 else round(tb, 2)
    ov, bm = passage_overlap(psg, s["refs"])
    sig["scripture"] = None if ov is None else round(ov, 2)
    sig["book_ok"] = bm
    sig["part"] = part_compat(parts_of(l["title"]), parts_of(s["title_zh"], s["title_en"]))
    # 课 id 一致：语料库入库时记下的课 id 与现在目录里这一课的 id 相同（最强的印证）
    sig["lesson_id"] = True if (s["lid"] and s["lid"] == l["id"]) else (False if (s["lid"] and s["short"] == l["short"]) else None)
    # 系列名一致：高路等按「书卷 · 第 N 课」命名的课
    ser = norm(s["series"])
    sig["series"] = None if not ser else (norm(l["_book"] + l["title"]) == ser or norm(l["title"]) == ser or (norm(l["title"]) and norm(l["title"]) in ser and len(norm(l["title"])) >= 6))
    if sig["title"] is None and sig["series"]:
        pass
    return sig


def judge_hard(sig, identity):
    """硬关联 + 印证信号 -> (挂不挂, 把握, 原因)。
    identity=True：关联来自朗读文件名 / 官方音频编号（指向的就是这一篇的音频，只要没有矛盾就挂）；
    identity=False：只有资源库入库时记下的短号（实测有少数记错），必须有标题 / 经文 / 系列名的独立印证才挂。"""
    pos = neg = 0
    if sig["series"] is True:
        pos += 2
    if sig["date"] is True:
        pos += 1
    if sig["date"] is False:
        neg += 2
    t = sig["title"]
    if t is not None:
        if t >= 0.5:
            pos += 2
        elif t < 0.2:
            neg += 1
    sc = sig["scripture"]
    if sc is not None:
        if sc >= 0.5:
            pos += 2
        elif sig["book_ok"] is False:
            neg += 2
        else:
            neg += 1
    if sig["part"] is False:
        neg += 2
    if identity:
        if neg >= 3 or (neg >= 2 and pos == 0):
            return False, "", "朗读文件名指向的讲道与日期 / 标题 / 经文矛盾"
        return True, ("高" if pos >= 2 else "中"), ""
    strong = (t is not None and t >= 0.5) or (sc is not None and sc >= 0.5) or sig["series"] is True
    if not strong or neg >= 2:
        return False, "", "只有库里记的短号，标题 / 经文 / 系列名对不上（疑似库里记错）"
    return True, ("高" if pos >= 3 else "中"), ""


def weak_short_ok(l, sid, S, group_ids, psg):
    """只有库里短号、标题不算很像时的补救：日期相同（或没日期但标题 >= 0.4），标题不低于 0.3，
    且同一讲员里没有别的讲道（同日期的）标题比它更像，才挂（把握「中」）"""
    sig = signals(l, S[sid], psg)
    t = sig["title"]
    if t is None or sig["part"] is False or sig["date"] is False or sig["book_ok"] is False:
        return False, sig
    if sig["scripture"] is not None and sig["scripture"] < 0.2 and sig["scripture"] is not None and sig["book_ok"]:
        return False, sig  # 经文明确不是同一段
    if not ((sig["date"] is True and t >= 0.3) or (sig["date"] is None and t >= 0.4)):
        return False, sig
    for o in group_ids:
        if o == sid:
            continue
        so = S[o]
        if sig["date"] is True and so["date"] != S[sid]["date"]:
            continue
        sg = signals(l, so, psg)
        if sg["title"] is not None and sg["part"] is not False and sg["title"] > t - 0.1:
            return False, sig
    return True, sig


def ambiguous_alt(l, sid, S, group_ids, psg, sig):
    """库里记的短号那一篇之外，还有没有别的同讲员讲道同样「像」这一课（标题没有明显更像 0.25 以上）。有就返回它的 id"""
    t0 = sig["title"] if sig["title"] is not None else 0.0
    day = l.get("day") or ""
    for o in group_ids:
        if o == sid:
            continue
        so = S[o]
        if day and so["date"] and so["date"] != day:  # 课有日期：别的日期的讲道不可能是它，先筛掉省时间
            continue
        if not day and psg and so["refs"] and not any(r[0] == psg[0] for r in so["refs"]):
            continue
        sg = signals(l, so, psg)
        if plausible(sg) and t0 - (sg["title"] or 0.0) < 0.25:
            return o
    return ""


def plausible(sig):
    """没有硬关联时，一篇讲道要「像」这一课的条件（宁严勿松）"""
    if sig["book_ok"] is False or sig["part"] is False or sig["date"] is False:
        return False
    t = sig["title"]
    exact = sig["scripture"] is not None and sig["scripture"] >= 0.8
    if sig["date"] is True and t is not None and t >= 0.45:
        return True
    tb = sig["title_bi"]
    if sig["date"] is None and exact and tb is not None and tb >= 0.4:
        return True
    same_range = sig["scripture"] is not None and sig["scripture"] >= 0.95  # 经文范围一模一样
    if sig["date"] is None and same_range and t is not None and t >= 0.5:
        return True
    if sig["date"] is None and same_range and sig["part"] is True and t is not None and t >= 0.25:
        return True  # 同一段经文 + 「第几部分」对得上 + 标题沾边
    return False


def fuzzy(l, S, group_ids, psg):
    """没有硬关联：同讲员讲道里，满足「像」的条件且只有一篇才挂。返回 (命中列表, 最高分明细)"""
    hits, best = [], (-9.0, None, None)
    for sid in group_ids:
        s = S[sid]
        sig = signals(l, s, psg)
        if plausible(sig):
            hits.append((sid, sig))
        t = sig["title"] if sig["title"] is not None else 0
        sc = (3 if sig["date"] is True else 0) + t + (1 if (sig["scripture"] or 0) >= 0.8 else 0)
        if sc > best[0]:
            best = (sc, sid, sig)
    return hits, best


def write_sample(a):
    """抽样核对表：随机 N 课 +（可选）较难类别再抽几课；人工逐条看标题 / 日期 / 经文，判错的用 --wrong 传入"""
    lessons, S = load()
    Lm = {l["short"]: l for l in lessons}
    d = json.loads(OUT_JSON.read_text(encoding="utf-8"))
    mp = d["map"]
    rnd = random.Random(a.seed)
    keys = list(mp)
    easy = rnd.sample(keys, a.sample)
    hardk = [k for k in keys if mp[k]["how"] in ("多信号", "短号") or "不一致" in mp[k]["how"]]
    hard = rnd.sample([k for k in hardk if k not in easy], a.hard) if a.hard else []
    wrong = {x.strip() for x in a.wrong.split(",") if x.strip()}

    def rows(ks):
        out = []
        for k in ks:
            l, v = Lm[k], mp[k]
            s = S[v["id"]]
            out.append(f"| {k} | {l['speakerName']} · {l['title'].replace('|', '/')} | {l.get('day') or '-'} | {v['id']} | {(s['title_zh'] or s['title_en']).replace('|', '/')} · {s['title_en'][:40].replace('|', '/')} | {s['date'] or '-'} | {s['scripture'][:24] or '-'} | {v['how']} / {v['conf']} | {'错' if k in wrong else '对'} |")
        return out

    head = "| 课短号 | 课（讲员 · 标题） | 课日期 | 对上的讲道 | 讲道标题 | 讲道日期 | 讲道经文 | 依据 / 把握 | 人工核对 |\n| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-: |"
    n1, n2 = len(easy), len(hard)
    ok = n1 + n2 - len(wrong & set(easy + hard))
    md = [f"# 课程短号 -> 讲道 抽样核对（{__import__('datetime').date.today()}）", "",
          f"随机种子 {a.seed}。第一组：从全部 {len(mp)} 个已挂上的课里随机抽 {n1} 课；第二组：从「多信号 / 只靠资源库记的短号 / 按标题改取」这些较难类别里再抽 {n2} 课。",
          "人工核对 = 逐条对照课标题、日期、经文与讲道标题、日期、经文（含「第几部分」）判断是不是同一场讲道。", "",
          f"结果：第一组 {n1 - len(wrong & set(easy))}/{n1} 对；第二组 {n2 - len(wrong & set(hard))}/{n2} 对；合计 {ok}/{n1 + n2}。", "",
          f"## 第一组：随机 {n1} 课", "", head, *rows(easy), ""]
    if hard:
        md += [f"## 第二组：较难类别 {n2} 课", "", head, *rows(hard), ""]
    (LIB_DOCS / "lesson-map-sample.md").write_text("\n".join(md), encoding="utf-8")
    print("sample written", n1, n2)
    for k in easy + hard:
        l, v = Lm[k], mp[k]
        s = S[v["id"]]
        print(f"{k} [{v['how']}] {l['speakerName']}「{l['title']}」{l.get('day') or ''} ==> {v['id']}「{s['title_zh']}」{s['title_en']} {s['date']} {s['scripture']}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sample", type=int, default=0)
    ap.add_argument("--seed", type=int, default=20261223)
    ap.add_argument("--hard", type=int, default=0, help="另从「多信号 / 只靠库里短号」这类较难的匹配里再抽几课")
    ap.add_argument("--wrong", default="", help="人工核对后判错的课短号，逗号分隔（其余都记为对）")
    ap.add_argument("--only-sample", action="store_true", help="只按现有 lesson-map.json 抽样写核对表，不重新匹配")
    a = ap.parse_args()
    if a.only_sample:
        write_sample(a)
        return
    lessons, S = load()
    by_short = collections.defaultdict(list)
    for s in S.values():
        if s["short"]:
            by_short[s["short"]].append(s["id"])
    groups = collections.defaultdict(list)
    for s in S.values():
        groups[s["id"].split(":")[0]].append(s["id"])

    mapping, unmatched, detail = {}, {}, {}
    for l in lessons:
        sh = l["short"]
        grp = SPEAKER_GROUP.get(l["speakerName"])
        psg = lesson_passage(l["title"], l["_book"])
        hc = hard_candidates(l, S, by_short)
        res = None
        if orig_id(l) and not hc:
            unmatched[sh] = "原讲道网址指向的讲道不在资源库里"
        elif hc and hc[0][1] == "原讲道网址":
            sid = hc[0][0]
            res = (sid, "原讲道网址", "高", signals(l, S[sid], psg))
        elif hc:
            ids = {sid for sid, _ in hc}
            if len(ids) > 1:
                # 短号与朗读文件名指向不同讲道：以朗读文件名为准，但标题要明显支持它、不支持短号那一篇才挂
                idc = [sid for sid, h in hc if h != "短号"]
                shc = [sid for sid, h in hc if h == "短号"]
                tt = lambda sid: (signals(l, S[sid], psg)["title"] or 0)
                if len(set(idc)) == 1 and shc and tt(idc[0]) >= 0.5 and all(tt(x) < 0.25 for x in shc):
                    sig = signals(l, S[idc[0]], psg)
                    ok, conf, why = judge_hard(sig, identity=True)
                    if ok:
                        res = (idc[0], "朗读文件名（与库里记的短号不一致，按标题取）", "中", sig)
                    else:
                        unmatched[sh] = why
                else:
                    unmatched[sh] = "短号与朗读文件名指向不同讲道，标题分不出"
            else:
                sid, how = hc[0]
                hows = how
                sig = signals(l, S[sid], psg)
                ident = any(h != "短号" for _, h in hc)
                ok, conf, why = judge_hard(sig, identity=ident)
                if not ok and not ident and grp:
                    ok2, sig2 = weak_short_ok(l, sid, S, groups[grp], psg)
                    if ok2:
                        ok, conf, sig = True, "中", sig2
                if ok and not ident and grp:
                    alt = ambiguous_alt(l, sid, S, groups[grp], psg, sig)
                    if alt:
                        ok, why = False, "同一段经文 / 同一天还有别的讲道也像，库里记的短号不能确定是哪一篇"
                if ok:
                    res = (sid, hows, conf, sig)
                else:
                    unmatched[sh] = why
        elif grp:
            hits, best = fuzzy(l, S, groups[grp], psg)
            if len(hits) == 1:
                res = (hits[0][0], "多信号", "高" if (hits[0][1]["date"] and hits[0][1]["title"] >= 0.6) else "中", hits[0][1])
            elif len(hits) > 1:
                unmatched[sh] = "多篇讲道都像，分不出"
            elif not (l.get("day") or psg or norm(strip_part(l["title"]))):
                unmatched[sh] = "课标题只有序号，没有日期和经文，无从比对"
            else:
                unmatched[sh] = "资源库里没有足够像的讲道"
        else:
            unmatched[sh] = "讲员不在资源库范围（寇绍涵 / 新讲员 / 特会）"
        if res:
            sid, how, conf, sig = res
            mapping[sh] = sid
            detail[sh] = dict(id=sid, how=how, conf=conf, sig=sig)
    # 汇总
    stats = collections.Counter()
    for l in lessons:
        stats[(l["speakerName"], l["edition"], "挂上" if l["short"] in mapping else "没挂")] += 1
    why = collections.Counter(unmatched.values())
    out = dict(generated_at=__import__("datetime").datetime.now().isoformat(timespec="seconds"), lessons=len(lessons), matched=len(mapping),
               by_conf=dict(collections.Counter(d["conf"] for d in detail.values())),
               by_how=dict(collections.Counter(d["how"] for d in detail.values())),
               unmatched_reasons=dict(why.most_common()), map=detail, unmatched=unmatched)
    OUT_JSON.write_text(json.dumps(out, ensure_ascii=False, indent=0, separators=(",", ":")), encoding="utf-8")
    OUT_JS.write_text("// 由 scripts/library/lesson_map_build.py 生成，不要手改。听到课程短号 -> 资源库讲道 id（把握低的不在里面）。\n"
                      f"export const LESSON_MAP = {json.dumps(mapping, ensure_ascii=False, separators=(',', ':'))};\n", encoding="utf-8")
    print("课", len(lessons), "挂上", len(mapping), f"{len(mapping)/len(lessons):.1%}")
    print("把握", out["by_conf"], "来源", out["by_how"])
    for k, v in why.most_common():
        print(" 没挂", v, k)
    for k, v in sorted(stats.items()):
        print(k, v)
    if a.sample:
        write_sample(a)


if __name__ == "__main__":
    main()

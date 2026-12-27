#!/usr/bin/env python3
"""本周导读（weekly.json）与学习路径（paths.json）：从资源库挑讲道 → Claude（sonnet）选篇、排序、写一句话说明 → 校验后入库。

  python3 scripts/library/curate_build.py --weekly            # 52 周（2026-12-21 起，每周一个主题或一卷书，3 篇讲道 + 一句导读）
  python3 scripts/library/curate_build.py --paths             # 14 条学习路径（每条 6-8 步，由浅入深，每步一句话）
  python3 scripts/library/curate_build.py --weekly --paths --only prayer,PSA --force

规则：
  - 只挑「核心主题里不含争议议题」的讲道（公开首页 / 路径页不出现争议议题内容，沿用 theology-gate）。
  - 选篇、说明文字只依据摘要卡里的核心论点；不下神学定论、不写「圣经说」，不写「AI」，不提日期节期（轮播会循环）。
  - 结果缓存 scripts/library/data/curate-cache.json，已生成的不重做；2026-12-26 订阅到期前跑完，之后只读缓存。
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa
from export_voices import one_line  # noqa

TOPICS = {t["id"]: t for t in json.loads((LIB_DATA / "topics.json").read_text(encoding="utf-8"))["topics"]}
CONTESTED = {k for k, t in TOPICS.items() if t["contested"]}
SYSTEM = (LIB_DATA / "system-prompt.md").read_text(encoding="utf-8")
CACHE = LIB_DATA / "curate-cache.json"
SP = {"macarthur": "麦克阿瑟", "piper": "派博", "gaolu": "高路"}
START = date(2026, 12, 21)  # 周一

# kind, id, 中文名
WEEKS = [
    ("topic", "christ-person", "基督的位格"), ("book", "PSA", "诗篇"), ("book", "JHN", "约翰福音"), ("topic", "justification", "称义"),
    ("book", "ROM", "罗马书"), ("topic", "holy-spirit", "圣灵的工作"), ("book", "EPH", "以弗所书"), ("topic", "marriage", "婚姻"),
    ("topic", "suffering", "苦难"), ("book", "JAS", "雅各书"), ("topic", "prayer", "祷告"), ("book", "PHP", "腓立比书"),
    ("book", "MRK", "马可福音"), ("topic", "resurrection", "复活"), ("topic", "second-coming", "基督再来"), ("topic", "apologetics", "护教"),
    ("book", "GEN", "创世记"), ("topic", "worship", "敬拜"), ("book", "ISA", "以赛亚书"), ("topic", "parenting", "为人父母与管教"),
    ("book", "1CO", "哥林多前书"), ("topic", "discipleship", "门徒训练"), ("book", "HEB", "希伯来书"), ("topic", "joy", "喜乐与知足"),
    # 第 25-52 周（2027-06-07 起到 2027-12-19；2027-12-20 那周循环回第 1 周「基督的位格」，正好是圣诞周）
    ("book", "LUK", "路加福音"), ("topic", "grace", "恩典"), ("book", "ACT", "使徒行传"), ("topic", "repentance-faith", "悔改与信心"),
    ("book", "COL", "歌罗西书"), ("topic", "sanctification", "成圣"), ("book", "MAT", "马太福音"), ("topic", "love-forgiveness", "爱与饶恕"),
    ("book", "1PE", "彼得前书"), ("topic", "scripture-authority", "圣经的权威与无误"), ("book", "JOB", "约伯记"), ("topic", "humility-pride", "谦卑与骄傲"),
    ("book", "GAL", "加拉太书"), ("topic", "missions", "宣教与传福音"), ("book", "1TI", "提摩太前书"), ("topic", "spiritual-warfare", "属灵争战与试探"),
    ("book", "DAN", "但以理书"), ("topic", "holiness-purity", "圣洁与洁净"), ("book", "1JN", "约翰一书"), ("topic", "god-attributes", "神的属性"),
    ("book", "EXO", "出埃及记"), ("topic", "regeneration", "重生"), ("book", "PRO", "箴言"), ("topic", "church", "教会的本质与使命"),
    ("book", "1TH", "帖撒罗尼迦前书"), ("topic", "new-creation", "新天新地与永恒盼望"), ("topic", "kingdom", "神的国"), ("topic", "christ-in-ot", "旧约中的基督"),
]
# 学习路径：id, 标题, 一句话定位, 主题 id 列表（候选来源）, 入口挂在哪些主题页
PATHS = [
    ("gospel", "认识福音", "从福音是什么，到它如何改变一个人", ["gospel", "sin-depravity", "repentance-faith", "grace"]),
    ("justification", "称义：因信得称为义", "从人为什么需要称义，到称义与成圣的关系", ["justification", "grace", "repentance-faith", "regeneration"]),
    ("holy-spirit", "圣灵的工作", "认识圣灵是谁、做什么，以及信徒怎样靠祂生活", ["holy-spirit"]),
    ("prayer", "学习祷告", "从为什么祷告，到怎样祷告、祷告里的操练", ["prayer"]),
    ("sanctification", "成圣与胜过罪", "从圣洁的呼召，到日常争战与成长", ["sanctification", "holiness-purity", "spiritual-warfare"]),
    ("suffering", "苦难中的盼望", "从苦难的意义，到在其中如何安慰与盼望", ["suffering", "death-comfort", "evil-theodicy"]),
    ("marriage", "婚姻：丈夫与妻子", "从婚姻的根基，到夫妻各自的责任", ["marriage", "husband", "womanhood", "manhood"]),
    ("family", "家庭与养育儿女", "从家庭的意义，到为人父母与管教", ["parenting", "family", "singleness"]),
    ("end-times", "盼望基督再来", "从基督再来的盼望，到新天新地与儆醒", ["second-coming", "new-creation", "resurrection", "death-comfort"]),
    ("apologetics", "护教入门", "从为什么要护教，到面对质疑、异端与世界观", ["apologetics", "scripture-authority", "heresy-discernment", "worldview-culture"]),
    ("scripture", "读经与圣经的权威", "从为什么信靠圣经，到怎样读经、默想与解经", ["scripture-authority", "bible-reading", "exegesis"]),
    ("church", "教会与敬拜", "从教会是什么，到敬拜与彼此相爱", ["church", "worship", "love-forgiveness"]),
    ("missions", "传福音与宣教", "从大使命，到怎样开口分享福音", ["missions", "gospel", "discipleship"]),
    ("character", "基督徒的品格", "谦卑、喜乐、爱与饶恕", ["humility-pride", "joy", "love-forgiveness"]),
]


def load_rows(lc, strict=True):
    """strict=False：不要求摘要卡与现行文字同版（别的流水线正在重做某篇卡片时，已入选的讲道不能凭空消失）"""
    join = "s.id=c.sermon_id and s.text_hash=c.text_hash" if strict else "s.id=c.sermon_id"
    rows = lc.execute(f"""select s.id,s.speaker,s.date,s.title_zh,s.title_en,s.has_audio,s.tingdao_short,c.title_zh as ct,c.thesis,c.topics
                         from cards c join sermons s on {join}
                         where c.thesis is not null and c.thesis!='' and s.speaker in ('macarthur','piper','gaolu')""").fetchall()
    out = {}
    for r in rows:
        tp = json.loads(r["topics"] or "[]")
        core = {x["id"] for x in tp if x["level"] == "core"}
        if core & CONTESTED:
            continue
        out[r["id"]] = {"id": r["id"], "sp": r["speaker"], "d": (r["date"] or "")[:7], "t": r["ct"] or r["title_zh"] or r["title_en"],
                        "l": one_line(r["thesis"], 70), "a": r["tingdao_short"] if (r["has_audio"] and r["tingdao_short"]) else "",
                        "core": core, "audio": bool(r["has_audio"]), "len": len(r["thesis"])}
    return out


def pick_diverse(items, n):
    """按讲员轮流取，保证三位讲员都有（有就取）"""
    by = defaultdict(list)
    for x in items:
        by[x["sp"]].append(x)
    out, i = [], 0
    while len(out) < n and any(by.values()):
        for sp in ("macarthur", "piper", "gaolu"):
            if by[sp] and len(out) < n:
                out.append(by[sp].pop(0))
    return out


def topic_candidates(rows, ids, n=36):
    c = [x for x in rows.values() if x["core"] & set(ids)]
    c.sort(key=lambda x: (-(len(x["core"] & set(ids))), 0 if x["audio"] else 1, -min(x["len"], 160)))
    return pick_diverse(c, n)


def book_candidates(lc, rows, code, n=30):
    q = """select distinct sermon_id, ec-sc as span from sermon_refs where book=? and source in ('corpus','model-main') and sc>=1 and ec-sc<=11"""
    c = {}
    for sid, span in lc.execute(q, (code,)):
        if sid in rows and (sid not in c or span < c[sid]):
            c[sid] = span
    items = [dict(rows[s], span=sp) for s, sp in c.items()]
    items.sort(key=lambda x: (0 if x["audio"] else 1, x["span"], -min(x["len"], 160)))
    return pick_diverse(items, n)


def fmt(cands):
    return "\n".join(f"[{x['id']}] {SP[x['sp']]}《{x['t']}》{x['d']}：{x['l']}" for x in cands)


def claude(prompt, schema):
    out, _ = claude_json(f"{SYSTEM}\n\n---\n{prompt}", schema, model="sonnet", effort="low", timeout=480)
    return out


RULES = "只依据候选里的核心论点，不补充；不下神学定论，不写「圣经说」，不写「AI」字样；中文，口语简洁，不提日期、节期或「本周」以外的时间词。"
WEEK_SCHEMA = {"type": "object", "properties": {"intro": {"type": "string"}, "picks": {"type": "array", "items": {"type": "string"}}}, "required": ["intro", "picks"]}
PATH_SCHEMA = {"type": "object", "properties": {"summary": {"type": "string"}, "steps": {"type": "array", "items": {
    "type": "object", "properties": {"id": {"type": "string"}, "note": {"type": "string"}}, "required": ["id", "note"]}}}, "required": ["summary", "steps"]}


def gen_week(lc, rows, w):
    kind, key, zh = w
    cands = topic_candidates(rows, [key]) if kind == "topic" else book_candidates(lc, rows, key)
    if len(cands) < 3:
        raise RuntimeError(f"候选不足 {len(cands)}")
    what = f"主题「{zh}」" if kind == "topic" else f"{zh}"
    prompt = f"""任务：为「本周导读」选 3 篇讲道，本周的{'主题' if kind == 'topic' else '书卷'}是{what}。
1. picks：从候选里选 3 篇（填方括号里的 id），尽量来自不同讲员、角度各异，适合作为这一周的入门阅读 / 收听；
2. intro：一句导读（≤50 字），告诉读者这周读{what}可以留意什么，不要只复述标题。
{RULES}
候选：
{fmt(cands)}"""
    out = claude(prompt, WEEK_SCHEMA)
    ids = [i for i in dict.fromkeys(out["picks"]) if i in {c["id"] for c in cands}][:3]
    if len(ids) < 3 or not out["intro"].strip():
        raise RuntimeError("选篇不足 3 篇或没有导读")
    return {"intro": out["intro"].strip(), "picks": ids}


def gen_path(rows, p):
    pid, title, sub, tids = p
    cands = topic_candidates(rows, tids)
    prompt = f"""任务：做一条学习路径「{title}」（{sub}），由浅入深。
1. steps：从候选里选 6-8 篇（id 填方括号里的 id，不重复），按由浅入深排好顺序（先入门、概念清楚的，后面逐步深入或应用）；尽量让三位讲员都出现；
2. 每步 note：一句话（≤40 字）说明这一步读什么、为什么放在这里；
3. summary：整条路径一句话介绍（≤40 字）。
{RULES}
候选：
{fmt(cands)}"""
    out = claude(prompt, PATH_SCHEMA)
    ok = {c["id"] for c in cands}
    steps, seen = [], set()
    for s in out["steps"]:
        if s["id"] in ok and s["id"] not in seen and s["note"].strip():
            steps.append({"id": s["id"], "note": s["note"].strip()})
            seen.add(s["id"])
    if not 5 <= len(steps) <= 10:
        raise RuntimeError(f"步数 {len(steps)}")
    return {"summary": out["summary"].strip(), "steps": steps}


def item(r, note=""):
    d = {"i": r["id"], "t": r["t"], "s": SP[r["sp"]], "d": r["d"], "l": r["l"]}
    if r["a"]:
        d["a"] = r["a"]
    if note:
        d["n"] = note
    return d


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--weekly", action="store_true")
    ap.add_argument("--paths", action="store_true")
    ap.add_argument("--only", default="")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()
    lc = lib_conn()
    rows = load_rows(lc)
    rows_all = load_rows(lc, strict=False)  # 已入选的讲道按这份取显示信息
    cache = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {"weekly": {}, "paths": {}}
    only = set(a.only.split(",")) if a.only else None

    jobs = []
    if a.weekly:
        jobs += [("weekly", w[1], w) for w in WEEKS if (not only or w[1] in only) and (a.force or w[1] not in cache["weekly"])]
    if a.paths:
        jobs += [("paths", p[0], p) for p in PATHS if (not only or p[0] in only) and (a.force or p[0] not in cache["paths"])]

    def one(j):
        kind, key, spec = j
        try:
            return kind, key, (gen_week(lc2(), rows, spec) if kind == "weekly" else gen_path(rows, spec)), None
        except Exception as e:  # noqa
            return kind, key, None, str(e)[:200]

    def lc2():
        return lib_conn()

    with ThreadPoolExecutor(a.workers) as ex:
        for kind, key, r, err in ex.map(one, jobs):
            if err:
                print(f"[curate] {kind}/{key} 失败：{err}")
            else:
                cache[kind][key] = r
                print(f"[curate] {kind}/{key} 完成")
                CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")

    weeks = []
    for n, (kind, key, zh) in enumerate(WEEKS):
        c = cache["weekly"].get(key)
        if not c:
            continue
        weeks.append({"start": (START + timedelta(days=7 * n)).isoformat(), "kind": kind, "id": key, "name": zh, "intro": c["intro"], "items": [item(rows_all[i]) for i in c["picks"] if i in rows_all]})
    paths = []
    for pid, title, sub, tids in PATHS:
        c = cache["paths"].get(pid)
        if not c:
            continue
        paths.append({"id": pid, "title": title, "sub": sub, "summary": c["summary"], "topics": tids, "steps": [item(rows_all[s["id"]], s["note"]) for s in c["steps"] if s["id"] in rows_all]})
    pub = REPO / "public/library"
    (pub / "weekly.json").write_text(json.dumps({"start": START.isoformat(), "built_at": now(), "weeks": weeks}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (pub / "paths.json").write_text(json.dumps({"built_at": now(), "paths": paths}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"[curate] weekly {len(weeks)}/{len(WEEKS)} 周，paths {len(paths)}/{len(PATHS)} 条")


if __name__ == "__main__":
    main()

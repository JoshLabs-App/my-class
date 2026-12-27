#!/usr/bin/env python3
"""讲道之间的关联：相关讲道 / 主题脉络 / 神学主线路径 / 检索线索。只读 library.sqlite，不调模型，不动库结构，全部写静态文件。

  python3 scripts/library/relations_build.py            # 全部生成
  python3 scripts/library/relations_build.py --only related   # 只做某一项：related | topics | path | worker

产出：
  public/library/related/<NNN>.json      每篇讲道 3-5 篇相关（按 id 的 FNV-1a 哈希分 128 片，页面只取一片）
  public/library/topic-graph.json        79 个主题：共现的相关主题、神学先后顺序、阶段、学习路径排序与下一条
  public/library/paths.json              只追加 / 替换 id=mainline 的「神学主线」一条，其余 14 条原样不动
  workers/tingdao-library/src/graph.generated.js   检索接口「顺着关联带出相邻主题与经文」用的线索表
规则：争议议题（核心主题属于 contested）的讲道不进推荐位（和导读、学习路径同一条规矩）。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from relations_lib import *  # noqa

OUT = REPO / "public/library"
SHARDS = 128
ORDER_FILE = LIB_DATA / "topic-order.json"
MIN_REL, MAX_REL = 3, 5
MAX_PASSAGE = 2


def fnv1a(s: str) -> int:
    h = 0x811C9DC5
    for b in s.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def one_line(thesis: str, limit: int = 90) -> str:
    t = re.sub(r"\s+", "", thesis or "")
    if not t:
        return ""
    parts = re.findall(r"[^。！？]+[。！？]?", t)
    s = parts[0]
    if len(s) < 20 and len(parts) > 1:
        s += parts[1]
    if len(s) > limit:
        cut = s[:limit]
        i = max(cut.rfind("，"), cut.rfind("、"), cut.rfind("；"))
        s = (cut[:i] if i >= 28 else cut).rstrip("，、；") + "…"
    return s.rstrip("；，、")


def passage_pairs(D):
    """同一段主经文：返回 sid -> [(other, jaccard, label)]；只在有主经文的讲道之间算，广泛总览（>3 章）已在读取时剔除。"""
    S = D["S"]
    vs = {}
    lab = {}
    chap = defaultdict(list)
    for sid, rngs in D["main"].items():
        if sid not in S:
            continue
        # 取跨度最窄的一段主经文
        rngs = sorted(rngs, key=lambda r: (r[3] - r[1], 0))
        b, sc, sv, ec, ev = rngs[0]
        vs[sid] = verse_set(*rngs[0])
        lab[sid] = ref_label(*rngs[0])
        for ch in range(sc, ec + 1):
            chap[(b, ch)].append(sid)
    out = defaultdict(list)
    for sid, a in vs.items():
        cand = set()
        for (b, ch, _v) in {(x[0], x[1], 0) for x in a}:
            cand.update(chap[(b, ch)])
        cand.discard(sid)
        for o in cand:
            if S[o]["sp"] == S[sid]["sp"]:
                continue
            ov = len(a & vs[o])
            if ov < 2:
                continue
            jac = ov / len(a | vs[o])
            small = ov / min(len(a), len(vs[o]))
            if jac >= 0.2 or (small >= 0.8 and ov >= 4):
                out[sid].append((o, max(jac, small * 0.8), lab[o]))
    return out


def similar(D, vec, post, top=60):
    S = D["S"]
    res = {}
    for sid, m in vec.items():
        acc = defaultdict(float)
        for f, (x, wf) in m.items():
            for o, y in post[f]:
                if o != sid:
                    acc[o] += wf * x * y
        res[sid] = sorted(acc.items(), key=lambda kv: -kv[1])[:top]
    return res


def reason(D, a, b):
    """为什么相关：共享的核心主题（按稀有度）> 关键词。"""
    S, topics = D["S"], D["topics"]
    sa, sb = S[a], S[b]
    shared = [t for t in sa["core"] if t in sb["core"] or t in sb["major"]] + [t for t in sa["major"] if t in sb["core"]]
    seen, names = set(), []
    for t in shared:
        if t not in seen:
            seen.add(t)
            names.append(topics[t]["zh"])
    if names:
        return "同主题：" + "、".join(names[:2])
    ka = {w for w in D["kwd"][a] if D["ok_kw"](w)}
    kb = {w for w in D["kwd"][b] if D["ok_kw"](w)}
    both = sorted(ka & kb, key=lambda w: D["gfreq"][w])[:2]
    return "相近要点：" + "、".join(both) if both else "相近内容"


def build_related(D):
    S = D["S"]
    vec, post, _ = build_vectors(D)
    sim = similar(D, vec, post)
    pp = passage_pairs(D)

    def entry(sid, w, g=0, c=0):
        e = {"i": sid, "t": S[sid]["title"], "s": S[sid]["sp"], "d": S[sid]["date"], "w": w, "g": g, "a": S[sid]["audio"], "c": c}
        return {k: v for k, v in e.items() if v}

    result, stats = {}, Counter()
    for sid, s in S.items():
        simmap = dict(sim[sid])
        picked, taken = [], set()
        sk = {s["series"]}
        titles = {s["stem"], s["title"]}

        def run(allow, flag):
            def can(o):
                if o in taken or not allow(o):
                    return False
                if S[o]["sp"] == s["sp"] and (S[o]["series"] in sk or S[o]["stem"] in titles):
                    return False
                return True

            def add(o, w, g=0):
                picked.append(entry(o, w, g, flag))
                taken.add(o)
                sk.add(S[o]["series"])
                titles.add(S[o]["stem"])

            # 1) 同一段经文，其他讲员：每位其他讲员最多 1 篇，共 ≤2 篇
            bysp = {}
            for o, jac, lbl in sorted(pp.get(sid, []), key=lambda x: (-x[1], -simmap.get(x[0], 0))):
                if can(o) and S[o]["sp"] not in bysp and (o in simmap or jac >= 0.45):
                    bysp[S[o]["sp"]] = (o, lbl)
            for sp, (o, lbl) in list(bysp.items())[: min(MAX_PASSAGE - sum(1 for e in picked if e.get("g")), MAX_REL - len(picked))]:
                add(o, f"同讲{lbl}", 1)
                stats["passage"] += 1
            # 2) 主题 / 关键词 / 经文综合相近：每个系列只留一篇；每位讲员先限 2 篇，不够再放宽
            for cap in (2, 5):
                for o, sc in sim[sid]:
                    if len(picked) >= MAX_REL:
                        break
                    if sc < 0.06 and len(picked) >= MIN_REL:
                        break
                    if not can(o) or any(S[o]["series"] == S[e["i"]]["series"] for e in picked):
                        continue
                    if sum(1 for e in picked if e["s"] == S[o]["sp"]) >= cap:
                        continue
                    add(o, reason(D, sid, o))

        run(lambda o: not S[o]["contested"], 0)
        npub = len(picked)
        if s["contested"] and len(picked) < MAX_REL:
            run(lambda o: S[o]["contested"], 1)  # 争议议题的讲道只给管理员看（c=1）
        if picked:
            result[sid] = picked
        else:
            stats["none"] += 1
        stats[f"n{npub}"] += 1
    return result, stats


def write_related(result):
    d = OUT / "related"
    d.mkdir(parents=True, exist_ok=True)
    for p in d.glob("*.json"):
        p.unlink()
    shards = defaultdict(dict)
    for sid, lst in result.items():
        shards[fnv1a(sid) % SHARDS][sid] = lst
    tot = 0
    for n in range(SHARDS):
        data = dict(sorted(shards.get(n, {}).items()))
        p = d / f"{n:03d}.json"
        p.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        tot += p.stat().st_size
    return tot


def load_order(topics):
    o = json.loads(ORDER_FILE.read_text(encoding="utf-8"))
    ids = [t for st in o["stages"] for t in st["topics"]]
    assert sorted(ids) == sorted(topics), f"topic-order.json 要覆盖全部主题且不重复：缺 {set(topics) - set(ids)}，多 {set(ids) - set(topics)}"
    return o


def topic_cooccur(D, top=8):
    """主题共现：每篇讲道里 core=1、major=0.35 的主题向量，按讲道求余弦；n = 同时讲到两个主题的讲道篇数。"""
    S = D["S"]
    w = defaultdict(lambda: defaultdict(float))
    both = Counter()
    sq = Counter()
    for s in S.values():
        m = {t: 1.0 for t in s["core"]}
        for t in s["major"]:
            m.setdefault(t, 0.35)
        for t, x in m.items():
            sq[t] += x * x
        for a in m:
            for b in m:
                if a != b:
                    w[a][b] += m[a] * m[b]
                    both[(a, b)] += 1
    rel = {}
    for a in D["topics"]:
        sc = [(b, x / ((sq[a] * sq[b]) ** 0.5 or 1)) for b, x in w[a].items() if both[(a, b)] >= 3]
        sc.sort(key=lambda kv: -kv[1])
        rel[a] = [[b, both[(a, b)]] for b, _ in sc[:top]]
    return rel, {t: sq[t] for t in D["topics"]}


def path_order(order, paths):
    """学习路径按首个主题在神学顺序里的位置排：阶段 → 阶段内顺序；下一条 = 排序后的后一条（神学主线单列在最前，不参与「下一条」）。"""
    pos = {t: i for i, t in enumerate(t for st in order["stages"] for t in st["topics"])}
    stage_of = {t: n for n, st in enumerate(order["stages"]) for t in st["topics"]}
    rows = []
    for i, p in enumerate(paths):
        if p["id"] == "mainline":
            continue
        t0 = min(p["topics"], key=lambda t: pos.get(t, 999))
        rows.append((stage_of.get(p["topics"][0], 99), pos.get(p["topics"][0], 999), i, p["id"]))
    rows.sort()
    ids = [r[3] for r in rows]
    return {
        "order": ids,
        "stage": {r[3]: r[0] for r in rows},
        "next": {a: b for a, b in zip(ids, ids[1:])},
    }


MAIN_CACHE = LIB_DATA / "mainline-cache.json"


def mainline_picks(D, cfg, pool):
    """每站从 8 个候选里挑最适合入门、最集中讲这个主题的一篇；缓存在 data/mainline-cache.json（删掉才会重挑，要有 Claude）。"""
    S = D["S"]
    if MAIN_CACHE.exists():
        c = json.loads(MAIN_CACHE.read_text(encoding="utf-8"))
        if all(c.get(t) in S for t, _ in cfg["steps"]):
            return c
    lines = []
    for tid, note in cfg["steps"]:
        lines.append(f"## 站 {tid}（{D['topics'][tid]['zh']}）：{note}")
        for sid in pool.get(tid, []):
            s = S[sid]
            lines.append(f"- {sid} | {SPK_ZH[s['sp']]} | 《{s['title']}》 | {s['thesis'][:110]}")
    prompt = ("下面是一条「神学主线」学习路径的 14 站，每站有 8 篇候选讲道。请每站挑 1 篇：最集中讲这一站的主题、最适合初学者读、"
              "讲得清楚完整（不要问答集、不要只是顺带提到、不要偏题的个案）；整条路径里三位讲员（麦克阿瑟、派博、高路）都要出现，同一篇不要重复。"
              "只能从候选里选，原样返回讲道 id。\n\n" + "\n".join(lines))
    schema = {"type": "object", "properties": {"picks": {"type": "array", "items": {"type": "object", "properties": {"topic": {"type": "string"}, "id": {"type": "string"}}, "required": ["topic", "id"]}}}, "required": ["picks"]}
    out, _ = claude_json(prompt, schema, model="sonnet", effort="low", timeout=600)
    got = {x["topic"]: x["id"] for x in out["picks"]}
    res = {t: got.get(t) for t, _ in cfg["steps"]}
    bad = [t for t, i in res.items() if i not in pool.get(t, [])]
    if bad:
        raise SystemExit(f"挑选结果不在候选里：{bad}")
    MAIN_CACHE.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    return res


def build_mainline(D, order):
    """神学主线路径：每站挑一篇（轮流三位讲员；争议议题的站只用核心主题不争议的讲道；问答集、没摘要的不用）。"""
    S, topics = D["S"], D["topics"]
    cfg = order["mainline"]
    spk = ["mac", "piper", "gaolu"]
    used, steps, pool = set(), [], {}
    frac = defaultdict(Counter)  # 讲道 -> 主题 -> 有多少逐段摘要标了这个主题（越集中越像「专讲这个主题」）
    nch = Counter()
    for sid, tp in lib_conn().execute("select sermon_id, topics from chunks"):
        nch[sid] += 1
        try:
            for t in json.loads(tp or "[]"):
                frac[sid][t] += 1
        except Exception:
            pass
    for n, (tid, note) in enumerate(cfg["steps"]):
        contested = topics[tid]["contested"]
        cands = []
        for sid, s in S.items():
            if s["contested"] or sid in used:
                continue
            if tid not in s["core"] and not (contested and tid in s["major"]):
                continue
            if re.search(r"问答|Q&A|第\d+集|问与答", s["title"]):
                continue
            th = s["thesis"]
            sc = (2.0 if s["core"][:1] == [tid] else 1.0 if tid in s["core"] else 0) + (0.3 if s["audio"] else 0) + (0.3 if D["main"].get(sid) else 0)
            sc += 0.4 if 40 <= len(th) <= 160 else 0
            sc += 4.0 * frac[sid][tid] / max(1, nch[sid])
            sc -= 0.2 * max(0, len(s["core"]) - 2)
            sc += 0.5 if s["sp"] == spk[n % 3] else 0
            cands.append((sc, sid))
        if not cands:
            continue
        cands.sort(key=lambda x: (-x[0], x[1]))
        pool[tid] = [c[1] for c in cands[:8]]
        sid = cands[0][1]
        used.add(sid)
        s = S[sid]
        steps.append({k: v for k, v in {"i": sid, "t": s["title"], "s": SPK_ZH.get(s["sp"], s["sp"]), "d": s["date"], "l": one_line(s["thesis"]), "a": s["audio"], "n": note}.items() if v != ""})
    picks = mainline_picks(D, cfg, pool)
    if picks:  # 人工评审式挑选（Claude 一次性挑，结果存缓存，到期后只读缓存）
        steps = []
        for tid, note in cfg["steps"]:
            sid = picks.get(tid)
            if sid in S:
                s_ = S[sid]
                steps.append({k: v for k, v in {"i": sid, "t": s_["title"], "s": SPK_ZH.get(s_["sp"], s_["sp"]), "d": s_["date"], "l": one_line(s_["thesis"]), "a": s_["audio"], "n": note}.items() if v != ""})
    return {"id": cfg["id"], "title": cfg["title"], "sub": cfg["sub"], "summary": cfg["summary"], "topics": [t for t, _ in cfg["steps"] if not topics[t]["contested"]], "steps": steps}


def write_topics_and_path(D):
    order = load_order(D["topics"])
    rel, _ = topic_cooccur(D)
    pj = json.loads((OUT / "paths.json").read_text(encoding="utf-8"))
    main = build_mainline(D, order)
    paths = [p for p in pj["paths"] if p["id"] != "mainline"]
    meta = path_order(order, paths)
    graph = {"built_at": now(), "stages": [{"id": s_["id"], "name": s_["name"], "topics": s_["topics"]} for s_ in order["stages"]], "rel": rel, "paths": meta}
    (OUT / "topic-graph.json").write_text(json.dumps(graph, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    pj["paths"] = [main] + paths
    pj["built_at"] = now()
    (OUT / "paths.json").write_text(json.dumps(pj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"[topics] 79 个主题各配 {min(len(v) for v in rel.values())}-{max(len(v) for v in rel.values())} 个相关主题；12 个阶段；学习路径排序 {meta['order']}；主线 {len(main['steps'])} 步")
    return graph, order


def build_worker(D, graph):
    """检索接口的线索表：主题 → 相邻主题（含争议标记）与最常引用的经文；章 → 最常讲到的主题。"""
    S, topics = D["S"], D["topics"]
    lc = lib_conn()
    cnt = defaultdict(Counter)   # topic -> 经文标签 -> 篇数
    chap = defaultdict(Counter)  # topic -> 章标签 -> 篇数
    chtop = defaultdict(Counter) # 章 -> 主题 -> 篇数
    seen = defaultdict(set)
    for sid, book, sc, sv, ec, ev, src in lc.execute("select sermon_id,book,sc,coalesce(sv,1),ec,coalesce(ev,200),source from sermon_refs where sc>=1 and ec>=sc"):
        s = S.get(sid)
        if not s or not s["core"]:
            continue
        if src == "model-key" and ec == sc:
            lab = ref_label(book, sc, sv, ec, ev)
            if sv != ev and not lab.endswith("章"):
                pass
            for t in s["core"]:
                if (t, lab, sid) not in seen[t]:
                    seen[t].add((t, lab, sid))
                    cnt[t][lab] += 1
        if src in ("corpus", "model-main") and ec - sc <= 2:
            for ch in range(sc, ec + 1):
                for t in s["core"]:
                    if (t, f"{book}.{ch}", sid) not in seen[t]:
                        seen[t].add((t, f"{book}.{ch}", sid))
                        chtop[f"{book}.{ch}"][t] += 1
                        chap[t][f"{BOOK_CODE_TO_ZH.get(book, book)} {ch} 章"] += 1
    out = {"rel": {}, "scr": {}, "ch": {}}
    for t in topics:
        out["rel"][t] = [[b, n] for b, n in graph["rel"][t][:6]]
        sc = [k for k, n in cnt[t].most_common(8) if n >= 3 and not k.endswith(" 章")][:3]
        sc += [k for k, n in chap[t].most_common(4) if n >= 3 and k not in sc][:2]
        out["scr"][t] = sc[:5]
    for k, c in chtop.items():
        top = [t for t, n in c.most_common(3) if n >= 3]
        if top:
            out["ch"][k] = top
    js = ("// 由 scripts/library/relations_build.py 生成，不要手改。主题共现、各主题最常引用的经文、各章最常讲到的主题（只读 library.sqlite 的摘要卡与经文坐标，不含讲员观点）。\n"
          f"export const GRAPH = {json.dumps(out, ensure_ascii=False, separators=(',', ':'))};\n")
    (REPO / "workers/tingdao-library/src/graph.generated.js").write_text(js, encoding="utf-8")
    print(f"[worker] graph.generated.js {len(js)/1024:.0f} KB（主题 {len(out['rel'])}，章 {len(out['ch'])}）")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    a = ap.parse_args()
    only = set(a.only.split(",")) if a.only else {"related", "topics", "path", "worker"}
    D = load_all()
    print(f"[relations] 讲道 {D['N']} 篇，关键词词表 {sum(1 for w in D['gfreq'] if D['ok_kw'](w))} 个")
    if "related" in only:
        res, st = build_related(D)
        size = write_related(res)
        print(f"[related] {len(res)} 篇有相关讲道（分 {SHARDS} 片，共 {size/1024:.0f} KB）；分布 {dict(sorted(st.items()))}")
    if only & {"topics", "path", "worker"}:
        graph, order = write_topics_and_path(D)
        build_worker(D, graph)


if __name__ == "__main__":
    main()

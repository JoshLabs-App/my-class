#!/usr/bin/env python3
"""争议议题「各方立场对照」数据：public/library/compare.json（24 个 contested 主题）。

  python3 scripts/library/compare_build.py                # 只补还没生成的主题（缓存 scripts/library/data/compare-cache.json）
  python3 scripts/library/compare_build.py --only election,rapture --force

内容来源（都已过资源库的回答规则）：各讲员立场 stances.json（摘要 + 出处记录）、主题综述里「这个主题讲什么」。
Claude（sonnet）只多做一件事：把议题拆成 2-3 个具体问题，每位讲员在每个问题上一句话（必须挂自己的出处记录编号，挂不上就不写）。
不归纳共同点 / 共识，不裁决（回答规则第 5 条）；固定开头句、免责句由前端写死。2026-12-26 订阅到期前跑完，之后只读缓存。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

TOPICS = {t["id"]: t for t in json.loads((LIB_DATA / "topics.json").read_text(encoding="utf-8"))["topics"]}
STANCES = json.loads((LIB_DATA / "stances.json").read_text(encoding="utf-8"))
SYSTEM = (LIB_DATA / "system-prompt.md").read_text(encoding="utf-8")
CACHE = LIB_DATA / "compare-cache.json"
OUT = REPO / "public/library/compare.json"
SPK = {"约翰·麦克阿瑟": ("macarthur", "麦克阿瑟"), "约翰·派博": ("piper", "派博"), "高路": ("gaolu", "高路")}
ORDER = ["macarthur", "piper", "gaolu"]
SCHEMA = {
    "type": "object",
    "properties": {
        "question": {"type": "string"},
        "dims": {"type": "array", "items": {"type": "object", "properties": {
            "q": {"type": "string"},
            "pos": {"type": "array", "items": {"type": "object", "properties": {
                "speaker": {"type": "string", "enum": ORDER}, "text": {"type": "string"}, "ev": {"type": "array", "items": {"type": "string"}}},
                "required": ["speaker", "text", "ev"]}}},
            "required": ["q", "pos"]}},
    },
    "required": ["question", "dims"],
}


def about(tid: str) -> str:
    p = REPO / f"public/library/topics/{tid}.md"
    if not p.exists():
        return ""
    m = re.search(r"## 这个主题讲什么\n+(.+?)(?:\n## |\Z)", p.read_text(encoding="utf-8"), re.S)
    return re.sub(r"\s+", "", m.group(1)).strip() if m else ""


def records(tid: str):
    out = {}
    for s in STANCES:
        if s["topic"] == tid and s["speaker"] in SPK:
            key = SPK[s["speaker"]][0]
            out[key] = {"summary": s["summary"], "n": s["n_records"],
                        "evidence": [{"ref": f"{key[0]}{i+1}", **e} for i, e in enumerate(s["evidence"])]}
    return out


def gen(tid: str):
    rec = records(tid)
    zh = TOPICS[tid]["zh"]
    blocks = []
    for k in ORDER:
        if k not in rec:
            continue
        ev = "\n".join(f"  [{e['ref']}]《{e['title']}》{e['date']}：{e['quote_zh']}" for e in rec[k]["evidence"])
        blocks.append(f"【{SPK_NAME[k]}】立场摘要：{rec[k]['summary']}\n出处记录：\n{ev}")
    prompt = f"""{SYSTEM}

---
任务：为争议议题「{zh}」做一页「各方立场对照」。只依据下面各讲员的立场摘要和出处记录，不要补充记录里没有的内容。
1. question：把这个议题写成一个中立的问句（≤30 字），不带倾向。
2. dims：拆成 2-3 个「具体问题」（q，≤20 字，问句）。每个问题下，**记录里确实涉及这个问题的讲员**各写一句（text，≤50 字，用「主张……」「认为……」口吻，不写「圣经说」，不替他补充），并在 ev 里填支撑这句话的出处记录编号（只能填该讲员自己的编号，如 m1 p2 g3）。记录没有涉及的讲员就不要出现在 pos 里，不要猜。
3. 不要归纳「共同点」「共识」，不要评价谁对谁错，不要写总结性结论。
记录：
{chr(10).join(blocks)}"""
    out, _ = claude_json(prompt, SCHEMA, model="sonnet", effort="low", timeout=420)
    valid = {k: {e["ref"] for e in rec[k]["evidence"]} for k in rec}
    dims = []
    for d in out["dims"][:3]:
        pos = []
        for p in d["pos"]:
            k = p["speaker"]
            ev = [x for x in p["ev"] if k in valid and x in valid[k]]
            if k in valid and ev and p["text"].strip():
                pos.append({"speaker": k, "text": p["text"].strip(), "ev": ev[:3]})
        if pos and d["q"].strip():
            dims.append({"q": d["q"].strip(), "pos": pos})
    return {"question": out["question"].strip(), "dims": dims}


SPK_NAME = {v[0]: v[1] for v in SPK.values()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()
    cache = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {}
    ids = [t for t in TOPICS if TOPICS[t]["contested"] and records(t)]
    todo = [t for t in ids if (not a.only or t in a.only.split(",")) and (a.force or t not in cache)]

    def one(t):
        try:
            return t, gen(t), None
        except Exception as e:  # noqa
            return t, None, str(e)[:200]

    with ThreadPoolExecutor(a.workers) as ex:
        for t, r, err in ex.map(one, todo):
            if err:
                print(f"[compare] {t} 失败：{err}")
            else:
                cache[t] = r
                print(f"[compare] {t} 完成：{len(r['dims'])} 个问题")
                CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")
    topics = []
    for t in ids:
        if t not in cache:
            continue
        rec = records(t)
        topics.append({
            "id": t, "zh": TOPICS[t]["zh"], "group": TOPICS[t]["group"], "note": TOPICS[t].get("note", ""),
            "question": cache[t]["question"], "dims": cache[t]["dims"],
            "speakers": [{"key": k, "name": SPK_NAME[k], "summary": rec[k]["summary"], "n": rec[k]["n"],
                          "ev": [{"ref": e["ref"], "id": e["sermon_id"], "t": e["title"], "d": e["date"][:7], "q": e["quote_zh"]} for e in rec[k]["evidence"]]}
                         for k in ORDER if k in rec],
        })
    OUT.write_text(json.dumps({"built_at": now(), "topics": topics}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"[compare] 写入 {OUT.name}：{len(topics)}/{len(ids)} 个主题，{OUT.stat().st_size/1024:.0f} KB")


if __name__ == "__main__":
    main()

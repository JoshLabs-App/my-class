#!/usr/bin/env python3
"""导出搜索框用的讲道索引 suggest-index.json（每篇一条：标题、讲员、日期、主经文、摘要片段、主题、经文坐标、链接）。

资源库 Worker 的 /api/library/suggest 把它整份读进内存做模糊匹配（不占 D1 读额度）。
  python3 scripts/library/export_suggest.py            # 写 work/export/suggest-index.json
  python3 scripts/library/export_suggest.py --upload   # 同时传 R2 library/suggest-index.json
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

OUT = CORPUS_ROOT / "work/export/suggest-index.json"
SPK = {"macarthur": "mac", "piper": "piper", "gaolu": "gaolu"}
SPK_ZH = {"约翰·麦克阿瑟": "麦克阿瑟", "约翰·派博": "派博", "高路": "高路"}
TX_BASE = "https://td.askbible.me/?tx="


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--upload", action="store_true")
    a = ap.parse_args()
    lc = lib_conn()
    topics = {t["id"]: t for t in json.loads((LIB_DATA / "topics.json").read_text(encoding="utf-8"))["topics"]}
    refs = {}
    for r in lc.execute("select sermon_id,book,sc,ec,source from sermon_refs order by case source when 'corpus' then 0 when 'model-main' then 1 else 2 end"):
        refs.setdefault(r["sermon_id"], []).append([r["book"], r["sc"], r["ec"], 0 if r["source"] != "model-key" else 1])
    rows = lc.execute("""select s.*, c.title_zh as c_title, c.thesis, c.main_passage, c.topics as c_topics
                         from sermons s left join cards c on c.sermon_id=s.id and c.text_hash=s.text_hash order by s.date desc, s.id""").fetchall()
    docs = []
    for s in rows:
        rs, seen = [], set()
        for b, sc, ec, k in refs.get(s["id"], []):
            if (b, sc, ec) not in seen:
                seen.add((b, sc, ec))
                rs.append([b, sc, ec, k])
        tps = []
        for t in json.loads(s["c_topics"] or "[]"):
            if t["id"] in topics and t["id"] not in tps:
                tps.append(t["id"])
        title = (s["c_title"] or s["title_zh"] or "").strip()
        audio = 1 if s["has_audio"] else 0
        docs.append({
            "k": s["id"], "t": title or s["title_en"], "e": s["title_en"] if title else "",
            "s": SPK_ZH.get(s["speaker_zh"], s["speaker_zh"]), "p": SPK.get(s["speaker"], s["speaker"]),
            "d": s["date"] or "", "b": (s["main_passage"] or "").strip() or (s["scripture_raw"] or "").strip(),
            "sm": (s["thesis"] or "").strip()[:90], "a": audio, "l": s["lang"],
            "u": (s["tingdao_url"] if audio and s["tingdao_url"] else TX_BASE + s["id"]),
            "o": s["source_url"] or "", "tp": tps[:4], "r": rs[:8],
        })
    meta_topics = {i: [t["zh"], (t.get("en") or "").split(",")[0].strip(), t.get("aliases", [])] for i, t in topics.items()}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"v": 1, "built_at": now(), "topics": meta_topics, "docs": docs}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"[suggest] {len(docs)} 篇（有摘要卡 {sum(1 for d in docs if d['sm'])}）→ {OUT} ({OUT.stat().st_size/1e6:.2f} MB)")
    if a.upload:
        r2_put("library/suggest-index.json", OUT, "application/json; charset=utf-8", "public, max-age=300")
        print("[suggest] 已传 R2 library/suggest-index.json")


if __name__ == "__main__":
    main()

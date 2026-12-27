#!/usr/bin/env python3
"""导出「文字讲道」清单 tx-sermons.json：没有音频、有摘要卡的讲道，带经文坐标（主经文 / 引用经文）。

寻到 gen-companion-index.mjs（分章规则唯一出处）读它，把每篇分到章末；听到网页也用同一份分到章。
  python3 scripts/library/export_tx.py            # 写 work/export/tx-sermons.json
  python3 scripts/library/export_tx.py --upload   # 同时传 R2 library/tx-sermons.json
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

OUT = CORPUS_ROOT / "work/export/tx-sermons.json"
SHORT = {"约翰·麦克阿瑟": "麦克阿瑟", "约翰·派博": "派博", "高路": "高路"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--upload", action="store_true")
    a = ap.parse_args()
    lc = lib_conn()
    rows = lc.execute("""select s.*, c.title_zh as c_title, c.thesis, c.key_verses, c.topics as c_topics
                         from sermons s join cards c on c.sermon_id=s.id and c.text_hash=s.text_hash
                         where s.has_audio=0 order by s.id""").fetchall()
    refs = {}
    for r in lc.execute("select sermon_id,book,sc,ec,source from sermon_refs"):
        refs.setdefault(r["sermon_id"], []).append(r)
    out = []
    for s in rows:
        rs = refs.get(s["id"], [])
        direct = [(r["book"], r["sc"], r["ec"]) for r in rs if r["source"] in ("corpus", "model-main")]
        keyr = [(r["book"], r["sc"], r["ec"]) for r in rs if r["source"] == "model-key"]
        seen = set(direct)
        r_list = [[b, sc, ec, "d"] for b, sc, ec in dict.fromkeys(direct)]
        for b, sc, ec in dict.fromkeys(keyr):
            if (b, sc, ec) not in seen:
                r_list.append([b, sc, ec, "c"])
        thesis = (s["thesis"] or "").strip()
        out.append({
            "id": s["id"], "t": s["c_title"] or s["title_zh"] or s["title_en"], "s": SHORT.get(s["speaker_zh"], s["speaker_zh"]),
            "d": s["date"] or "", "sm": thesis[:110], "u": s["source_url"] or s["tingdao_url"] or "",
            "ts": 1 if s["lang"] == "zh" else 0, "r": r_list,
            "tp": [t["id"] for t in json.loads(s["c_topics"] or "[]")][:2],
        })
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"v": 1, "built_at": now(), "sermons": out}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    no_ref = sum(1 for o in out if not o["r"])
    print(f"[tx] {len(out)} 篇文字讲道（无坐标 {no_ref}）→ {OUT} ({OUT.stat().st_size/1e6:.2f} MB)")
    if a.upload:
        r2_put("library/tx-sermons.json", OUT, "application/json; charset=utf-8", "public, max-age=300")
        print("[tx] 已传 R2 library/tx-sermons.json")


if __name__ == "__main__":
    main()

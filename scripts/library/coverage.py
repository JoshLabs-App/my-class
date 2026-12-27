#!/usr/bin/env python3
"""覆盖核对：66 卷 1189 章每章接入几篇讲道（音频 / 文字），以及缺经节坐标的清单。

  python3 scripts/library/coverage.py            # 打印总览，写 docs/library/coverage-chapters.{json,md}
  python3 scripts/library/coverage.py --live     # 另拉寻到线上章末文件，对比「线上现在显示几篇」
  python3 scripts/library/coverage.py --check    # 空章数 > 0 时退出码 1（给发布前检查用）
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa


def live_td_counts():
    out = {}
    for b in BOOK_ORDER:
        try:
            req = urllib.request.Request(f"https://td-media.askbible.me/companion/td/{b}.json?t={int(time.time())}", headers={"User-Agent": "Mozilla/5.0 tingdao-library"})
            with urllib.request.urlopen(req, timeout=30) as r:
                d = json.loads(r.read())
        except Exception as e:
            print(f"[live] {b} 取不到: {e}", file=sys.stderr)
            continue
        for ch, v in d.items():
            out[f"{b}.{ch}"] = v.get("total") or len(v.get("ls", []))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--live", action="store_true")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--write", action="store_true", help="写 docs/library/coverage-chapters.*")
    a = ap.parse_args()

    keys = load_chapter_keys()
    c = corpus_conn()
    rows = c.execute("select id,speaker,has_audio,has_full_text,text_en,text_zh,scripture_raw from sermons").fetchall()
    ranges = defaultdict(list)
    for r in c.execute("select sermon_id,book_code,start_ch,end_ch from sermon_verses"):
        ranges[r["sermon_id"]].append((r["book_code"], r["start_ch"], r["end_ch"]))

    per = {k: {"audio": [], "text": [], "notext": []} for k in keys}
    stat = defaultdict(int)
    no_ref = []
    for r in rows:
        sid = r["id"]
        txt, _ = sermon_text(r)
        has_text = len(txt) >= 800
        stat["total"] += 1
        stat[f"{r['speaker']}_total"] += 1
        if has_text:
            stat["with_text"] += 1
        if r["has_audio"]:
            stat["audio"] += 1
        else:
            stat["no_audio"] += 1
            if has_text:
                stat["no_audio_with_text"] += 1
            else:
                stat["no_audio_no_text"] += 1
        if sid not in ranges:
            stat["no_ref"] += 1
            stat[f"no_ref_{r['speaker']}"] += 1
            if has_text:
                stat["no_ref_with_text"] += 1
            no_ref.append({"id": sid, "speaker": r["speaker"], "audio": r["has_audio"], "has_text": has_text})
            continue
        stat["with_ref"] += 1
        seen = set()
        for b, sc, ec in ranges[sid]:
            for bk, ch in chapters_of_range(b, sc, ec):
                k = f"{bk}.{ch}"
                if k in per and k not in seen:
                    seen.add(k)
                    bucket = "audio" if r["has_audio"] else ("text" if has_text else "notext")
                    per[k][bucket].append(sid)

    live = live_td_counts() if a.live else {}
    table = []
    for k in keys:
        p = per[k]
        table.append({
            "chapter": k, "audio": len(p["audio"]), "text": len(p["text"]), "notext": len(p["notext"]),
            "total": len(p["audio"]) + len(p["text"]), "live_audio_shown": live.get(k) if a.live else None,
        })
    empty = [t["chapter"] for t in table if t["total"] == 0]
    summary = {
        "built_at": now(), "chapters": len(keys), "empty_chapters": len(empty),
        "chapters_with_audio": sum(1 for t in table if t["audio"] > 0),
        "chapters_with_text_only_help": sum(1 for t in table if t["audio"] == 0 and t["text"] > 0),
        "stats": dict(stat),
    }
    if a.live:
        summary["live_chapters_with_td"] = sum(1 for t in table if t["live_audio_shown"])
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    print("空章前 30:", empty[:30])
    if a.write:
        LIB_DOCS.mkdir(parents=True, exist_ok=True)
        (LIB_DOCS / "coverage-chapters.json").write_text(json.dumps({"summary": summary, "chapters": table, "empty": empty}, ensure_ascii=False, indent=1), encoding="utf-8")
        by_book = defaultdict(list)
        for t in table:
            by_book[t["chapter"].split(".")[0]].append(t)
        L = [f"# 章节覆盖核对（{summary['built_at']}）\n",
             f"1189 章中：有音频讲道 {summary['chapters_with_audio']} 章；无音频但有文字讲道 {summary['chapters_with_text_only_help']} 章；**空章 {len(empty)} 章**。\n",
             "| 卷 | 章数 | 空章 | 音频篇数 | 文字篇数 | 空章列表 |", "|---|---:|---:|---:|---:|---|"]
        for b in BOOK_ORDER:
            ts = by_book[b]
            e = [t["chapter"].split(".")[1] for t in ts if t["total"] == 0]
            L.append(f"| {BOOK_CODE_TO_ZH[b]} | {len(ts)} | {len(e)} | {sum(t['audio'] for t in ts)} | {sum(t['text'] for t in ts)} | {','.join(e) if len(e) <= 40 else ','.join(e[:40]) + '…'} |")
        (LIB_DOCS / "coverage-chapters.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    if a.check and empty:
        sys.exit(1)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""按经文查「各讲员怎么讲」：从本机 library.sqlite 生成 public/library/voices/<卷>.json（每卷一个文件，静态发布，不动 D1）。

  python3 scripts/library/export_voices.py            # 生成全部
  python3 scripts/library/export_voices.py --book ROM # 只生成一卷

每章每位讲员最多留 PER_SPEAKER 篇（主经文覆盖本章在前、经文范围窄在前、有音频在前、日期新在前），
带这一章里它讲的节范围 [v1,v2]，前端按节过滤。一句话摘要 = 摘要卡核心论点的第一句（不调模型）。
章规则与 export_library.chapter_index_rows 一致：主经文跨度 >12 章、关键经文跨度 >3 章的不算。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

OUT = REPO / "public/library/voices"
PER_SPEAKER = 10
MAIN_SPAN_MAX = 12
KEY_SPAN_MAX = 3
END = 200  # 数据里「到本章末」的哨兵值
SPEAKERS = {"macarthur": "mac", "piper": "piper", "gaolu": "gaolu"}


def one_line(thesis: str, limit: int = 90) -> str:
    """核心论点取前一两句：第一句太短（<20 字）就接上第二句，超长在逗号处截断。"""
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


def label(book, sc, sv, ec, ev):
    z = BOOK_CODE_TO_ZH.get(book, book)
    if sc == ec:
        if sv <= 1 and ev >= END:
            return f"{z} {sc}"
        return f"{z} {sc}:{sv}" + (f"-{ev}" if ev not in (sv, END) else "")
    return f"{z} {sc}:{sv}-{ec}:{'' if ev >= END else ev}".rstrip(":")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--book")
    a = ap.parse_args()
    lc = lib_conn()
    rows = lc.execute(
        """select r.book, r.sc, coalesce(r.sv,1), r.ec, coalesce(r.ev,200), r.source, s.id, s.speaker, s.date, s.has_audio, s.tingdao_short,
                  coalesce(nullif(c.title_zh,''), nullif(s.title_zh,''), s.title_en), c.thesis
           from sermon_refs r join sermons s on s.id=r.sermon_id join cards c on c.sermon_id=s.id and c.text_hash=s.text_hash
           where r.sc>=1 and r.ec>=r.sc and c.thesis is not null and c.thesis!=''"""
    ).fetchall()
    best = {}  # (book, ch, sid) -> (rankkey, entry)
    for book, sc, sv, ec, ev, src, sid, sp, date, audio, short, title, thesis in rows:
        if a.book and book != a.book:
            continue
        if sp not in SPEAKERS:
            continue
        main_ = src in ("corpus", "model-main")
        span = ec - sc + 1
        if span > (MAIN_SPAN_MAX if main_ else KEY_SPAN_MAX):
            continue
        for ch in range(sc, ec + 1):
            v1 = sv if ch == sc else 1
            v2 = (ev if ch == ec else END)
            vspan = (min(v2, 176) - v1 + 1) if span == 1 else 99
            rk = (0 if main_ else 1, span, vspan, 0 if audio else 1)
            key = (book, ch, sid)
            if key in best and best[key][0] <= rk:
                continue
            e = {"i": sid, "t": title, "d": (date or "")[:7], "l": one_line(thesis), "b": label(book, sc, sv, ec, ev), "v": [v1, v2 if v2 < END else 0], "k": 0 if main_ else 1}
            if audio and short:
                e["a"] = short
            best[key] = (rk, e, date or "", SPEAKERS[sp])
    per = defaultdict(list)
    for (book, ch, sid), (rk, e, date, sp) in best.items():
        per[(book, ch, sp)].append((rk, date, e))
    books = defaultdict(dict)
    for (book, ch, sp), items in per.items():
        items.sort(key=lambda x: x[1], reverse=True)
        items.sort(key=lambda x: x[0])
        books[book].setdefault(str(ch), {})[sp] = [e for _, _, e in items[:PER_SPEAKER]]
    OUT.mkdir(parents=True, exist_ok=True)
    total = 0
    for book, chs in sorted(books.items()):
        data = {c: chs[c] for c in sorted(chs, key=int)}
        p = OUT / f"{book}.json"
        p.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        total += p.stat().st_size
    print(f"[voices] {len(books)} 卷、{sum(len(c) for c in books.values())} 章，共 {total/1024:.0f} KB")


if __name__ == "__main__":
    main()

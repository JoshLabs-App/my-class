#!/usr/bin/env python3
"""高路：线上有文字页（R2 reading/<crk>.json）、语料库有行，但本地没有转写稿 .txt、资源库没有摘要卡的课，把文字页写成转写稿（资源库的原文来源）。

只新建文件，已有的 .txt 一概不动（校对覆盖走 proofread_gaolu.py）。格式与 collect_win_transcripts.py 的产物一致：
  # <标题>\\n书卷：<书卷>\\n听道链接：<url>\\n\\n<每段一行>
用法：python3 scripts/library/gaolu_from_reading.py [--dry] [--skip KEY,KEY]
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

FINDINGS = CORPUS_ROOT / "work/audit-2026-12/findings.json"


def fetch(crk):
    url = "https://td-audio.askbible.me/reading/" + urllib.parse.quote(crk) + ".json"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 tingdao-library"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry", action="store_true")
    ap.add_argument("--skip", default="")
    a = ap.parse_args()
    skip = set(filter(None, a.skip.split(",")))
    cc = corpus_conn()
    todo = []
    for x in json.loads(FINDINGS.read_text(encoding="utf-8")):
        if x["speaker"] != "高路" or not x.get("crk") or x["key"] in skip:
            continue
        tx = GAOLU_TX / f"{x['key']}.txt"
        row = cc.execute("select title_zh,tingdao_book,tingdao_url from sermons where id=?", ("gaolu:" + x["key"],)).fetchone()
        if tx.exists() or not row or not (x.get("reading") or {}).get("cjk", 0) >= 800:
            continue
        todo.append((x, row))
    print(f"待写 {len(todo)} 篇")
    if a.dry:
        return

    def one(t):
        x, row = t
        d = fetch(x["crk"])
        body = "\n".join(p["t"].strip() for p in d["paras"] if p["t"].strip())
        head = f"# {row['title_zh']}\n书卷：{row['tingdao_book'] or x['book']}\n听道链接：{row['tingdao_url'] or 'https://td.askbible.me/' + x['short']}\n\n"
        (GAOLU_TX / f"{x['key']}.txt").write_text(head + body + "\n", encoding="utf-8")
        return x["key"], len(body)

    with ThreadPoolExecutor(4) as ex:
        res = list(ex.map(one, todo))
    print("已写", len(res), "篇，字数合计", sum(n for _, n in res))


if __name__ == "__main__":
    main()

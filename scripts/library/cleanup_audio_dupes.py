#!/usr/bin/env python3
"""清理 link_audio.py 关联之后留下的重复「旧音频行」（piper:audio-* / mac:audio-*），JOSHUA 12-25 批准。

只删同时满足全部条件的行（任何一条对不上就不删，列在 skipped 里）：
  1. id 形如 piper:audio-<课key> / mac:audio-<课key>，无文字稿（has_full_text=0 且无正文）；
  2. 恰好有一行文字稿行 T：match_method='audio_link'、has_audio=1，且 T 的 audio_url / 听道短码 / 听道课 id 与这行完全一致，
     T 不是音频行、不是 ZHS_ 官方中文编码；
  3. 这行的音频不是听道笔记朗读（audio/notes/）；
  4. 线上课程目录 catalog-zh.json 里这个 key 的课还在，短码一致、音频地址（去掉 ?v=）一致 —— 即线上课程用的就是这份音频；
  5. sermon_audio_links 里没有再指向这行的记录，T 的 sermon_audio_links 里有同一课；
  6. 资源库 library.sqlite 里没有这个 id。
删：sermons 行、sermons_fts 对应行、sermon_verses 对应行。不改表结构、不动文字稿行和任何 id / 标题 / 讲员 / 日期。

  python3 scripts/library/cleanup_audio_dupes.py            # 只核对，写 work/link-audio/cleanup-plan.json
  python3 scripts/library/cleanup_audio_dupes.py --apply    # 备份（若没有今天的）后删除
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

OUT = CORPUS_ROOT / "work/link-audio"
CATALOG = "https://td.askbible.me/data/v2/catalog-zh.json"


def norm(u):
    return (u or "").split("?")[0]


def live_lessons():
    req = urllib.request.Request(CATALOG, headers={"User-Agent": "Mozilla/5.0"})
    d = json.load(urllib.request.urlopen(req, timeout=120))
    return {l["key"]: l for b in d["books"] for s in b["series"] for l in s["lessons"]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    c = corpus_conn()
    lib = lib_conn()
    L = live_lessons()
    rows = [r for r in c.execute("select * from sermons where id like 'piper:audio-%' or id like 'mac:audio-%'")]
    by_audio = {}
    for t in c.execute("select * from sermons where match_method='audio_link'"):
        by_audio.setdefault((t["audio_url"], t["tingdao_lesson_id"]), []).append(t)
    refs = {r[0] for r in c.execute("select distinct sermon_id from sermon_audio_links")}
    tlinks = {(r[0], r[1]) for r in c.execute("select sermon_id, tingdao_lesson_id from sermon_audio_links")}
    ok, skipped = [], []
    for r in rows:
        why = None
        key = r["id"].split(":audio-", 1)[1]
        txt = (r["text_zh"] or "") + (r["text_en"] or "")
        ts = by_audio.get((r["audio_url"], r["tingdao_lesson_id"]), [])
        t = ts[0] if len(ts) == 1 else None
        live = L.get(key)
        if r["has_full_text"] or txt.strip():
            why = "这行有文字稿"
        elif "ZHS_" in r["id"] or "ZHS_" in (r["tingdao_lesson_id"] or ""):
            why = "官方中文下划线编码"
        elif (r["audio_url"] or "").startswith("audio/notes/") or "/notes/" in (r["audio_url"] or ""):
            why = "听道笔记朗读"
        elif len(ts) != 1:
            why = f"没有唯一的已关联文字稿行（{len(ts)} 行）"
        elif t["id"].find(":audio-") >= 0 or "ZHS_" in t["id"]:
            why = "目标是音频行或官方中文编码"
        elif not (t["has_audio"] and t["tingdao_short"] == r["tingdao_short"]):
            why = "文字稿行的音频链接与这行不一致"
        elif live is None:
            why = "线上课程目录里没有这个 key"
        elif live.get("short") != r["tingdao_short"] or norm(live.get("audioUrl")) != norm(r["audio_url"]):
            why = "线上课程的短码或音频地址与这行不一致"
        elif r["id"] in refs:
            why = "sermon_audio_links 里仍有记录指向这行"
        elif (t["id"], r["tingdao_lesson_id"]) not in tlinks:
            why = "文字稿行的 sermon_audio_links 里没有这一课"
        elif lib.execute("select 1 from sermons where id=?", (r["id"],)).fetchone():
            why = "资源库里有这个 id"
        (skipped if why else ok).append({"id": r["id"], "to": t["id"] if t else None, "title": r["title_zh"], "audio": r["audio_url"], "short": r["tingdao_short"], "why": why})
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "cleanup-plan.json").write_text(json.dumps({"delete": ok, "skip": skipped}, ensure_ascii=False, indent=1), encoding="utf-8")
    from collections import Counter
    print(f"音频行共 {len(rows)}；可清理 {len(ok)}；不动 {len(skipped)} {dict(Counter(s['why'] for s in skipped))}")
    if not a.apply:
        return
    cw = corpus_conn(rw=True)
    n = [0, 0, 0]
    with cw:
        for o in ok:
            n[0] += cw.execute("delete from sermons where id=?", (o["id"],)).rowcount
            n[1] += cw.execute("delete from sermons_fts where sermon_id=?", (o["id"],)).rowcount
            n[2] += cw.execute("delete from sermon_verses where sermon_id=?", (o["id"],)).rowcount
    print(f"已删：sermons {n[0]} 行，全文索引 {n[1]} 行，经文索引 {n[2]} 行")


if __name__ == "__main__":
    main()

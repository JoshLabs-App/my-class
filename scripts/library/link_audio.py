#!/usr/bin/env python3
"""把语料库里「有文字稿、没关联线上音频」的行，关联到同一篇的线上音频课（2026-12-25，JOSHUA 定）。

背景：build_corpus.py 按听到音频目录同步时，找不到文字行的音频课会另建一行 `piper:audio-*` / `mac:audio-*`（match_method=audio_only，
没有文字），于是同一篇讲道在库里是两行：有字没音频、有音频没字。资源库「文字讲道」只列 has_audio=0 的行，所以这些课既出现在
听到的音频课里，又出现在文字讲道里。这里把音频行的音频字段写到对应文字行上。

匹配（只用音频文件名里的稳定编号，不靠标题模糊匹配）：
  派博  audio/gty-new/gty-dg-<slug>.m4a            -> piper:<slug>
        audio/piper-full/<slug>-<12位哈希>.m4a      -> piper:<slug>
  麦克阿瑟  .../Sermons/<编号>_<哈希>.mp3（S3 外链）   -> mac:<编号>
        audio/gty-new/gty-<CODE>.m4a               -> mac:<CODE>
不关联（列清单）：目标文字行不存在；一个目标被多条音频行指到；目标已有别的音频；日期两边都有且不同；听道笔记朗读（DG-/DGT-，不是整篇讲道）。
动的只有目标行的音频字段（has_audio / audio_url / tingdao_*  / match_method）和 sermon_audio_links.sermon_id；不删行、不改表结构、不动 id / 标题 / 讲员 / 日期。

  python3 scripts/library/link_audio.py            # 只出计划（写 work/link-audio/plan.json、unlinked.csv）
  python3 scripts/library/link_audio.py --apply    # 备份后写 corpus.sqlite 与 library.sqlite，并让 D1 增量导出重传这些篇
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import shutil
import sys
import time
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

OUT = CORPUS_ROOT / "work/link-audio"
FIELDS = ["audio_url", "tingdao_short", "tingdao_url", "tingdao_lesson_id", "tingdao_book"]


def target_of(audio_url: str, speaker: str):
    a = (audio_url or "").split("?")[0]
    if speaker == "piper":
        m = re.fullmatch(r"audio/gty-new/gty-dg-(.+)\.m4a", a)
        if m:
            return "piper:" + m.group(1), "gty-new"
        m = re.fullmatch(r"audio/piper-full/(.+)-[0-9a-f]{12}\.m4a", a)
        if m:
            return "piper:" + m.group(1), "piper-full"
        if re.match(r"audio/notes/", a):
            return None, "听道笔记朗读（不是整篇讲道）"
        return None, "音频文件名没有可用编号"
    m = re.search(r"Sermons(?:%2F|/)(\d+)_", a)
    if m:
        return "mac:" + m.group(1), "s3-id"
    m = re.fullmatch(r"audio/gty-new/gty-(.+)\.m4a", a)
    if m:
        return "mac:" + m.group(1), "gty-new"
    return None, "音频文件名没有可用编号"


def plan():
    c = corpus_conn()
    rows = {r["id"]: r for r in c.execute("select * from sermons")}
    by_tgt = defaultdict(list)
    unl = []
    for r in rows.values():
        if ":audio-" not in r["id"] or r["speaker"] not in ("piper", "macarthur"):
            continue
        sp = "piper" if r["speaker"] == "piper" else "mac"
        tgt, how = target_of(r["audio_url"], "piper" if sp == "piper" else "mac")
        if not tgt:
            unl.append((r, None, how))
            continue
        by_tgt[tgt].append((r, how))
    links, noop = [], 0
    for tgt, lst in by_tgt.items():
        t = rows.get(tgt)
        r0 = lst[0][0]
        if len(lst) > 1:
            for r, how in lst:
                unl.append((r, tgt, f"多对一：{len(lst)} 条音频行指向同一篇文字行"))
            continue
        if t is None:
            unl.append((r0, tgt, "目标文字行不存在"))
            continue
        if t["has_audio"] and (t["audio_url"] or "") not in ("", r0["audio_url"]):
            unl.append((r0, tgt, "目标行已关联另一条音频"))
            continue
        if t["has_audio"] and t["audio_url"] == r0["audio_url"]:
            noop += 1
            continue
        d1, d2 = (t["date"] or ""), (r0["date"] or "")
        if d1 and d2 and d1 != d2:
            unl.append((r0, tgt, f"日期不一致 文字行 {d1} / 音频行 {d2}"))
            continue
        links.append({"from": r0["id"], "to": tgt, "how": lst[0][1], "speaker": t["speaker"], "title": t["title_zh"] or t["title_en"],
                      "date": d1 or d2, "audio": {k: r0[k] for k in FIELDS}})
    return links, unl, noop


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    links, unl, noop = plan()
    OUT.mkdir(parents=True, exist_ok=True)
    if links:
        (OUT / "plan.json").write_text(json.dumps(links, ensure_ascii=False, indent=1), encoding="utf-8")
    with open(OUT / "unlinked.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["音频行", "目标文字行", "标题", "日期", "音频", "原因"])
        for r, tgt, why in unl:
            w.writerow([r["id"], tgt or "", r["title_zh"], r["date"], r["audio_url"], why])
    cnt = defaultdict(int)
    for l in links:
        cnt[l["speaker"]] += 1
    wc = defaultdict(int)
    for r, tgt, why in unl:
        wc[why.split("：")[0].split(" ")[0]] += 1
    print(f"可关联 {len(links)} 条 {dict(cnt)}；已关联（无需动）{noop}；不关联 {len(unl)} 条 {dict(wc)}")
    if not a.apply:
        return
    ts = time.strftime("%Y%m%d%H%M%S")
    bk = CORPUS_ROOT / "work/backup/claude-window-2026-12"
    bk.mkdir(parents=True, exist_ok=True)
    shutil.copy2(CORPUS_DB, bk / f"corpus.sqlite.before-link-audio-{ts}")
    shutil.copy2(LIB_DB, bk / f"library.sqlite.before-link-audio-{ts}")
    cw = corpus_conn(rw=True)
    lc = lib_conn()
    n_lib = 0
    with cw:
        for l in links:
            au = l["audio"]
            cw.execute("update sermons set has_audio=1, audio_url=?, tingdao_short=?, tingdao_url=?, tingdao_lesson_id=?, tingdao_book=?, match_method='audio_link' where id=?",
                       (au["audio_url"], au["tingdao_short"], au["tingdao_url"], au["tingdao_lesson_id"], au["tingdao_book"], l["to"]))
            cw.execute("update sermon_audio_links set sermon_id=? where sermon_id=?", (l["to"], l["from"]))
    with lc:
        for l in links:
            au = l["audio"]
            n_lib += lc.execute("update sermons set has_audio=1, tingdao_url=?, tingdao_short=?, tingdao_lesson_id=? where id=?",
                                (au["tingdao_url"], au["tingdao_short"], au["tingdao_lesson_id"], l["to"])).rowcount
    # 让 D1 增量导出重传这些篇（导出的指纹只看文字和摘要，不含 has_audio）
    st = EXPORT_STATE = CORPUS_ROOT / "work/export/state.json"
    if st.exists():
        s = json.loads(st.read_text())
        for l in links:
            s["sermons"].pop(l["to"], None)
        st.write_text(json.dumps(s))
    print(f"已写入：语料库 {len(links)} 行，资源库 {n_lib} 行；备份 {bk}/*before-link-audio-{ts}；D1 状态已清这些篇，下次 publish_library 会重传")


if __name__ == "__main__":
    main()

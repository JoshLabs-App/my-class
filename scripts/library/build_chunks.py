#!/usr/bin/env python3
"""把语料库每篇讲道切成段落块，写进 library.sqlite（幂等：原文没变就不动）。

  python3 scripts/library/build_chunks.py [--limit N] [--speaker mac|piper|gaolu]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

SCHEMA = """
create table if not exists sermons (
  id text primary key, speaker text, speaker_zh text, date text, title_en text, title_zh text, series text,
  scripture_raw text, source_url text, tingdao_url text, tingdao_short text, tingdao_lesson_id text,
  has_audio int, lang text, char_count int, n_chunks int, text_hash text, built_at text
);
create table if not exists chunks (
  chunk_id text primary key, sermon_id text not null, idx int not null, text text not null, lang text,
  char_count int, refs text default '[]', gist_zh text, topics text default '[]', kw text default ''
);
create index if not exists idx_chunks_sermon on chunks(sermon_id, idx);
create table if not exists cards (
  sermon_id text primary key, title_zh text, thesis text, outline text, key_verses text, main_passage text,
  applications text, topics text, stances text, model text, enriched_at text, text_hash text, usage text
);
create table if not exists sermon_refs (
  sermon_id text not null, book text not null, sc int, sv int, ec int, ev int, source text not null
);
create index if not exists idx_sref_sermon on sermon_refs(sermon_id);
create index if not exists idx_sref_book on sermon_refs(book, sc, ec);
create table if not exists enrich_fail (
  sermon_id text primary key, error text, tries int default 1, at text
);
"""

TARGET = {"en": 2200, "zh": 850}


def split_units(text: str, lang: str) -> list[str]:
    text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    paras = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]
    if len(paras) <= 2 and len(text) > 4000:  # 没有空行分段（高路转录稿每行一句）：按行
        paras = [p.strip() for p in text.split("\n") if p.strip()]
    mx = int(TARGET[lang] * 1.6)
    out = []
    for p in paras:
        if len(p) <= mx:
            out.append(p)
            continue
        sents = re.split(r"(?<=[.!?。！？”’\"])\s+" if lang == "en" else r"(?<=[。！？])", p)
        cur = ""
        for s in sents:
            if len(cur) + len(s) > TARGET[lang] and cur:
                out.append(cur.strip())
                cur = s
            else:
                cur = (cur + " " + s) if cur else s
        if cur.strip():
            out.append(cur.strip())
    return out


def chunk_text(text: str, lang: str) -> list[str]:
    tgt = TARGET[lang]
    chunks, cur = [], ""
    for u in split_units(text, lang):
        if cur and len(cur) + len(u) > tgt * 1.25:
            chunks.append(cur.strip())
            cur = u
        else:
            cur = (cur + "\n\n" + u) if cur else u
        if len(cur) >= tgt:
            chunks.append(cur.strip())
            cur = ""
    if cur.strip():
        if chunks and len(cur) < tgt * 0.3:
            chunks[-1] += "\n\n" + cur.strip()
        else:
            chunks.append(cur.strip())
    return chunks


def chunk_refs(text: str) -> list[str]:
    out = []
    for b, sc, sv, ec, ev in parse_scripture_ranges(text):
        if sv == 1 and ev == 200:
            out.append(f"{b}.{sc}" if sc == ec else f"{b}.{sc}-{ec}")
        else:
            out.append(f"{b}.{sc}:{sv}" + ("" if (sc, sv) == (ec, ev) else (f"-{ev}" if sc == ec else f"-{ec}:{ev}")))
    return out[:12]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--speaker", default="")
    a = ap.parse_args()
    cc = corpus_conn()
    lc = lib_conn()
    lc.executescript(SCHEMA)
    q = "select * from sermons"
    if a.speaker:
        q += f" where speaker like '{a.speaker}%'"
    rows = cc.execute(q).fetchall()
    done = {r["id"]: r["text_hash"] for r in lc.execute("select id,text_hash from sermons")}
    # 经节坐标（语料库自带）
    refs = {}
    for r in cc.execute("select * from sermon_verses"):
        refs.setdefault(r["sermon_id"], []).append((r["book_code"], r["start_ch"], r["start_v"], r["end_ch"], r["end_v"]))
    n_new = n_skip = n_short = 0
    for row in rows:
        txt, lang = sermon_text(row)
        if len(txt) < 800:
            n_short += 1
            continue
        h = hashlib.sha1(txt.encode()).hexdigest()[:16]
        sid = row["id"]
        if done.get(sid) == h:
            n_skip += 1
            continue
        chunks = chunk_text(txt, lang)
        with lc:
            lc.execute("delete from chunks where sermon_id=?", (sid,))
            lc.execute("delete from sermon_refs where sermon_id=? and source='corpus'", (sid,))
            lc.execute(
                "insert or replace into sermons values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (sid, row["speaker"], row["speaker_zh"], row["date"], row["title_en"], row["title_zh"], row["series"],
                 row["scripture_raw"], row["source_url"], row["tingdao_url"], row["tingdao_short"], row["tingdao_lesson_id"],
                 row["has_audio"], lang, len(txt), len(chunks), h, now()),
            )
            for i, c in enumerate(chunks, 1):
                lc.execute("insert into chunks(chunk_id,sermon_id,idx,text,lang,char_count,refs) values (?,?,?,?,?,?,?)",
                           (f"{sid}#{i}", sid, i, c, lang, len(c), json.dumps(chunk_refs(c))))
            for b, sc, sv, ec, ev in refs.get(sid, []):
                lc.execute("insert into sermon_refs values (?,?,?,?,?,?,?)", (sid, b, sc, sv, ec, ev, "corpus"))
        n_new += 1
        if a.limit and n_new >= a.limit:
            break
    tot = lc.execute("select count(*),sum(n_chunks) from sermons").fetchone()
    print(f"[chunks] 新建/更新 {n_new}，未变 {n_skip}，原文太短跳过 {n_short}；库内共 {tot[0]} 篇 {tot[1]} 块")


if __name__ == "__main__":
    main()

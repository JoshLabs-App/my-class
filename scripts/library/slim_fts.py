#!/usr/bin/env python3
"""一次性：给线上 D1 的检索索引（chunks_fts）瘦身，不动原文和其它表。

做法：不依赖 library.sqlite（它可能已有新改动），只用本地镜像 work/export/library-d1.sqlite（与线上逐行一致）里的数据重算分词，
按 export_library.index_tokens 的新规则生成 chunks_fts_new（同样的 fts5 参数，bm25 排序不变），再生成上传分片和换表 SQL：
  python3 scripts/library/slim_fts.py --verify   # 旧规则重算一遍，和镜像里现有 chunks_fts 逐词对比，证明还原无误（不改任何东西）
  python3 scripts/library/slim_fts.py --build    # 在镜像里生成 chunks_fts_new，写 work/export/sql-slim/{new-*.sql,swap.sql}
上传顺序见 docs/library/d1-slimming.md。
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import CORPUS_ROOT  # noqa
import export_library as ex  # noqa

EXPORT = CORPUS_ROOT / "work/export"
MIRROR = EXPORT / "library-d1.sqlite"
SLIM_DIR = EXPORT / "sql-slim"
FTS_SQL = "create virtual table {name} using fts5(zh, en, content='', contentless_delete=1, tokenize='porter unicode61')"


def old_tokens(zh_src, en_src):
    zt, ze = ex.tok(zh_src)
    et, ee = ex.tok(en_src)
    return " ".join(zt + ze), " ".join(ee)


def rows(db):
    topic_zh = {r[0]: r[1] for r in db.execute("select id, zh from topics")}
    title = {r[0]: (r[1], r[2]) for r in db.execute("select id, title_zh, title_en from sermons")}
    for cid, sid, text, lang, gist, kw, topics in db.execute("select id, sermon_id, text, lang, gist, kw, topics from chunks order by id"):
        t = zlib.decompress(text, -15).decode("utf-8")
        tz, te = title.get(sid, ("", ""))
        tn = " ".join(topic_zh.get(x, "") for x in json.loads(topics or "[]"))
        zh_src = f"{gist or ''} {kw or ''} {tz or ''} {tn}"
        if lang == "zh":
            zh_src += " " + t
        yield cid, zh_src, (t if lang == "en" else "") + " " + (te or "")


def vocab(db, table):
    db.execute(f"create virtual table if not exists v_{table} using fts5vocab({table}, 'col')")
    return {(r[0], r[1]): (r[2], r[3]) for r in db.execute(f"select term, col, doc, cnt from v_{table}")}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--verify", action="store_true")
    ap.add_argument("--build", action="store_true")
    a = ap.parse_args()
    db = sqlite3.connect(str(MIRROR))
    if a.verify:
        mem = sqlite3.connect(":memory:")
        mem.execute(FTS_SQL.format(name="chunks_fts"))
        for cid, z, e in rows(db):
            zc, ec = old_tokens(z, e)
            mem.execute("insert into chunks_fts(rowid, zh, en) values (?,?,?)", (cid, zc, ec))
        va, vb = vocab(mem, "chunks_fts"), vocab(db, "chunks_fts")
        diff = [k for k in set(va) | set(vb) if va.get(k) != vb.get(k)]
        print(f"[slim] 旧规则重算 {len(va)} 个词条，镜像现有 {len(vb)} 个，不一致 {len(diff)} 个", diff[:10])
        sys.exit(1 if diff else 0)
    if a.build:
        SLIM_DIR.mkdir(exist_ok=True)
        for f in SLIM_DIR.glob("*.sql"):
            f.unlink()
        db.execute("drop table if exists chunks_fts_new")
        db.execute(FTS_SQL.format(name="chunks_fts_new"))
        shard, size, n = [FTS_SQL.format(name="chunks_fts_new") + ";"], 0, 0
        for cid, z, e in rows(db):
            zc, ec = ex.index_tokens(z, e)
            db.execute("insert into chunks_fts_new(rowid, zh, en) values (?,?,?)", (cid, zc, ec))
            st = f"insert into chunks_fts_new(rowid, zh, en) values ({cid},{ex.sql_val(zc)},{ex.sql_val(ec)});"
            shard.append(st)
            size += len(st.encode())
            if size >= ex.SHARD_BYTES:
                n += 1
                (SLIM_DIR / f"new-{n:04d}.sql").write_text("\n".join(shard) + "\n", encoding="utf-8")
                shard, size = [], 0
        if shard:
            n += 1
            (SLIM_DIR / f"new-{n:04d}.sql").write_text("\n".join(shard) + "\n", encoding="utf-8")
        db.commit()
        (SLIM_DIR / "swap.sql").write_text("drop table chunks_fts;\nalter table chunks_fts_new rename to chunks_fts;\n", encoding="utf-8")
        print(f"[slim] 分片 {n} 个 → {SLIM_DIR}；镜像里已有 chunks_fts_new（还没换名）")


if __name__ == "__main__":
    main()

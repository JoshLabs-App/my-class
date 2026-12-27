#!/usr/bin/env python3
"""把 library.sqlite 里已做完摘要的讲道，导成 D1 形状的本地库 + 可上传的 SQL 分片。

  python3 scripts/library/export_library.py                # 全量：写 work/export/library-d1.sqlite 和 work/export/sql/*.sql
  python3 scripts/library/export_library.py --incremental  # 只导和线上不同的（读 work/export/state.json），写 sql/inc-*.sql
"""
from __future__ import annotations

import argparse
import hashlib
import json
import zlib
import re
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

EXPORT = CORPUS_ROOT / "work/export"
SHARD_BYTES = 4_000_000

D1_SCHEMA = """
create table if not exists meta(k text primary key, v text);
create table if not exists sermons(
  id text primary key, speaker text, speaker_zh text, date text, title_zh text, title_en text, series text,
  scripture_raw text, source_url text, tingdao_url text, tingdao_short text, has_audio int, lang text,
  thesis text, outline text, key_verses text, main_passage text, applications text, n_chunks int, char_count int);
create table if not exists chunks(
  id integer primary key, sermon_id text not null, idx int not null, text blob not null, lang text,
  gist text, kw text, topics text, refs text);
create index if not exists idx_chunks_sermon on chunks(sermon_id, idx);
create virtual table if not exists chunks_fts using fts5(zh, en, content='', contentless_delete=1, tokenize='porter unicode61');
create table if not exists chunk_topics(chunk_id integer not null, topic text not null, primary key(topic, chunk_id)) without rowid;
create table if not exists sermon_topics(sermon_id text not null, topic text not null, level text, primary key(topic, sermon_id)) without rowid;
create table if not exists sermon_refs(sermon_id text not null, book text not null, sc int, ec int, src text);
create index if not exists idx_sref_book on sermon_refs(book, sc, ec);
create index if not exists idx_sref_sermon on sermon_refs(sermon_id);
create table if not exists chunk_refs(chunk_id integer not null, book text not null, ch int not null);
create index if not exists idx_cref on chunk_refs(book, ch);
create table if not exists topics(id text primary key, zh text, en text, grp text, contested int, note text, overview text, aliases text);
create table if not exists stances(topic text not null, speaker text not null, summary text, evidence text, primary key(topic, speaker));
create table if not exists chapter_index(chapter text not null, sermon_id text not null, kind text, rank int, primary key(chapter, sermon_id));
"""

# 索引瘦身（2026-12-22）：检索只用「中文二字词」和「≥3 字母的非虚词英文词」（见 workers/tingdao-library/src/tok.js queryTerms），
# 所以单字、1-2 字母词、查询侧本来就丢掉的虚词（STOP_EN，与 tok.js EN_STOP 保持一致）永远查不到，不必进索引。
# 不改 detail（detail=column/none 会让 bm25 全返回 0，排序报废）。试过再多丢一批 df>20% 的功能词（you/have/who…）：
# 索引再小 18MB，但前 8 条结果平均只重合 84%（who is God 这类问法整体换了一批），护栏优先所以没采用。
STOP_EN = set("a an the of to in on at for and or but is are was were be been being it its this that these those with as by from not no what how why does do did say says said about".split())
STOP_EN_INDEX = STOP_EN


CHAPTER_CAP = 30      # 每章最多留几篇（接口一次最多给 30）
MAIN_SPAN_MAX = 12    # 主经文跨度超过这么多章的是通览整卷的，不算「讲这一章」
KEY_SPAN_MAX = 3


def chapter_index_rows(db):
    """(章, 讲道 id, kind, rank)。kind: main=主经文覆盖本章，key=关键经文引到本章。
    排序：主经文在前 → 跨度窄在前 → 有音频在前 → 日期新在前。线上 chapter_index 曾因没人生成而一直是空表。"""
    best = {}
    q = ("select r.book, r.sc, r.ec, r.src, r.sermon_id, s.has_audio, coalesce(s.date,'') "
         "from sermon_refs r join sermons s on s.id=r.sermon_id where r.sc>=1 and r.ec>=r.sc")
    for book, sc, ec, src, sid, audio, date in db.execute(q):
        main = src in ("corpus", "model-main")
        span = ec - sc + 1
        if span > (MAIN_SPAN_MAX if main else KEY_SPAN_MAX):
            continue
        kind = 0 if main else 1
        for ch in range(sc, ec + 1):
            key = (f"{book}.{ch}", sid)
            k = (kind, span, 0 if audio else 1)
            if key not in best or k < best[key][0]:
                best[key] = (k, date)
    by_ch = {}
    for (chapter, sid), (k, date) in best.items():
        by_ch.setdefault(chapter, []).append((k, date, sid))
    out = []
    for chapter, items in by_ch.items():
        items.sort(key=lambda x: (x[0], x[2]))
        # 同级里日期新的在前：先按日期降序稳定排一次，再按级别升序
        items.sort(key=lambda x: x[1], reverse=True)
        items.sort(key=lambda x: x[0])
        for rank, (k, _d, sid) in enumerate(items[:CHAPTER_CAP], 1):
            out.append((chapter, sid, "main" if k[0] == 0 else "key", rank))
    return out


def tok(text: str):
    s = (text or "").lower()
    zh, en = [], []
    for m in re.finditer(r"[㐀-鿿]+|[a-z0-9]+(?:'[a-z]+)?", s):
        w = m.group(0)
        if "㐀" <= w[0] <= "鿿":
            if len(w) == 1:
                zh.append(w)
            else:
                zh.extend(w[i:i + 2] for i in range(len(w) - 1))
        elif len(w) >= 2:
            en.append(re.sub(r"'s$", "", w))
    return zh, en


def index_tokens(zh_src: str, en_src: str):
    """入索引的词：返回 (zh 列, en 列) 两个空格连接的字符串。"""
    zt, ze = tok(zh_src)
    et, ee = tok(en_src)
    keep_en = lambda w: len(w) >= 3 and w not in STOP_EN_INDEX
    zh_col = " ".join([w for w in zt if len(w) >= 2] + [w for w in ze if keep_en(w)])
    en_col = " ".join(w for w in ee if keep_en(w))
    return zh_col, en_col


def deflate(text: str) -> bytes:
    """原文压成 deflate-raw 存进 D1：英文讲道段 2.3KB 一行放不满 4KB 页，压缩后一页放 3 行，库从 560MB 降到 300MB 左右（免费库上限 500MB）"""
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    return c.compress(text.encode("utf-8")) + c.flush()


def sql_val(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return str(v)
    if isinstance(v, (bytes, bytearray)):
        return "X'" + bytes(v).hex() + "'"
    return "'" + str(v).replace("'", "''") + "'"


def chunk_ref_rows(refs_json: str):
    out = set()
    for r in json.loads(refs_json or "[]"):
        m = re.match(r"^([1-3A-Z]{3})\.(\d+)(?::\d+)?(?:-(\d+))?", r)
        if not m:
            continue
        b, c1 = m.group(1), int(m.group(2))
        c2 = c1
        if m.group(3) and ":" not in r.split(".", 1)[1]:  # 章范围 ROM.8-9
            c2 = int(m.group(3))
        for ch in range(c1, min(c2, c1 + 3) + 1):
            out.add((b, ch))
    return out


def sermon_hash(row_card, chunk_rows) -> str:
    h = hashlib.sha1()
    h.update((row_card["text_hash"] or "").encode())
    h.update((row_card["enriched_at"] or "").encode())
    return h.hexdigest()[:12]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--incremental", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    EXPORT.mkdir(parents=True, exist_ok=True)
    sqld = EXPORT / "sql"
    sqld.mkdir(exist_ok=True)
    lc = lib_conn()
    topics = json.loads((LIB_DATA / "topics.json").read_text(encoding="utf-8"))["topics"]
    topic_zh = {t["id"]: t["zh"] for t in topics}

    state_f = EXPORT / "state.json"
    state = json.loads(state_f.read_text()) if (a.incremental and state_f.exists()) else {"sermons": {}}

    sermons = lc.execute("""select s.*, c.title_zh as c_title, c.thesis, c.outline, c.key_verses, c.main_passage, c.applications,
                            c.topics as c_topics, c.text_hash as c_hash, c.enriched_at
                            from sermons s join cards c on c.sermon_id=s.id and c.text_hash=s.text_hash order by s.id""").fetchall()
    if a.limit:
        sermons = sermons[: a.limit]
    todo, removed = [], []
    live_ids = {s["id"] for s in sermons}
    for s in sermons:
        h = sermon_hash({"text_hash": s["c_hash"], "enriched_at": s["enriched_at"]}, None)
        if state["sermons"].get(s["id"]) != h:
            todo.append((s, h))
    for sid in list(state["sermons"]):
        if sid not in live_ids:
            removed.append(sid)
    print(f"[export] 摘要完成 {len(sermons)} 篇；需导出 {len(todo)} 篇，需下架 {len(removed)} 篇")

    local = EXPORT / "library-d1.sqlite"
    if not a.incremental and local.exists():
        local.unlink()
    db = sqlite3.connect(str(local))
    db.executescript(D1_SCHEMA)

    stmts = []  # (sql) 上传用，每条独立语句

    def emit(sql, params=()):
        db.execute(sql, params)
        stmts.append(sql_inline(sql, params))

    def sql_inline(sql, params):
        parts = sql.split("?")
        assert len(parts) == len(params) + 1, sql
        out = parts[0]
        for p, rest in zip(params, parts[1:]):
            out += sql_val(p) + rest
        return out + ";"

    # 主题、立场、综述页、章索引：每次全量重写（体量小）
    for t in ("topics", "stances", "chapter_index", "meta"):
        stmts.append(f"delete from {t};")
        db.execute(f"delete from {t}")
    ov = {}
    ovf = LIB_DATA / "topic-overviews.json"
    if ovf.exists():
        ov = json.loads(ovf.read_text(encoding="utf-8"))
    for t in topics:
        emit("insert into topics values (?,?,?,?,?,?,?,?)", (t["id"], t["zh"], t["en"], t["group"], int(t["contested"]), t["note"], ov.get(t["id"], ""), ",".join(t.get("aliases", []))))
    stf = LIB_DATA / "stances.json"
    if stf.exists():
        for r in json.loads(stf.read_text(encoding="utf-8")):
            emit("insert into stances values (?,?,?,?)", (r["topic"], r["speaker"], r["summary"], json.dumps(r["evidence"], ensure_ascii=False)))

    for sid in removed:
        ids = [r[0] for r in db.execute("select id from chunks where sermon_id=?", (sid,))]
        for i in ids:
            stmts.append(f"delete from chunks_fts where rowid={i};")
        for t in ("chunks", "sermon_topics", "sermon_refs"):
            stmts.append(f"delete from {t} where sermon_id={sql_val(sid)};")
        stmts.append(f"delete from chunk_topics where chunk_id in (select id from chunks where sermon_id={sql_val(sid)});")
        stmts.append(f"delete from chunk_refs where chunk_id in (select id from chunks where sermon_id={sql_val(sid)});")
        stmts.append(f"delete from sermons where id={sql_val(sid)};")
        state["sermons"].pop(sid, None)

    for s, h in todo:
        sid = s["id"]
        # 先清旧（线上 + 本地）
        if a.incremental:
            for stmt in (
                f"delete from chunks_fts where rowid in (select id from chunks where sermon_id={sql_val(sid)});",
                f"delete from chunk_topics where chunk_id in (select id from chunks where sermon_id={sql_val(sid)});",
                f"delete from chunk_refs where chunk_id in (select id from chunks where sermon_id={sql_val(sid)});",
                f"delete from chunks where sermon_id={sql_val(sid)};",
                f"delete from sermon_topics where sermon_id={sql_val(sid)};",
                f"delete from sermon_refs where sermon_id={sql_val(sid)};",
                f"delete from sermons where id={sql_val(sid)};",
            ):
                stmts.append(stmt)
                db.execute(stmt.rstrip(";"))
        title_zh = s["c_title"] or s["title_zh"] or s["title_en"]
        emit("insert into sermons values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (
            sid, s["speaker"], s["speaker_zh"], s["date"], title_zh, s["title_en"], s["series"], s["scripture_raw"],
            s["source_url"], s["tingdao_url"], s["tingdao_short"], s["has_audio"], s["lang"], s["thesis"], s["outline"],
            s["key_verses"], s["main_passage"], s["applications"], s["n_chunks"], s["char_count"]))
        for t in json.loads(s["c_topics"] or "[]"):
            emit("insert or ignore into sermon_topics values (?,?,?)", (sid, t["id"], t["level"]))
        for r in lc.execute("select book,sc,ec,source from sermon_refs where sermon_id=?", (sid,)).fetchall():
            if r["source"] == "model-key" and False:
                continue
            emit("insert into sermon_refs values (?,?,?,?,?)", (sid, r["book"], r["sc"], r["ec"], r["source"]))
        for c in lc.execute("select rowid as rid,* from chunks where sermon_id=? order by idx", (sid,)):
            cid = c["rid"]
            tn = " ".join(topic_zh.get(t, "") for t in json.loads(c["topics"] or "[]"))
            zh_src = f"{c['gist_zh'] or ''} {c['kw'] or ''} {title_zh} {tn}"
            if c["lang"] == "zh":
                zh_src += " " + c["text"]
            zh_col, en_col = index_tokens(zh_src, (c["text"] if c["lang"] == "en" else "") + " " + (s["title_en"] or ""))
            emit("insert into chunks values (?,?,?,?,?,?,?,?,?)", (cid, sid, c["idx"], deflate(c["text"]), c["lang"], c["gist_zh"], c["kw"], c["topics"], c["refs"]))
            emit("insert into chunks_fts(rowid, zh, en) values (?,?,?)", (cid, zh_col, en_col))
            for tid in json.loads(c["topics"] or "[]"):
                emit("insert or ignore into chunk_topics values (?,?)", (cid, tid))
            for b, ch in chunk_ref_rows(c["refs"]):
                emit("insert into chunk_refs values (?,?,?)", (cid, b, ch))
        state["sermons"][sid] = h
    # 章索引（接口 /api/library/chapter 读它）：每次全量重写，从本地库的 sermon_refs 算出
    for r in chapter_index_rows(db):
        emit("insert or replace into chapter_index values (?,?,?,?)", r)
    emit("insert or replace into meta values (?,?)", ("exported_at", now()))
    emit("insert or replace into meta values (?,?)", ("sermon_count", str(db.execute("select count(*) from sermons").fetchone()[0])))
    db.commit()

    # 写 SQL 分片
    prefix = "inc" if a.incremental else "full"
    for f in sqld.glob(f"{prefix}-*.sql"):
        f.unlink()
    shard, size, n = [], 0, 0
    def flush():
        nonlocal shard, size, n
        if shard:
            n += 1
            (sqld / f"{prefix}-{n:04d}.sql").write_text("\n".join(shard) + "\n", encoding="utf-8")
            shard, size = [], 0
    for st in stmts:
        shard.append(st)
        size += len(st.encode()) + 1
        if size >= SHARD_BYTES:
            flush()
    flush()
    (sqld / "schema.sql").write_text(D1_SCHEMA, encoding="utf-8")
    state_f.with_suffix(".pending.json").write_text(json.dumps(state))
    print(f"[export] 本地库 {local}（{local.stat().st_size/1e6:.0f} MB），上传分片 {n} 个 → {sqld}")
    print("[export] 上传成功后由 publish_library.py 把 state.pending.json 转正")


if __name__ == "__main__":
    main()

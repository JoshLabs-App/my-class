#!/usr/bin/env python3
"""把「听到」自己做的中文译稿课（希望圣经教会的讲道等，没有英文官网逐字稿）补进资源库 library.sqlite。

背景：资源库的讲道原本都来自语料库 corpus.sqlite（麦克阿瑟 / 派博 / 高路）。课目录里还有一批中文配音课（罗比、欧文、卡尔、布兰登等），
讲稿只存在配音室的 01youtube/**/<名>.bilingual.json（英文字幕 + 译成中文的稿子，配音就是照着它读的）。这里把它们切块写进 library.sqlite，
之后和别的讲道一样走 enrich.py（摘要卡 / 主题 / 关键词 / 立场）、publish_library.py、relations_build.py、lesson_map_build.py。
不改库结构、不动 corpus.sqlite；幂等（原文没变就跳过）；缺讲稿的课只列清单，不编。

  python3 scripts/library/ingest_extra.py            # 写入
  python3 scripts/library/ingest_extra.py --list     # 只列：哪些课有讲稿、哪些缺
讲道 id：other:<音频文件名>（如 other:flesh_p1）；speaker 固定 other，speaker_zh 是讲员中文名；语言 zh（中文译稿，页面注明「听到据英文讲道翻译」）。
"""
from __future__ import annotations

import argparse, hashlib, json, re, sqlite3, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa
from build_chunks import SCHEMA, chunk_text, chunk_refs  # noqa

DUB = Path.home() / "Desktop/APP/圣经项目/03听到/配音室"
YT = DUB / "01youtube"
SRC_DB = DUB / "db/tingdao-source.db"
CATALOG = REPO / "public/data/v2/catalog-zh.json"


def find_script(stem: str):
    c = [YT / "study_hope" / f"{stem}.bilingual.json", YT / "study_misc" / f"at_war_with_my_{stem}.bilingual.json"]
    c += sorted((YT / "study_misc").glob(f"{stem}_*.bilingual.json"))
    c = [x for x in c if x.exists()]
    c.sort(key=lambda x: ("v2" not in x.name, x.name))
    return c[0] if c else None


def script_text(f: Path) -> str:
    d = json.loads(f.read_text(encoding="utf-8"))
    segs = [s.get("zh", "").strip() for s in d if isinstance(s, dict)]
    segs = [s for s in segs if s]
    # 每 3-4 句并成一段，切块时按段落走
    paras, cur = [], ""
    for s in segs:
        cur = (cur + s) if cur else s
        if len(cur) >= 280:
            paras.append(cur)
            cur = ""
    if cur:
        paras.append(cur)
    return "\n\n".join(paras)


def targets():
    """课目录里 audio/hope/ 或 audio/gty/ 开头的中文配音课，资源库里还没有对应讲道的"""
    cat = json.loads(CATALOG.read_text(encoding="utf-8"))
    for b in cat["books"]:
        for s in b["series"]:
            for l in s["lessons"]:
                u = l.get("audioUrl") or ""
                m = re.match(r"audio/hope/([^/]+)\.m4a$", u)
                if m and l["edition"] == "中文配音":
                    yield m.group(1), l, b["name"], s["teacher"]


def fix_strange_fire_speakers(lc) -> int:
    """凡火特会各场（mac:TM13-N）入库时讲员一律记成「约翰·麦克阿瑟」，其实多数场次是别的讲员（史鲍尔、姆贝韦、彭宁顿、彼得斯……）。
    按课目录里的讲员名改正 speaker / speaker_zh（只改这两个字段，id、原文、摘要卡都不动）。麦克阿瑟本人讲的场次（TM13-1 / 6 / 18）不改。"""
    cat = json.loads(CATALOG.read_text(encoding="utf-8"))
    n = 0
    for b in cat["books"]:
        for s in b["series"]:
            for l in s["lessons"]:
                m = re.search(r"strange_fire_(\d+)\.m4a", l.get("audioUrl") or "")
                if not m or l["edition"] != "中文配音" or l["speakerName"].startswith(("麦克阿瑟", "约翰·麦克阿瑟")):
                    continue
                sid = f"mac:TM13-{int(m.group(1))}"
                with lc:
                    n += lc.execute("update sermons set speaker='other', speaker_zh=? where id=? and (speaker!='other' or speaker_zh!=?)",
                                    (l["speakerName"], sid, l["speakerName"])).rowcount
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", action="store_true")
    a = ap.parse_args()
    src = sqlite3.connect(f"file:{SRC_DB}?mode=ro", uri=True)
    src.row_factory = sqlite3.Row
    lc = lib_conn()
    lc.executescript(SCHEMA)
    if not a.list:
        print(f"[ingest_extra] 凡火特会讲员更正 {fix_strange_fire_speakers(lc)} 篇")
    done = {r["id"]: r["text_hash"] for r in lc.execute("select id,text_hash from sermons")}
    n_new = n_skip = 0
    missing = []
    for stem, l, book, teacher in targets():
        sid = f"other:{stem}"
        r = src.execute("select * from lessons where short_path=?", (l["short"],)).fetchone()
        f = find_script(stem)
        if not f or not r:
            missing.append((l["short"], l["title"], "没有找到讲稿文件" if not f else "课库里没有这一课"))
            continue
        txt = script_text(f)
        if len(txt) < 800:
            missing.append((l["short"], l["title"], f"讲稿太短（{len(txt)} 字）"))
            continue
        sj = json.loads(r["source_json"] or "{}")
        orig = sj.get("orig", {})
        h = hashlib.sha1(txt.encode()).hexdigest()[:16]
        if a.list:
            print(l["short"], sid, f.name, len(txt), "已入库" if done.get(sid) == h else "待入库")
            continue
        if done.get(sid) == h:
            n_skip += 1
            continue
        title = re.sub(r"\s*·\s*[^·]*$", "", l["title"]).strip() or l["title"]  # 去掉末尾「· 8:13」「· 第3场」
        suffix = l["title"].rsplit("·", 1)[-1].strip() if "·" in l["title"] else ""
        scripture = f"{book} {suffix}" if re.fullmatch(r"\d+(:\d+)?([-–]\d+(:\d+)?)?", suffix) else ""
        chunks = chunk_text(txt, "zh")
        speaker_en = orig.get("s", "")
        with lc:
            lc.execute("delete from chunks where sermon_id=?", (sid,))
            lc.execute("delete from sermon_refs where sermon_id=? and source='corpus'", (sid,))
            lc.execute("insert or replace into sermons values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (
                sid, "other", l["speakerName"], r["raw_date"] or orig.get("d", ""), (orig.get("t") or "") + (f"（{speaker_en}）" if speaker_en else ""),
                title, teacher, scripture, orig.get("u") or r["video_url"] or "", f"https://td.askbible.me/{l['short']}", l["short"], l["id"],
                1, "zh", len(txt), len(chunks), h, now()))
            for i, c in enumerate(chunks, 1):
                lc.execute("insert into chunks(chunk_id,sermon_id,idx,text,lang,char_count,refs) values (?,?,?,?,?,?,?)",
                           (f"{sid}#{i}", sid, i, c, "zh", len(c), json.dumps(chunk_refs(c))))
            for b_, sc, sv, ec, ev in parse_scripture_ranges(scripture):
                lc.execute("insert into sermon_refs values (?,?,?,?,?,?,?)", (sid, b_, sc, sv, ec, ev, "corpus"))
        n_new += 1
    if not a.list:
        print(f"[ingest_extra] 新建/更新 {n_new}，未变 {n_skip}，缺讲稿 {len(missing)}")
    for m in missing:
        print("  缺：", *m)


if __name__ == "__main__":
    main()

"""派博全文译本（D-150）：content/piper-dg-full/DGT-<编号>.md（`# 中文标题` + 逐段译文）
+ 已有笔记 content/piper-dg/DG-<编号>.md 里的讲员 / 日期 / 系列 / 经文 / 原文网址 → 朗读与上架用的数据。
notes-tts.py（朗读）、build-notes.py（上传）共用。"""
import re
from pathlib import Path

FULL = Path("content/piper-dg-full")
NOTE = Path("content/piper-dg")


def load(nid):
    raw = (FULL / f"{nid}.md").read_text().strip().split("\n")
    note = (NOTE / f"DG-{nid[4:]}.md").read_text()
    lines = note.splitlines()
    meta = [x.strip() for x in re.split(r"[｜|]", re.sub(r"^讲员：", "", lines[2]))]
    en = re.search(r"〈(.+?)〉", note)
    return {
        "title": re.sub(r"^#\s*", "", raw[0]).strip(),
        "paras": [p.strip().replace("\n", "") for p in "\n".join(raw[1:]).split("\n\n") if p.strip()],
        "who": meta[0], "date": meta[1],
        "series": re.search(r"系列《(.+?)》", lines[2])[1],
        "scripture": lines[3].removeprefix("主要经文：").strip() if lines[3].startswith("主要经文") else "",
        "url": re.search(r"https://www\.desiringgod\.org/messages/[\w-]+(?=\s)", note)[0],
        "en_title": en[1] if en else "",
    }


def published(nid):
    """上架的 Markdown：开头三行和笔记同格式（build-notes.parse 直接认）；系列名加「（译本）」，不和同系列的笔记并成一张专辑。"""
    d = load(nid)
    head = [f"# 讲道译本｜{d['title']}", "", f"讲员：{d['who']}　｜　{d['date']}　｜　系列《{d['series']}（译本）》（{nid}）"]
    if d["scripture"]:
        head.append(f"主要经文：{d['scripture']}")
    credit = ["---", "", "**出处**",
              "本文是约翰·派博（John Piper）讲道的中文译本，已获 Desiring God 授权在「听到」免费提供；译文以英文原讲道为准。配音是合成声音，不是派博本人的声音。",
              f"原文：约翰·派博（John Piper）〈{d['en_title']}〉，{d['date']}" if d["en_title"] else f"原文：约翰·派博（John Piper），{d['date']}",
              d["url"],
              "By John Piper. © Desiring God Foundation. Source: desiringGod.org",
              "全文请到 desiringGod.org 阅读。"]
    return "\n".join(head) + "\n\n" + "\n\n".join(d["paras"]) + "\n\n" + "\n".join(credit) + "\n"

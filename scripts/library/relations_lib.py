"""讲道关系图的公共读取与打分（只读 library.sqlite，不调模型，不动库）。
被 relations_build.py（生成静态数据）和 gaps_report.py（缺口与重复报告）共用。
思路取自 Obsidian 关系图脚本 build_obsidian_graph.py：讲员 / 系列 / 主题 / 关键词 / 书卷 / 经文。
"""
from __future__ import annotations

import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path

from common import *  # noqa

END = 200
SPK_KEY = {"macarthur": "mac", "piper": "piper", "gaolu": "gaolu"}
SPK_ZH = {"mac": "麦克阿瑟", "piper": "派博", "gaolu": "高路"}
TOPICS_JSON = LIB_DATA / "topics.json"
W_TOPIC, W_KW, W_VERSE = 0.45, 0.35, 0.20


def load_topics() -> dict:
    return {t["id"]: t for t in json.loads(TOPICS_JSON.read_text(encoding="utf-8"))["topics"]}


def title_stem(t: str) -> str:
    """去掉标题里的「第几讲 / (一) / Part 2 / 上中下」，同一个系列的分篇会归到同一个词干。"""
    s = re.sub(r"\s+", "", (t or "").lower())
    s = re.sub(r"[（(][^）)]{0,6}[）)]$", "", s)
    s = re.sub(r"(part|pt|session|第?[一二三四五六七八九十0-9]+[讲课篇章部分])[-_]?[0-9一二三四五六七八九十]*$", "", s)
    s = re.sub(r"[-_:：·\s]*[0-9一二三四五六七八九十上中下]+$", "", s)
    return s


def series_key(sid: str, speaker: str, series: str, title: str) -> str:
    """同讲员的「同一系列」键：麦克阿瑟 id 前缀（82-26 → 82）、系列字段、标题词干。"""
    if speaker == "mac":
        m = re.match(r"mac:([0-9A-Za-z]+)-\d+$", sid)
        if m:
            return f"mac|{m.group(1)}"
    if series and not re.fullmatch(r"\d{4}", series):
        return f"{speaker}|{series}"
    st = re.sub(r"-(session|part|pt)-?\d+$", "", sid.split(":", 1)[1])
    return f"{speaker}|~{st}" if st != sid.split(":", 1)[1] else f"{speaker}|~{title_stem(title)}"


def verse_set(book: str, sc: int, sv: int, ec: int, ev: int) -> set:
    """主经文 → (卷, 章, 节) 集合；「到本章末」按 60 节算（够用，只用来比较重合度）。"""
    out = set()
    for ch in range(sc, ec + 1):
        a = sv if ch == sc else 1
        b = ev if ch == ec else END
        for v in range(a, min(b, 60) + 1):
            out.add((book, ch, v))
    return out


def ref_label(book, sc, sv, ec, ev):
    z = BOOK_CODE_TO_ZH.get(book, book)
    if sc == ec:
        if sv <= 1 and ev >= END:
            return f"{z} {sc} 章"
        return f"{z} {sc}:{sv}" + (f"-{ev}" if ev not in (sv, END) else "")
    return f"{z} {sc}:{sv}-{ec}:{'' if ev >= END else ev}".rstrip(":")


def load_all():
    """返回 dict：S（讲道表）、topics、vec（特征向量）、main_refs、key_chapters 等。"""
    topics = load_topics()
    lc = lib_conn()
    S = {}
    for r in lc.execute(
        """select s.id, s.speaker, s.speaker_zh, s.date, s.series, s.title_en, s.title_zh as stitle, s.has_audio, s.tingdao_short, s.source_url,
                  c.title_zh, c.thesis, c.topics, c.key_verses, c.main_passage
           from sermons s join cards c on c.sermon_id=s.id and c.text_hash=s.text_hash
           where c.thesis is not null and c.thesis!=''"""
    ):
        if r["speaker"] == "other":  # 其他讲员（凡火特会各讲员、希望圣经教会讲员等）：讲员键直接用中文名，名字就是显示名
            sp = r["speaker_zh"]
        elif r["speaker"] in SPK_KEY:
            sp = SPK_KEY[r["speaker"]]
        else:
            continue
        title = r["title_zh"] or r["stitle"] or r["title_en"] or r["id"]
        try:
            tl = json.loads(r["topics"] or "[]")
        except Exception:
            tl = []
        core = [t["id"] for t in tl if t.get("level") == "core" and t["id"] in topics]
        major = [t["id"] for t in tl if t.get("level") != "core" and t["id"] in topics]
        S[r["id"]] = {
            "id": r["id"], "sp": sp, "date": (r["date"] or "")[:7], "title": title, "thesis": r["thesis"],
            "core": core, "major": major, "audio": r["tingdao_short"] if (r["has_audio"] and r["tingdao_short"]) else "",
            "has_audio": bool(r["has_audio"]), "series": series_key(r["id"], sp, r["series"] or "", title),
            "stem": title_stem(title),
            "contested": any(topics[t]["contested"] for t in core),
            "url": r["source_url"] or "",
        }
    # 「系列」键如果一个键下超过 60 篇，说明它是个大杂烩编号（麦克阿瑟的 80 / 90 / 81 是「精选经文」之类的合集），不是真系列，改用标题词干
    size = Counter(s["series"] for s in S.values())
    for s in S.values():
        if size[s["series"]] > 60:
            s["series"] = f"{s['sp']}|~{s['stem']}"
    # 经文
    main_rng = defaultdict(list)  # sid -> [(book,sc,sv,ec,ev)]
    key_ch = defaultdict(set)     # sid -> {(book,ch)}
    for sid, book, sc, sv, ec, ev, src in lc.execute("select sermon_id,book,sc,coalesce(sv,1),ec,coalesce(ev,200),source from sermon_refs where sc>=1 and ec>=sc"):
        if sid not in S:
            continue
        span = ec - sc + 1
        if src in ("corpus", "model-main"):
            if span <= 3:
                main_rng[sid].append((book, sc, sv, ec, ev))
        elif span <= 2:
            for ch in range(sc, ec + 1):
                key_ch[sid].add((book, ch))
    # 关键词（逐段摘要里反复出现的词）
    kwd = defaultdict(Counter)
    for sid, kw in lc.execute("select sermon_id,kw from chunks where kw!=''"):
        if sid in S:
            for w in set(kw.split()):
                kwd[sid][w] += 1
    gfreq = Counter()
    for c in kwd.values():
        gfreq.update(c.keys())
    bookzh = set(BOOK_CODE_TO_ZH.values())
    bad = bookzh | {b[:-1] for b in bookzh if b.endswith("书")} | {t["zh"] for t in topics.values()} | {"约翰", "耶稣", "神", "上帝", "基督", "圣经", "讲员", "圣灵", "主"}
    N = len(S)

    def ok_kw(w):
        return 4 <= gfreq[w] <= N * 0.04 and 2 <= len(w) <= 8 and not re.search(r"[0-9A-Za-z:：·，,.、]", w) and w not in bad

    return {"S": S, "topics": topics, "main": main_rng, "keych": key_ch, "kwd": kwd, "gfreq": gfreq, "ok_kw": ok_kw, "N": N}


def build_vectors(D):
    """每篇讲道 3 组特征：t: 主题（core=1，major=0.35）、k: 关键词（取 tf×idf 前 12）、v: 经文章（主经文 1，关键经文 0.5），各自 idf 加权后 L2 归一。"""
    S, N = D["S"], D["N"]
    raw = {"t": {}, "k": {}, "v": {}}
    df = {"t": Counter(), "k": Counter(), "v": Counter()}
    for sid, s in S.items():
        t = {f"t:{x}": 1.0 for x in s["core"]}
        for x in s["major"]:
            t.setdefault(f"t:{x}", 0.35)
        k = {}
        for w, n in D["kwd"][sid].items():
            if D["ok_kw"](w):
                k[f"k:{w}"] = n
        k = dict(sorted(k.items(), key=lambda kv: -kv[1])[:12])
        v = {}
        for (b, sc, sv, ec, ev) in D["main"].get(sid, []):
            for ch in range(sc, ec + 1):
                v[f"v:{b}.{ch}"] = 1.0
        for (b, ch) in D["keych"].get(sid, ()):
            v.setdefault(f"v:{b}.{ch}", 0.5)
        raw["t"][sid], raw["k"][sid], raw["v"][sid] = t, k, v
        for fam, d in (("t", t), ("k", k), ("v", v)):
            df[fam].update(d.keys())
    vec = {}
    for sid in S:
        merged = {}
        for fam, wf in (("t", W_TOPIC), ("k", W_KW), ("v", W_VERSE)):
            d = raw[fam][sid]
            if not d:
                continue
            w = {f: x * math.log((N + 1) / (df[fam][f] + 1)) for f, x in d.items()}
            norm = math.sqrt(sum(x * x for x in w.values())) or 1
            for f, x in w.items():
                merged[f] = (x / norm, wf)
        vec[sid] = merged
    post = defaultdict(list)
    for sid, m in vec.items():
        for f, (x, wf) in m.items():
            post[f].append((sid, x))
    return vec, post, df

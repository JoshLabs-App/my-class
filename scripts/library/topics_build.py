#!/usr/bin/env python3
"""用 Claude 生成：① 争议议题各讲员立场 stances.json；② 每个主题的综述页 topic-overviews.json 与 public/library/topics/*.md。

  python3 scripts/library/topics_build.py --stances             # 先做立场（读每篇摘要卡里讲员明确表态的记录）
  python3 scripts/library/topics_build.py --overviews           # 再做综述页（只做有 >= 3 篇核心讲道的主题）
  python3 scripts/library/topics_build.py --overviews --only justification,husband
综述和立场都只依据资源库里的摘要卡与讲员表态；系统提示词带宪章与引用规则（scripts/library/data/system-prompt.md）。
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

TOPICS = json.loads((LIB_DATA / "topics.json").read_text(encoding="utf-8"))["topics"]
SYSTEM = (LIB_DATA / "system-prompt.md").read_text(encoding="utf-8")
SPK = {"macarthur": "约翰·麦克阿瑟", "piper": "约翰·派博", "gaolu": "高路"}
ST_SCHEMA = {"type": "object", "properties": {"summary": {"type": "string"}, "consistent": {"type": "boolean"}, "support": {"type": "array", "items": {"type": "integer"}}},
             "required": ["summary", "consistent", "support"]}
OV_SCHEMA = {"type": "object", "properties": {"markdown": {"type": "string"}}, "required": ["markdown"]}


def cards_for(lc, topic_id, per_speaker=6, level_core_only=False):
    rows = lc.execute("""select s.id,s.speaker,s.speaker_zh,s.date,s.title_zh,s.title_en,s.source_url,s.tingdao_url,c.title_zh as ct,c.thesis,c.key_verses,c.outline,c.topics
                         from cards c join sermons s on s.id=c.sermon_id and s.text_hash=c.text_hash""").fetchall()
    out = defaultdict(list)
    for r in rows:
        for t in json.loads(r["topics"] or "[]"):
            if t["id"] == topic_id and (t["level"] == "core" or not level_core_only):
                out[r["speaker"]].append((0 if t["level"] == "core" else 1, r))
    picked = []
    for sp, lst in out.items():
        lst.sort(key=lambda x: (x[0], -(len(x[1]["thesis"] or ""))))
        picked += [x[1] for x in lst[:per_speaker]]
    return picked, {sp: len(v) for sp, v in out.items()}


def build_stances(a):
    lc = lib_conn()
    contested = [t for t in TOPICS if t["contested"]]
    rows = lc.execute("select s.id,s.speaker,s.speaker_zh,s.date,s.title_zh,s.title_en,s.source_url,s.tingdao_url,c.stances,c.title_zh as ct from cards c join sermons s on s.id=c.sermon_id and s.text_hash=c.text_hash").fetchall()
    rec = defaultdict(list)  # (topic, speaker) -> [(row, position, block)]
    for r in rows:
        for st in json.loads(r["stances"] or "[]"):
            rec[(st["topic"], r["speaker"])].append((r, st["position"], st["block"]))
    jobs = [(tid, sp, v) for (tid, sp), v in rec.items() if not a.only or tid in a.only.split(",")]

    def one(job):
        tid, sp, items = job
        items = items[:14]
        lines = "\n".join(f"[{i+1}] 《{(r['ct'] or r['title_zh'] or r['title_en'])}》{r['date'] or ''}：{pos}" for i, (r, pos, _) in enumerate(items))
        tname = next(t["zh"] for t in TOPICS if t["id"] == tid)
        prompt = f"""{SYSTEM}

---
任务：下面是{SPK[sp]}在多篇讲道里就「{tname}」明确表过态的记录（编号 [n]）。请只依据这些记录，概括他在这个议题上的立场，写成 1-2 句中文（≤120 字），用「{SPK[sp].split('·')[-1]}主张……」的口吻，不加记录里没有的内容；summary 里不要写出处（出处由系统另附）。
consistent=这些记录彼此一致；若有不一致，在 summary 里指出差异。support 填支撑 summary 的记录编号。
记录：
{lines}"""
        out, _ = claude_json(prompt, ST_SCHEMA, model="sonnet", effort="low", timeout=300)
        ev = []
        for n in out["support"][:5] or [1]:
            if 1 <= n <= len(items):
                r, pos, blk = items[n - 1]
                ev.append({"sermon_id": r["id"], "title": r["ct"] or r["title_zh"] or r["title_en"], "date": r["date"] or "", "block": blk,
                           "url": r["source_url"] or r["tingdao_url"] or "", "quote_zh": pos})
        return {"topic": tid, "speaker": SPK[sp], "summary": out["summary"] + ("" if out["consistent"] else "（不同讲道里表述略有差异）"), "evidence": ev, "n_records": len(items)}

    with ThreadPoolExecutor(a.workers) as ex:
        res = list(ex.map(one, jobs))
    res.sort(key=lambda x: (x["topic"], x["speaker"]))
    (LIB_DATA / "stances.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"[stances] {len(res)} 条立场，覆盖 {len({r['topic'] for r in res})}/{len(contested)} 个争议主题")


def build_overviews(a):
    lc = lib_conn()
    stf = LIB_DATA / "stances.json"
    stances = json.loads(stf.read_text(encoding="utf-8")) if stf.exists() else []
    of = LIB_DATA / "topic-overviews.json"
    done = json.loads(of.read_text(encoding="utf-8")) if of.exists() else {}
    todo = []
    for t in TOPICS:
        if a.only and t["id"] not in a.only.split(","):
            continue
        cards, counts = cards_for(lc, t["id"], per_speaker=6)
        n_core = sum(1 for c in cards if True)
        if len(cards) < 3:
            print(f"[overview] 跳过 {t['zh']}：核心/重点讲道只有 {len(cards)} 篇")
            continue
        if t["id"] in done and not a.force:
            continue
        todo.append((t, cards, counts))

    def one(job):
        t, cards, counts = job
        src = []
        for i, c in enumerate(cards, 1):
            kv = "、".join(json.loads(c["key_verses"] or "[]")[:4])
            src.append(f"[S{i}] {c['speaker_zh']}《{c['ct'] or c['title_zh'] or c['title_en']}》{c['date'] or ''}｜论点：{c['thesis']}｜关键经文：{kv}")
        st = [s for s in stances if s["topic"] == t["id"]]
        st_txt = "\n".join(f"- {s['speaker']}：{s['summary']}" for s in st) or "（资料库里没有讲员对此明确表态的记录）"
        prompt = f"""{SYSTEM}

---
任务：为「听到神学资源库」写主题综述页《{t['zh']}》（{t['group']}）。只依据下面的资料，不加资料里没有的内容；每个论点后用 [S编号] 标出处（编号对应下面资料），一个论点可标多个。
结构（Markdown，简体中文，600-1000 字，不用 Emoji）：
## 这个主题讲什么
（2-3 句，说明主题范围：{t['note'] or t['zh']}）
## 三位讲员怎么讲
按讲员分小节（只写资料里有的讲员），每位 2-4 个要点，每点带 [S#]。
## 代表经文
列 3-6 条，来自资料的关键经文。
{"## 各讲员立场对照\n这是争议议题：用列表分别写各讲员立场（见下面「立场记录」），说明共同点与分歧，不替读者裁决，区分福音核心与次要问题。" if t['contested'] else ""}
## 延伸阅读
（不用写，系统会附上）

资料（来自资源库摘要卡）：
{chr(10).join(src)}

立场记录：
{st_txt}
"""
        out, _ = claude_json(prompt, OV_SCHEMA, model="sonnet", effort="low", timeout=600)
        md = out["markdown"].strip()
        import re
        def link(m):
            nums = [int(x) for x in re.findall(r"\d+", m.group(0))]
            return "".join(f"[{n}]" for n in nums if 1 <= n <= len(cards))
        md = re.sub(r"\[S\d+(?:[,，、\s]*S?\d+)*\]", link, md)
        refs = ["", "## 延伸阅读（编号对应上文）", ""]
        for i, c in enumerate(cards, 1):
            url = c["source_url"] or c["tingdao_url"] or ""
            refs.append(f"{i}. {c['speaker_zh']}《{c['ct'] or c['title_zh'] or c['title_en']}》{c['date'] or ''} — {c['thesis'][:60]}… 原文：{url}")
        return t["id"], md + "\n" + "\n".join(refs) + "\n"

    with ThreadPoolExecutor(a.workers) as ex:
        for tid, md in ex.map(one, todo):
            done[tid] = md
            print(f"[overview] {tid} 完成 ({len(md)} 字)", flush=True)
    of.write_text(json.dumps(done, ensure_ascii=False, indent=1), encoding="utf-8")
    pub = REPO / "public/library/topics"
    pub.mkdir(parents=True, exist_ok=True)
    for t in TOPICS:
        if t["id"] in done:
            head = f"# {t['zh']}\n\n> 听到神学资源库 · {t['group']}{' · 争议议题' if t['contested'] else ''} · 摘要依据讲道原文整理（生成的摘要供参考），每条都附原文出处，请以原文与圣经为准。\n\n"
            (pub / f"{t['id']}.md").write_text(head + done[t["id"]], encoding="utf-8")
    idx = [{"id": t["id"], "zh": t["zh"], "group": t["group"], "contested": t["contested"], "note": t["note"]} for t in TOPICS if t["id"] in done]
    (pub / "index.json").write_text(json.dumps({"built_at": now(), "topics": idx}, ensure_ascii=False), encoding="utf-8")
    print(f"[overview] 共 {len(done)} 个主题有综述页")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stances", action="store_true")
    ap.add_argument("--overviews", action="store_true")
    ap.add_argument("--only", default="")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()
    if a.stances:
        build_stances(a)
    if a.overviews:
        build_overviews(a)


if __name__ == "__main__":
    main()

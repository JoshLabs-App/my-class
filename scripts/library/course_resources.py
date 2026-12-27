#!/usr/bin/env python3
"""男人 / 女人专题课：从资源库的主题分类 + 经文坐标取材，给每课补「资源库延伸阅读」（摘要 + 原文链接）。
原来的释经定锚卡（讲道语料库/anchors/*.md）和课里已有的音频不动，这里只补新的、没在课里出现过的讲道。

  python3 scripts/library/course_resources.py            # 写各课程目录下 library-extra.js
  python3 scripts/library/course_resources.py --report   # 只打印每课选了什么
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

MEN_TOPICS = {"manhood": 2.5, "husband": 2.5, "parenting": 2, "family": 1.5, "marriage": 1.5, "holiness-purity": 1.5, "humility-pride": 1, "work-calling": 1, "singleness": 1, "sanctification": 0.5, "complementarianism": 1.5, "bible-characters": 1}
WOMEN_TOPICS = {"womanhood": 2.5, "wife": 2.5, "marriage": 1.5, "parenting": 2, "family": 1.5, "singleness": 1.5, "women-ministry": 2, "complementarianism": 1.5, "bible-characters": 1, "suffering": 0.5, "divorce-remarriage": 1}
SPK_SHORT = {"约翰·麦克阿瑟": "麦克阿瑟", "约翰·派博": "派博", "高路": "高路"}


def norm_ref(s: str):
    s = s.replace("–", "-").replace("—", "-").replace("、", ";")
    return parse_scripture_ranges(s)


STOP = set("的了是在有和与及或对会能要我你他她它们这那不就也都而还把被让给为以之其可如何什么怎么一个")


def grams(text: str):
    t = re.sub(r"[^㐀-鿿]", " ", text or "")
    out = set()
    for run in t.split():
        run = "".join(ch for ch in run if ch not in STOP) if len(run) > 3 else run
        out |= {run[i:i + 2] for i in range(len(run) - 1)}
    return out


def short_of(url: str) -> str:
    m = re.search(r"/(\d+/\d+)$", url or "")
    return m.group(1) if m else ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--report", action="store_true")
    ap.add_argument("--per-lesson", type=int, default=3)
    a = ap.parse_args()
    raw = subprocess.run(["node", str(REPO / "scripts/library/course-lessons.mjs")], capture_output=True, text=True, cwd=REPO, check=True).stdout
    courses = json.loads(raw)
    lc = lib_conn()
    sermons = {r["id"]: r for r in lc.execute("""select s.*, c.title_zh as ct, c.thesis, c.topics as ctopics, c.key_verses from sermons s join cards c on c.sermon_id=s.id and c.text_hash=s.text_hash""")}
    refs = defaultdict(list)
    for r in lc.execute("select sermon_id,book,sc,ec,source from sermon_refs"):
        refs[r["sermon_id"]].append((r["book"], r["sc"], r["ec"], r["source"]))
    by_topic = defaultdict(dict)  # topic -> sid -> weight
    for sid, s in sermons.items():
        for t in json.loads(s["ctopics"] or "[]"):
            by_topic[t["id"]][sid] = 2.0 if t["level"] == "core" else 1.0
    out_all = {}
    for name, c in courses.items():
        tw = MEN_TOPICS if c["gender"] == "men" else WOMEN_TOPICS
        used_global = defaultdict(int)
        res = {}
        for les in c["lessons"]:
            have = {short_of(u) for u in les["audios"]} - {""}
            main_ch, rel_ch = set(), set()
            for sr in les["scriptures"]:
                for b, s1, v1, e1, v2 in norm_ref(sr):
                    for ch in range(s1, min(e1, s1 + 3) + 1):
                        main_ch.add((b, ch))
            for sr in les["related"]:
                for b, s1, v1, e1, v2 in norm_ref(sr):
                    rel_ch.add((b, s1))
            score = defaultdict(float)
            lg = grams(les["title"])
            scrip = set()
            for sid, s in sermons.items():
                if s["tingdao_short"] and s["tingdao_short"] in have:
                    continue
                ov = 0.0
                for b, sc, ec, src in refs.get(sid, []):
                    span = ec - sc + 1
                    chs = {(b, ch) for ch in range(sc, min(ec, sc + 3) + 1)}
                    w = 3.0 if src in ("corpus", "model-main") and span <= 3 else (1.2 if src == "model-key" else 0.8)
                    if chs & main_ch:
                        ov = max(ov, w)
                    elif chs & rel_ch:
                        ov = max(ov, w * 0.3)
                if ov:
                    score[sid] += ov
                    scrip.add(sid)
            for t, w in tw.items():
                for sid, lw in by_topic.get(t, {}).items():
                    s = sermons[sid]
                    if s["tingdao_short"] and s["tingdao_short"] in have:
                        continue
                    score[sid] += w * lw * (0.5 if sid not in score else 1.0) * 0.6
            # 课题和讲道标题/论点的字面重合：同一主题里挑和这一课最贴的，不让同几篇通用婚姻讲道反复出现
            for sid in list(score):
                s = sermons[sid]
                shared = len(lg & grams((s["ct"] or "") + " " + (s["thesis"] or "")))
                score[sid] += min(4.0, 0.45 * shared)
                if shared == 0 and sid not in scrip:
                    del score[sid]  # 既没有经文重合、课题字面也不沾边的，宁可不放
            ranked = sorted(score.items(), key=lambda kv: (-kv[1] + 1.6 * used_global[kv[0]], kv[0]))
            picked, per = [], defaultdict(int)
            for sid, sc in ranked:
                if sc < 3.0:
                    break
                sp = sermons[sid]["speaker"]
                if per[sp] >= 2:
                    continue
                picked.append(sid)
                per[sp] += 1
                if len(picked) >= a.per_lesson:
                    break
            for sid in picked:
                used_global[sid] += 1
            res[str(les["n"])] = [{
                "id": sid, "speaker": SPK_SHORT.get(sermons[sid]["speaker_zh"], sermons[sid]["speaker_zh"]),
                "title": sermons[sid]["ct"] or sermons[sid]["title_zh"] or sermons[sid]["title_en"], "date": sermons[sid]["date"] or "",
                "thesis": (sermons[sid]["thesis"] or "")[:120], "url": sermons[sid]["source_url"] or sermons[sid]["tingdao_url"] or "",
                "hasAudio": bool(sermons[sid]["has_audio"]), "tingdao": sermons[sid]["tingdao_url"] or "",
                "ref": "、".join(json.loads(sermons[sid]["key_verses"] or "[]")[:2]),
                "topics": [t["id"] for t in json.loads(sermons[sid]["ctopics"] or "[]")][:3],
            } for sid in picked]
            if a.report:
                print(f"{name} 第{les['n']}课 {les['title'][:24]} → " + " | ".join(f"{r['speaker']}《{r['title'][:14]}》" for r in res[str(les['n'])]))
        out_all[name] = res
        if not a.report:
            js = ("// 由 scripts/library/course_resources.py 生成，不要手改。每课补充的讲道摘要（来自听到神学资源库），原释经定锚卡和已有音频不动。\n"
                  f"window.CourseLibraryExtra = {json.dumps({'course': name, 'builtAt': now(), 'lessons': res}, ensure_ascii=False)};\n")
            (REPO / name / "library-extra.js").write_text(js, encoding="utf-8")
            print(f"[course] {name}：{sum(1 for v in res.values() if v)}/{len(res)} 课有补充资源，共 {sum(len(v) for v in res.values())} 条")


if __name__ == "__main__":
    main()

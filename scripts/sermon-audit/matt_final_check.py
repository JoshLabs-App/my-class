#!/usr/bin/env python3
"""马太福音 220 课中文配音终检：目录里每课「中文配音」备选音轨能开、时长在、文字页段落数够、时长与文字页 dur 吻合。结果写 work/logs/matt_final.txt"""
import json, urllib.request, urllib.parse
from pathlib import Path
H = {"User-Agent": "tingdao-audit/1.0 (+td.askbible.me)"}
OUT = Path("/Users/you/Desktop/APP/圣经项目/03听到/讲道语料库/work/logs/matt_final.txt")
cat = json.loads(urllib.request.urlopen(urllib.request.Request("https://td.askbible.me/data/v2/catalog-zh.json", headers=H), timeout=90).read())
alts = []
def walk(o):
    if isinstance(o, dict):
        for a in o.get("audioAlts") or []:
            if "audio/matthew/" in (a.get("audioUrl") or ""): alts.append(a)
        for v in o.values(): walk(v)
    elif isinstance(o, list):
        for v in o: walk(v)
walk(cat); bad = []
for a in alts:
    k = a["readingKey"]; why = []
    try:
        r = urllib.request.urlopen(urllib.request.Request("https://td-audio.askbible.me/" + a["audioUrl"], headers=H, method="HEAD"), timeout=30)
        if int(r.headers["Content-Length"]) < 5_000_000: why.append("音频过小")
    except Exception as e: why.append(f"音频打不开 {e}")
    if not a.get("dur"): why.append("目录没有时长")
    try:
        d = json.loads(urllib.request.urlopen(urllib.request.Request(f"https://td-audio.askbible.me/reading/{k}.json", headers=H), timeout=30).read())
        if len(d["paras"]) < 5: why.append("文字页段落太少")
        if a.get("dur") and abs(d["dur"] - a["dur"]) > 0.05 * a["dur"] + 5: why.append(f"文字页时长 {d['dur']} 与目录 {a['dur']} 对不上")
    except Exception as e: why.append(f"文字页打不开 {e}")
    if why: bad.append((k, why))
OUT.write_text(f"马太中文配音备选音轨 {len(alts)} 课，有问题 {len(bad)} 课\n" + "\n".join(f"{k}: {'、'.join(w)}" for k, w in bad) + "\n", encoding="utf-8")
print(OUT.read_text())

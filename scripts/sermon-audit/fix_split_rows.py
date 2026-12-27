#!/usr/bin/env python3
"""讲道体检修复：个别行中文超过 2500 字（文字页成了一堵墙）。音频没问题，所以只把这一行按句切成 ≤800 字的几行，
s/e 时间轴按字数线性插值，音频和译文内容都不动。先备份。音频时长明显短于文字的 6 篇（音频被截断，要重配音，见文档）不在这里处理。
用法: fix_split_rows.py --dry-run | --apply"""
import json, os, re, shutil, sys, time
from pathlib import Path
ROOT = Path("/Users/you/Desktop/APP/圣经项目/03听到")
G = ROOT / "配音室/01youtube/gty-new"
BK = ROOT / "讲道语料库/work/backup/sermon-audit-2026-12/gty-new"
apply = "--apply" in sys.argv
SEP = re.compile(r"(?<=[。！？!?”」』])")
def chunks(zh, limit=800):
    out, cur = [], ""
    for s in [x for x in SEP.split(zh) if x]:
        if cur and len(cur) + len(s) > limit: out.append(cur); cur = ""
        cur += s
    if cur: out.append(cur)
    return out
res = {}
for d in sorted(os.listdir(G)):
    f = G / d / f"{d}.bilingual.json"
    if not f.exists(): continue
    doc = json.loads(f.read_text(encoding="utf-8"))
    if not any(len(r.get("zh") or "") > 2500 for r in doc["rows"]): continue
    cj = sum(len(re.findall(r"[\u4e00-\u9fff]", r.get("zh") or "")) for r in doc["rows"])
    if (doc["meta"].get("audioDuration") or 0) < 0.7 * cj / 265 * 60: continue   # 音频被截断的（要重配音）不在这里处理
    new = []
    for r in doc["rows"]:
        z = r.get("zh") or ""
        if len(z) <= 2500 or "s" not in r or "e" not in r: new.append(r); continue
        cs = chunks(z); tot = sum(len(c) for c in cs); s0, e0 = float(r["s"]), float(r["e"])
        en = r.get("en") or ""; acc = 0; epos = 0
        for k, c in enumerate(cs):
            a = acc / tot; acc += len(c); b = acc / tot
            # 英文按比例在空格处切
            ecut = len(en) if k == len(cs) - 1 else en.find(" ", int(len(en) * b))
            ecut = len(en) if ecut < 0 else ecut
            nr = dict(r); nr["zh"] = c; nr["en"] = en[epos:ecut].strip(); epos = ecut
            nr["s"] = round(s0 + (e0 - s0) * a, 2); nr["e"] = round(s0 + (e0 - s0) * b, 2)
            new.append(nr)
    res[d] = (len(doc["rows"]), len(new))
    if apply:
        b = BK / d; b.mkdir(parents=True, exist_ok=True)
        if not list(b.glob(f"{d}.bilingual.json.*")): shutil.copy2(f, b / f"{d}.bilingual.json.{time.strftime('%Y%m%d%H%M')}")
        doc["rows"] = new
        doc["meta"]["fixed_rows"] = doc["meta"].get("fixed_rows", []) + [dict(at=time.strftime("%F %T"), split_long_rows=True, by="sermon-audit-2026-12")]
        f.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
print(res, "已写入" if apply else "（试跑）")
(ROOT / "讲道语料库/work/audit-2026-12/fix_split_dirs.json").write_text(json.dumps(sorted(res)))

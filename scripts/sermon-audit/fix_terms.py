#!/usr/bin/env python3
"""讲道体检修复：已译稿里专名误写的确定性替换（只动 zh，先备份）。
  约翰·派珀 → 约翰·派博（John Piper）；爱德华滋 → 爱德华兹；歌林多 → 哥林多
不动：唐·派珀 / 比尔·派珀 等别的人；高路的语音转写稿（原话转写，不改）。
用法: fix_terms.py --dry-run | --apply   （--apply 后另行 upload-gty-new.py --only …）"""
import json, os, re, shutil, sys, time
from pathlib import Path
ROOT = Path("/Users/you/Desktop/APP/圣经项目/03听到")
G = ROOT / "配音室/01youtube/gty-new"
BK = ROOT / "讲道语料库/work/backup/sermon-audit-2026-12/gty-new"
LOG = ROOT / "讲道语料库/work/audit-2026-12/fix_log.jsonl"
SUBS = [("约翰·派珀", "约翰·派博"), ("约翰派珀", "约翰·派博"), ("爱德华滋", "爱德华兹"), ("歌林多", "哥林多")]
apply = "--apply" in sys.argv
changed = {}
for d in sorted(os.listdir(G)):
    f = G / d / f"{d}.bilingual.json"
    if not f.exists(): continue
    raw = f.read_text(encoding="utf-8")
    if not any(a in raw for a, _ in SUBS): continue
    doc = json.loads(raw); n = 0
    for i, r in enumerate(doc["rows"]):
        z = r.get("zh") or ""; nz = z
        for a, b in SUBS: nz = nz.replace(a, b)
        if nz != z:
            n += 1
            if apply:
                with open(LOG, "a", encoding="utf-8") as lg: lg.write(json.dumps(dict(dir=d, row=i, kind="term", old=z[:300], new=nz[:300]), ensure_ascii=False) + "\n")
                r["zh"] = nz
    if n:
        changed[d] = n
        if apply:
            b = BK / d; b.mkdir(parents=True, exist_ok=True)
            if not list(b.glob(f"{d}.bilingual.json.*")): shutil.copy2(f, b / f"{d}.bilingual.json.{time.strftime('%Y%m%d%H%M')}")
            doc["meta"]["fixed_rows"] = doc["meta"].get("fixed_rows", []) + [dict(at=time.strftime("%F %T"), term=True, by="sermon-audit-2026-12")]
            f.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
print(len(changed), "篇", sum(changed.values()), "行", "已写入" if apply else "（试跑）")
(ROOT / "讲道语料库/work/audit-2026-12/fix_terms_dirs.json").write_text(json.dumps(sorted(changed), ensure_ascii=False))

#!/usr/bin/env python3
"""讲道体检修复：整篇只有 1 个巨段（12k~16k 字塞一行）→ 配音只出了 2~8 分钟的截断音频、文字页也是一堵墙。
做法：把这一行按句切成 ≤ 700 字的段（英文按比例同步切）→ 云端 TTS 重新配音（dub-local.py）→ 校验时长 → 备份旧稿
→ 整篇换进正式目录 → 上传 R2（音频 + 字幕 + 文字页）。先暂存、配好才替换，线上不会出现新字配旧声。
用法: fix_single_row.py CODE [CODE ...]  [--dry-run]"""
import json, os, re, shutil, subprocess, sys, time
from pathlib import Path
ROOT = Path("/Users/you/Desktop/APP/圣经项目/03听到")
STUDIO = ROOT / "配音室"
LIVE = STUDIO / "01youtube/gty-new"
STAGE = STUDIO / "01youtube/gty-retrans"
BACKUP = ROOT / "讲道语料库/work/backup/sermon-audit-2026-12/single-row"
PY = Path.home() / ".venv-tts/bin/python"
dry = "--dry-run" in sys.argv
codes = [a for a in sys.argv[1:] if not a.startswith("--")]
SEP_ZH = re.compile(r"(?<=[。！？!?”」』])")
SEP_EN = re.compile(r"(?<=[.!?])\s+|(?<=[.!?][\"”’)])\s+")

def chunk(sents, limit):
    out, cur = [], ""
    for s in sents:
        if cur and len(cur) + len(s) > limit:
            out.append(cur); cur = ""
        cur += s
    if cur: out.append(cur)
    return out

def probe_dur(p):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)], capture_output=True, text=True)
    return float(r.stdout.strip() or 0)

for code in codes:
    f = LIVE / code / f"{code}.bilingual.json"
    doc = json.loads(f.read_text(encoding="utf-8"))
    if len(doc["rows"]) != 1:
        print(f"[{code}] 不是单段稿（{len(doc['rows'])} 段），跳过"); continue
    zh, en = doc["rows"][0]["zh"], doc["rows"][0]["en"]
    zrows = chunk([s for s in SEP_ZH.split(zh) if s], 700)
    esents = [s for s in SEP_EN.split(en) if s.strip()]
    # 英文按中文各段占比切
    tot = sum(len(z) for z in zrows); erows, acc, k = [], 0, 0
    per = [sum(len(z) for z in zrows[:i + 1]) / tot for i in range(len(zrows))]
    cur = ""
    pos = 0
    for s in esents:
        cur += s + " "; pos += len(s)
        if len(erows) < len(zrows) - 1 and pos / max(1, len(en)) >= per[len(erows)]:
            erows.append(cur.strip()); cur = ""
    erows.append(cur.strip())
    while len(erows) < len(zrows): erows.append("")
    rows = [{"en": e, "zh": z} for e, z in zip(erows, zrows)]
    expect = len(re.findall(r"[一-鿿]", zh)) / 265 * 60
    print(f"[{code}] 1 段 → {len(rows)} 段；预计时长约 {expect/60:.0f} 分钟（旧音频 {doc['meta'].get('audioDuration')} 秒）")
    if dry: continue
    sd = STAGE / code
    if sd.exists(): shutil.rmtree(sd)
    sd.mkdir(parents=True)
    nd = json.loads(json.dumps(doc)); nd["rows"] = rows
    nd["meta"].pop("audioDuration", None); nd["meta"].pop("introDur", None)
    (sd / f"{code}.bilingual.json").write_text(json.dumps(nd, ensure_ascii=False, indent=1), encoding="utf-8")
    env = dict(os.environ, TINGDAO_DUB_DIR=str(STAGE))
    p = subprocess.run([str(PY), str(STUDIO / "scripts/dub-local.py"), code], cwd=STUDIO, env=env, capture_output=True, text=True)
    m4a = sd / f"{code}.m4a"
    if p.returncode or not m4a.exists():
        print(f"[{code}] 配音失败：{(p.stdout + p.stderr)[-300:]}"); continue
    d = probe_dur(m4a)
    if d < 0.7 * expect or d > 1.6 * expect:
        print(f"[{code}] 配音时长 {d:.0f}s 与预期 {expect:.0f}s 差太多，不替换"); continue
    newdoc = json.loads((sd / f"{code}.bilingual.json").read_text(encoding="utf-8"))
    if not newdoc["meta"].get("audioDuration"): print(f"[{code}] 没写回时间轴，不替换"); continue
    newdoc["meta"]["ver"] = "r" + time.strftime("%m%d%H%M")
    newdoc["meta"]["fixed_single_row"] = time.strftime("%F %T")
    (sd / f"{code}.bilingual.json").write_text(json.dumps(newdoc, ensure_ascii=False, indent=1), encoding="utf-8")
    BACKUP.mkdir(parents=True, exist_ok=True)
    b = BACKUP / code
    if not b.exists(): shutil.copytree(LIVE / code, b)
    shutil.rmtree(sd / f"{code}.work", ignore_errors=True)
    for x in (LIVE / code).iterdir(): x.unlink() if x.is_file() else shutil.rmtree(x)
    for x in sd.iterdir(): shutil.move(str(x), str(LIVE / code / x.name))
    shutil.rmtree(sd, ignore_errors=True)
    u = subprocess.run([sys.executable, str(STUDIO / "scripts/upload-gty-new.py"), "--only", code, "--force"], cwd=STUDIO, capture_output=True, text=True)
    print(f"[{code}] 已替换，音频 {d/60:.1f} 分钟；上传 {'ok' if u.returncode == 0 else '失败 ' + (u.stdout + u.stderr)[-200:]}", flush=True)

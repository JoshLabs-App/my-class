#!/usr/bin/env python3
"""译稿自动检查（翻译流水线出稿后、替换上线前跑；也可全库扫）。只读，不改任何文件。
检查项：空段 / 结构污染（模型说明语、更正话术、markdown）/ 乱码 / 长度比 / 英文大段残留 / 专名术语（terms.json）/ 单段巨行 / 音频时长与字数。
退出码：0 全通过；2 有「错误」级问题（不该上线）；1 只有「提醒」级。
用法:
  check_translation.py --dir 80-239            # 检查 配音室/01youtube/gty-new/<dir>（或 --root 指定暂存区）
  check_translation.py --all [--json out.json] # 全库
  check_translation.py --file path/to/x.bilingual.json
"""
import argparse, json, os, re, sys
from pathlib import Path
HERE = Path(__file__).resolve().parent
ROOT = Path("/Users/you/Desktop/APP/圣经项目/03听到/配音室/01youtube/gty-new")
CJK = re.compile(r"[一-鿿]")
LEAK = re.compile(r"(按规则\s*\d|规则\s*\d+\s*应|现更正|更正如下|译文中不应|修正后的?译文|翻译如下|译者注|（译者|【译者|（编者注|【编者注|（编注|"
                  r"（注：(?:以上|原文|此处|译文)|以下是.{0,10}(?:译文|翻译)|我会以中文转述|转述其大意|作为(?:一个)?(?:AI|人工智能|语言模型)|"
                  r"Let me|The user wants|Translation:|</?think>|系统提示|提示词|\*\*[^*\n]{1,40}\*\*|^#{1,4} |```)", re.M)
EN_RUN = re.compile(r"(?:[A-Za-z][A-Za-z'’\-]*[ ,;]+){6,}[A-Za-z]")
_tp = next(p for p in (HERE / "terms.json", HERE / "data" / "terms.json") if p.exists())
TERMS = json.loads(_tp.read_text(encoding="utf-8"))["groups"]
cjk = lambda s: len(CJK.findall(s or ""))
def is_marker(en): return en.strip().strip(".").upper() == "END" or not re.search(r"[A-Za-z]", en)

def check_doc(doc, name):
    rows = doc.get("rows", []); meta = doc.get("meta", {})
    err, warn = [], []
    en_total = sum(len(r.get("en") or "") for r in rows); zh_total = sum(cjk(r.get("zh")) for r in rows)
    if not rows: err.append("没有任何段")
    for i, r in enumerate(rows):
        en, zh = r.get("en") or "", r.get("zh") or ""
        if not zh.strip() and not is_marker(en): err.append(f"空段#{i}")
        if "�" in zh: err.append(f"乱码#{i}")
        m = LEAK.search(zh)
        if m:
            # 派博/原稿自带的括号旁注（英文行也有括号 / Note / translat）→ 只提醒
            if re.search(r"[\(\[]|Note|translat", en, re.I) and re.match(r"（注|【编者注|（编|以下是", m.group(0)): warn.append(f"原稿自带旁注#{i}")
            else: err.append(f"结构污染#{i}:{m.group(0)[:12]}")
        if EN_RUN.search(zh) and not re.search(r"https?://|↩", zh): warn.append(f"英文大段#{i}")
        if len(en) >= 300 and cjk(zh) < 0.12 * len(en): err.append(f"译文过短#{i}")
        if len(zh) > 2500: warn.append(f"单段过长#{i}({len(zh)}字)")
        for g in TERMS:
            for v in g["variants"]:
                if v in zh: warn.append(f"术语#{i}:{v}→{g['canonical']}")
    if en_total >= 3000:
        ratio = zh_total / en_total
        if ratio < 0.18: err.append(f"全篇中文偏短 {ratio:.2f}")
        elif ratio > 0.45: warn.append(f"全篇中文偏长 {ratio:.2f}")
    dur = meta.get("audioDuration")
    if dur and zh_total > 3000:
        exp = zh_total / 265 * 60
        if dur < 0.7 * exp: err.append(f"音频只有 {dur:.0f}s，按字数应约 {exp:.0f}s（疑似被截断）")
    return dict(name=name, rows=len(rows), en=en_total, zh=zh_total, errors=err, warnings=warn)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", nargs="*", default=[]); ap.add_argument("--root", default=str(ROOT))
    ap.add_argument("--file"); ap.add_argument("--all", action="store_true"); ap.add_argument("--json")
    a = ap.parse_args()
    items = []
    if a.file: items.append((Path(a.file).name, Path(a.file)))
    root = Path(a.root)
    names = sorted(os.listdir(root)) if a.all else a.dir
    for d in names:
        f = root / d / f"{d}.bilingual.json"
        if f.exists(): items.append((d, f))
    res = [check_doc(json.loads(f.read_text(encoding="utf-8")), n) for n, f in items]
    bad = [r for r in res if r["errors"]]; wn = [r for r in res if r["warnings"] and not r["errors"]]
    for r in bad[:50]: print(f"[错误] {r['name']}: " + "；".join(r["errors"][:4]))
    for r in wn[:20]: print(f"[提醒] {r['name']}: " + "；".join(r["warnings"][:3]))
    print(f"检查 {len(res)} 篇：错误 {len(bad)} 篇，仅提醒 {len(wn)} 篇")
    if a.json: Path(a.json).write_text(json.dumps(res, ensure_ascii=False, indent=1))
    sys.exit(2 if bad else 1 if wn else 0)
main()

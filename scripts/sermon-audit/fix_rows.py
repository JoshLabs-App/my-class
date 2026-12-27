#!/usr/bin/env python3
"""讲道体检修复：译稿里的模型说明语残渣 / 乱码 / markdown 记号，逐行修。
  - 括号式旁注（注：…）（编者注…）【编者注…】（编注…）：整段括号删掉，剩下的译文保持不动；
    删完中文占比不够（<原文字数×0.18）或带「更正如下 / 译文中不应 / 英文译文」这类自我更正的行 → 云端重译这一行
  - U+FFFD 乱码行、行里夹着 markdown（** ## ）：重译 / 去记号
  - 重译走云端 Claude（GTY_ENGINE=claude，不回退本机千问）；时间轴 s/e 不动，音频不动
  - 先备份原 bilingual.json 到 work/backup/sermon-audit-2026-12/，不删原文，写 fix_log.jsonl
用法: fix_rows.py --dry-run | --apply [--only DIR ...] [--limit N]"""
import argparse, importlib.util, json, os, re, shutil, subprocess, sys, time
from pathlib import Path

ROOT = Path("/Users/you/Desktop/APP/圣经项目/03听到")
GTYNEW = ROOT / "配音室/01youtube/gty-new"
BACKUP = ROOT / "讲道语料库/work/backup/sermon-audit-2026-12/gty-new"
AUD = ROOT / "讲道语料库/work/audit-2026-12"
LOG = AUD / "fix_log.jsonl"
ap = argparse.ArgumentParser()
ap.add_argument("--apply", action="store_true"); ap.add_argument("--dry-run", action="store_true")
ap.add_argument("--only", nargs="*", default=[]); ap.add_argument("--limit", type=int, default=0)
ap.add_argument("--no-upload", action="store_true")
args = ap.parse_args()

# 括号旁注：（注：…）（编者注：…）【编者注：…】（编注：…）（请注意脚注：…）
NOTE = re.compile(r"[（(【\[]\s*(?:注|编者注|编注|译者注|请注意脚注)[：:][^）)】\]]*[）)】\]]")
SELF_FIX = re.compile(r"(更正如下|译文中不应|按规则\s*\d|以下是这篇讲道的英文译文|转述其大意|现更正)")
CJK = re.compile(r"[一-鿿]")
cjk = lambda s: len(CJK.findall(s or ""))

def load_tl():
    os.environ["GTY_ENGINE"] = "claude"
    spec = importlib.util.spec_from_file_location("tl", ROOT / "配音室/scripts/translate-local.py")
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    m.ENGINE = "claude"
    return m

def classify(d, en, zh):
    """返回 (类别, 新zh或None)；None 表示要重译"""
    if "�" in zh: return "fffd", None
    if len(en) >= 300 and cjk(zh) < 0.12 * len(en): return "short", None   # 整段只译了一小截
    if SELF_FIX.search(zh): return "selffix", None
    is_dg = d.startswith("dg-")
    if NOTE.search(zh):
        # 派博稿里的括号旁注多半是他自己稿子里的（英文行也有括号/Note）→ 保留
        if is_dg and re.search(r"[\(\[]|Note|note:", en): return "keep", None
        new = NOTE.sub("", zh).strip()
        if cjk(new) >= 0.18 * len(en) or len(en) < 120: return "note", new
        return "note-short", None
    if "**" in zh or re.match(r"^\s*#{1,4} ", zh):
        new = re.sub(r"^\s*#{1,4} ", "", zh.replace("**", "")).strip()
        return "markdown", new
    return "", zh

HINT = "只输出译文，严禁添加任何括号注释、编者注、自我更正说明或 markdown 记号；圣经引文直接按和合本译出；不要留英文单词。"

def main():
    done = [d for d in sorted(os.listdir(GTYNEW)) if (GTYNEW / d / f"{d}.bilingual.json").exists()]
    if args.only: done = [d for d in done if d in set(args.only)]
    tl = load_tl() if args.apply else None
    plan = []
    for d in done:
        f = GTYNEW / d / f"{d}.bilingual.json"
        raw = f.read_text(encoding="utf-8")
        if not (args.only or any(k in raw for k in ("（注：", "【编", "（编", "�", "**", "更正如下", "译文中不应", "转述其大意", "请注意脚注", "## ", "译者注", "（注:"))): continue
        doc = json.loads(raw)
        fix = []
        for i, r in enumerate(doc["rows"]):
            zh = r.get("zh") or ""; en = r.get("en") or ""
            kind, new = classify(d, en, zh)
            if kind and kind != "keep": fix.append((i, kind, new))
        if fix: plan.append((d, doc, fix))
    from collections import Counter
    c = Counter(k for _, _, fx in plan for _, k, _ in fx)
    print("待修：", len(plan), "篇", sum(len(fx) for _, _, fx in plan), "行", dict(c))
    if not args.apply:
        for d, doc, fx in plan[:int(args.limit or 15)]:
            for i, k, new in fx[:2]: print(f"  {d}#{i} {k}: {doc['rows'][i]['zh'][:80]!r}")
        return
    n = 0
    for d, doc, fx in plan:
        if args.limit and n >= args.limit: break
        n += 1
        f = GTYNEW / d / f"{d}.bilingual.json"
        bdir = BACKUP / d; bdir.mkdir(parents=True, exist_ok=True)
        bk = bdir / f"{d}.bilingual.json.{time.strftime('%Y%m%d%H%M')}"
        if not list(bdir.glob(f"{d}.bilingual.json.*")): shutil.copy2(f, bk)
        changed = []
        for i, kind, new in fx:
            r = doc["rows"][i]; en = r["en"]; old = r["zh"]
            if new is None:
                ok = False
                for attempt in range(3):
                    try:
                        z = tl.translate_one(en, HINT if attempt == 0 else HINT + " 上一版有残渣，请重新完整译出这一段。")
                    except Exception as e:  # noqa: BLE001
                        print(f"  [{d}#{i}] 云端失败: {str(e)[:100]}"); time.sleep(5); continue
                    z = z.replace("**", "").strip()
                    if "�" in z or NOTE.search(z) or SELF_FIX.search(z): continue
                    if cjk(z) < 0.15 * len(en) and len(en) >= 120: continue
                    if kind != "short" and len(z) > 3.2 * max(len(old), 30) and len(en) > 300: continue
                    new, ok = z, True; break
                if not ok: print(f"  [{d}#{i}] 重译没过关，跳过"); continue
            r["zh"] = new
            changed.append(dict(dir=d, row=i, kind=kind, old=old, new=new))
        if not changed: continue
        doc["meta"]["fixed_rows"] = doc["meta"].get("fixed_rows", []) + [dict(at=time.strftime("%F %T"), rows=[c["row"] for c in changed], by="sermon-audit-2026-12")]
        f.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
        with open(LOG, "a", encoding="utf-8") as lg:
            for c in changed: lg.write(json.dumps(c, ensure_ascii=False) + "\n")
        print(f"[{d}] 修 {len(changed)} 行", flush=True)
        if not args.no_upload:
            p = subprocess.run([sys.executable, str(ROOT / "配音室/scripts/upload-gty-new.py"), "--only", d, "--force"] if False else [sys.executable, str(ROOT / "配音室/scripts/upload-gty-new.py"), "--only", d], cwd=ROOT / "配音室", capture_output=True, text=True)
            print("   上传:", "ok" if p.returncode == 0 else "失败 " + (p.stdout + p.stderr)[-200:])

main()

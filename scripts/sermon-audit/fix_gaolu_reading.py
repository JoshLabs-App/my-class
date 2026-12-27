"""讲道体检修复：高路语音转写文字页里的 whisper 幻觉循环（同一个词重复几十次、日文「ご視聴ありがとうございました」）和 U+FFFD 乱码字符，
直接在 R2 文字页里去掉（只删，不改其它字）。本地转写原文件保持 whisper 原样（规则），所以以后若全量重传 reading 会把这些带回来，需再跑本脚本。
先备份原文字页到 work/backup/sermon-audit-2026-12/gaolu-reading/。
用法: fix_gaolu_reading.py AUDITDIR --apply"""
import json, re, sys, urllib.request, urllib.parse
from pathlib import Path
AUD = Path(sys.argv[1]); apply = "--apply" in sys.argv
BK = AUD.parent / "backup/sermon-audit-2026-12/gaolu-reading"
token = (Path.home() / ".config/cloudflare/token").read_text().strip()
API = "https://api.cloudflare.com/client/v4/accounts/YOUR_CLOUDFLARE_ACCOUNT_ID/r2/buckets/myclass-audio/objects"
JP = re.compile(r"(?:ご視聴ありがとうございました。?\s*)+")
LOOP = re.compile(r"(?<![A-Za-z])([A-Za-z][A-Za-z']*)(?:\s+\1){5,}(?![A-Za-z])")
M = json.loads((AUD / "findings.json").read_text())
todo = [m for m in M if m["speaker"] == "高路" and m.get("crk") and (set(m["flags"]) & {"B:乱码", "B:残留英文大段"})]
tot = 0
for m in todo:
    k = m["crk"]; f = AUD / "reading" / (k.replace("/", "_") + ".json")
    raw = f.read_bytes(); d = json.loads(raw); n = 0; out = []
    for p in d["paras"]:
        t = p["t"].replace("�", ""); t = JP.sub("", t); t = LOOP.sub("", t)
        t = re.sub(r"[ \t]{2,}", " ", t).strip()
        if t != p["t"]: n += 1
        if t: p["t"] = t; out.append(p)
        else: n += 1
    d["paras"] = out
    if not n: continue
    tot += 1
    print(k, "改", n, "段")
    if apply:
        BK.mkdir(parents=True, exist_ok=True)
        if not (BK / f.name).exists(): (BK / f.name).write_bytes(raw)
        req = urllib.request.Request(f"{API}/reading/{urllib.parse.quote(k)}.json", data=json.dumps(d, ensure_ascii=False).encode(), method="PUT",
                                     headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json; charset=utf-8"})
        urllib.request.urlopen(req, timeout=120).read()
print("共", tot, "课", "已上传" if apply else "（试跑）")

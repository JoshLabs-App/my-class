"""讲道体检修复：个别线上文字页（马太福音系列 / 派博笔记朗读）里的 markdown 记号和「更正如下」残渣，直接改 R2 文字页，
同时改本地 study_matthew 双语稿（有的话）。先备份原文字页到 work/backup/sermon-audit-2026-12/online-reading/。
用法: fix_online_reading.py --apply"""
import json, re, sys, urllib.request, urllib.parse
from pathlib import Path
ROOT = Path("/Users/you/Desktop/APP/圣经项目/03听到")
BK = ROOT / "讲道语料库/work/backup/sermon-audit-2026-12/online-reading"
SM = ROOT / "配音室/01youtube/study_matthew"
token = (Path.home() / ".config/cloudflare/token").read_text().strip()
API = "https://api.cloudflare.com/client/v4/accounts/YOUR_CLOUDFLARE_ACCOUNT_ID/r2/buckets/myclass-audio/objects"
apply = "--apply" in sys.argv
def strip_md(t): return t.replace("**", "")
RULES = {
    "matt-040": [("**", "")], "matt-068": [("**", "")], "matt-163": [("**", "")], "matt-181": [("**", "")],
    "matt-200": [("still活着的人都被带到耶路撒冷，抱歉，第1句有一处笔误，更正如下：今天早上我们要来看审判的过程。这审判是怎样进行的？请注意第32节说，万民都要聚集，所有的人都聚集起来，地上各处一切仍然活着的人都被带到耶路撒冷，",
                  "仍然活着的人都被带到耶路撒冷，")],
    "DGT-302": [("不要从福音的盼望中move开。等一下，第20行有误，更正如下：20. 不要偏离福音的盼望。。.我保罗", "不要偏离福音的盼望。我保罗")],
}
for k, rules in RULES.items():
    u = f"https://td-audio.askbible.me/reading/{k}.json"
    raw = urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "tingdao-audit/1.0"}), timeout=60).read()
    d = json.loads(raw); n = 0
    for p in d["paras"]:
        t = p["t"]
        for a, b in rules: t = t.replace(a, b)
        if t != p["t"]: n += 1; p["t"] = t
    print(k, "改了", n, "段")
    if not apply or not n: continue
    BK.mkdir(parents=True, exist_ok=True)
    if not (BK / f"{k}.json").exists(): (BK / f"{k}.json").write_bytes(raw)
    body = json.dumps(d, ensure_ascii=False).encode()
    req = urllib.request.Request(f"{API}/reading/{urllib.parse.quote(k)}.json", data=body, method="PUT",
                                 headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json; charset=utf-8"})
    print("  上传", urllib.request.urlopen(req, timeout=120).status)
    f = SM / f"{k}.bilingual.json"
    if k.startswith("matt-") and f.exists():
        raw2 = f.read_text(encoding="utf-8"); new = raw2
        for a, b in rules: new = new.replace(a, b)
        if new != raw2:
            (BK / f"{k}.bilingual.json").write_text(raw2, encoding="utf-8"); f.write_text(new, encoding="utf-8"); print("  本地双语稿已同步")

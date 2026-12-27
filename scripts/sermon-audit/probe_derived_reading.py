#!/usr/bin/env python3
"""没有显式 readingKey 的课，客户端按音频文件名推导文字页 reading/<文件名>.json（src/transcript.ts keyFor）。
补抓这些推导出的文字页（404 = 这课没有文字页），存 OUTDIR/reading/，状态写 reading-derived.json。"""
import json, sys, urllib.request, urllib.parse, urllib.error
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
OUT = Path(sys.argv[1]); cat = json.loads((OUT / "catalog-zh.json").read_text())
keys = {}
for b in cat["books"]:
    for se in b["series"]:
        for l in se["lessons"]:
            if l.get("readingKey"): continue
            u = l.get("audioUrl") or ""
            if u.startswith("audio/"):
                keys[urllib.parse.unquote(u.split("?")[0].split("/")[-1]).rsplit(".", 1)[0]] = l["short"]
def get(k):
    f = OUT / "reading" / (k.replace("/", "_") + ".json")
    if f.exists() and f.stat().st_size: return k, 200
    try:
        r = urllib.request.urlopen(urllib.request.Request("https://td-audio.askbible.me/reading/" + urllib.parse.quote(k) + ".json", headers={"User-Agent": "tingdao-audit/1.0"}), timeout=60)
        f.write_bytes(r.read()); return k, 200
    except urllib.error.HTTPError as e: return k, e.code
    except Exception as e: return k, 0
with ThreadPoolExecutor(6) as ex: res = dict(ex.map(get, sorted(keys)))
(OUT / "reading-derived.json").write_text(json.dumps(res, ensure_ascii=False))
import collections; print(len(keys), collections.Counter(res.values()))

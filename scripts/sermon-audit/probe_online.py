#!/usr/bin/env python3
"""讲道体检 C：线上探活。读线上 catalog-zh.json，
1) 全量下载文字页 reading/*.json（存本地供 B 类检查）；2) 全量 HEAD 音频 / 原站 PDF（按域名限速）。
用法: probe_online.py OUTDIR   (OUTDIR 下写 catalog-zh.json、reading/、probe.jsonl，可断点续跑)"""
import json, sys, os, time, threading, urllib.request, urllib.parse, urllib.error, collections
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

OUT = Path(sys.argv[1]); OUT.mkdir(parents=True, exist_ok=True)
(OUT / "reading").mkdir(exist_ok=True)
BASE = "https://td-audio.askbible.me/"
UA = {"User-Agent": "tingdao-audit/1.0 (+td.askbible.me)"}
# 每个域名：最大并发、请求最小间隔(秒)
LIMITS = {"td-audio.askbible.me": (8, 0.0), "cdn.gty.org": (2, 0.4), "d1i5cbrp8b2krl.cloudfront.net": (2, 0.3),
          "ochopechurch.org": (1, 0.7), "audio.desiringgod.org": (2, 0.4)}
DEFAULT = (3, 0.2)
sems, locks, last = {}, {}, {}
for h, (n, _) in LIMITS.items():
    sems[h] = threading.Semaphore(n); locks[h] = threading.Lock(); last[h] = 0.0

def host_ctl(h):
    if h not in sems:
        sems[h] = threading.Semaphore(DEFAULT[0]); locks[h] = threading.Lock(); last[h] = 0.0
    return sems[h], locks[h], LIMITS.get(h, DEFAULT)[1]

def req(url, method="HEAD", rng=False, timeout=30):
    h = urllib.parse.urlparse(url).netloc
    sem, lk, gap = host_ctl(h)
    with sem:
        with lk:
            w = last[h] + gap - time.time()
            if w > 0: time.sleep(w)
            last[h] = time.time()
        hd = dict(UA)
        if rng: hd["Range"] = "bytes=0-0"
        r = urllib.request.Request(url, method=method, headers=hd)
        try:
            with urllib.request.urlopen(r, timeout=timeout) as resp:
                body = resp.read() if method == "GET" and not rng else b""
                return resp.status, dict(resp.headers), body
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers or {}), b""
        except Exception as e:
            return 0, {"err": repr(e)[:120]}, b""

def enc(u):
    p = urllib.parse.urlsplit(u)
    return urllib.parse.urlunsplit((p.scheme, p.netloc, urllib.parse.quote(urllib.parse.unquote(p.path), safe="/%"), p.query, ""))

cat_path = OUT / "catalog-zh.json"
if not cat_path.exists():
    s, _, b = req("https://td.askbible.me/data/v2/catalog-zh.json", "GET", timeout=60)
    assert s == 200; cat_path.write_bytes(b)
cat = json.loads(cat_path.read_text())
urls = {"audio": set(), "orig": set(), "pdf": set()}; reads = set()
def norm(u): return u if u.startswith("http") else BASE + u
for b in cat["books"]:
    for se in b["series"]:
        for l in se["lessons"]:
            if l.get("audioUrl"): urls["audio"].add(norm(l["audioUrl"]))
            for a in l.get("audioAlts", []):
                if a.get("audioUrl"): urls["audio"].add(norm(a["audioUrl"]))
                if a.get("readingKey"): reads.add(a["readingKey"])
            if l.get("originalAudioUrl"): urls["orig"].add(norm(l["originalAudioUrl"]))
            if l.get("fileUrl"): urls["pdf"].add(norm(l["fileUrl"]))
            if l.get("readingKey"): reads.add(l["readingKey"])

# ---- 文字页 ----
def get_reading(k):
    f = OUT / "reading" / (k.replace("/", "_") + ".json")
    if f.exists() and f.stat().st_size > 0: return (k, "cached", f.stat().st_size)
    u = BASE + "reading/" + urllib.parse.quote(k) + ".json"
    for t in range(3):
        s, h, b = req(u, "GET", timeout=60)
        if s == 200:
            f.write_bytes(b); return (k, 200, len(b))
        if s in (404, 403): return (k, s, 0)
        time.sleep(2 * (t + 1))
    return (k, s, 0)

done = {}
pf = OUT / "probe.jsonl"
if pf.exists():
    for ln in pf.read_text().splitlines():
        try: d = json.loads(ln); done[d["url"]] = d
        except Exception: pass
pl = threading.Lock(); pfh = open(pf, "a")
def probe(kind_url):
    kind, u = kind_url
    if u in done: return
    s, h, _ = req(enc(u), "HEAD")
    if s in (0, 403, 405, 400, 501) or (s == 200 and not h.get("Content-Length") and not h.get("content-length")):
        s2, h2, _ = req(enc(u), "GET", rng=True)
        if s2 in (200, 206): s, h = s2, h2
        elif s == 0: s, h = s2, h2
    hl = {k.lower(): v for k, v in h.items()}
    cr = hl.get("content-range", "")
    size = int(cr.split("/")[-1]) if "/" in cr and cr.split("/")[-1].isdigit() else int(hl.get("content-length", "0") or 0)
    rec = {"kind": kind, "url": u, "status": s, "size": size, "ctype": hl.get("content-type", ""), "err": hl.get("err", "")}
    with pl: pfh.write(json.dumps(rec, ensure_ascii=False) + "\n"); pfh.flush()

t0 = time.time()
print("reading:", len(reads), flush=True)
st = collections.Counter()
with ThreadPoolExecutor(8) as ex:
    for k, s, n in ex.map(get_reading, sorted(reads)): st[s] += 1
print("reading done", dict(st), round(time.time() - t0), "s", flush=True)
(OUT / "reading-status.json").write_text(json.dumps(dict(st)))
import random
jobs = [(k, u) for k, us in urls.items() for u in sorted(us)]
random.Random(7).shuffle(jobs)  # 各域名交错，慢域名不堵快域名
print("probe jobs", len(jobs), flush=True)
with ThreadPoolExecutor(40) as ex:
    list(ex.map(probe, jobs))
print("probe done", round(time.time() - t0), "s", flush=True)

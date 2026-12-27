#!/usr/bin/env python3
"""讲道体检：把「线上目录 + 线上文字页 + 本地译稿 + 语料库」合成逐篇总表 master.jsonl。只读。
用法: audit_build.py AUDITDIR  (AUDITDIR 内要先有 probe_online.py 的输出)"""
import json, re, sys, sqlite3, collections, hashlib, urllib.parse
from pathlib import Path

AUD = Path(sys.argv[1])
ROOT = Path("/Users/you/Desktop/APP/圣经项目/03听到")
GTYNEW = ROOT / "配音室/01youtube/gty-new"
CORPUS = ROOT / "讲道语料库/corpus.sqlite"
LIB = ROOT / "讲道语料库/library.sqlite"
sys.path.insert(0, str(ROOT / "配音室/scripts"))

CJK = re.compile(r"[一-鿿]")
EN_WORD = re.compile(r"[A-Za-zÀ-ɏ][A-Za-zÀ-ɏ'\-]*[A-Za-zÀ-ɏ]")
STRUCT = re.compile(r"(修正后的译文|修正后译文|翻译如下|译文：|译文:|\*\*|Let me|The user wants|Translation:|</?think>|我需要翻译|以下是翻译|作为(?:一个)?AI|作为语言模型|以下是.{0,6}译文|好的，我|请提供|无法翻译|I cannot|I can't|As an AI|^\s*#{1,4}\s|```)", re.I | re.M)
MODELSAY = re.compile(r"(以下是(?:对)?(?:原文|该|这段|这篇)?.{0,8}(?:翻译|译文)|注[：:]\s*(?:原文|此处|译者)|译者注|\(译者|（译者|【译者|\[Note|\(Note:|（注：)", re.I)
ALLOW = {"doulos","kurios","logos","kosmos","telos","porneia","shekinah","agape","agapao","amen","hallelujah","hosanna","maranatha","torah","yahweh","elohim","adonai","messiah","shalom","sheol","gehenna","hades","nas","nasb","esv","kjv","nkjv","niv","lsb","dna","bc","ad","ot","nt","pdf","cd","dvd","tv","ii","iii","iv","gty","ceo","usa","ufo","mp","pm","am"}

def cjk(s): return len(CJK.findall(s or ""))
def is_marker(en):
    return en.strip().strip(".").upper() == "END" or not re.search(r"[A-Za-z]", en)

def en_residue(zh):
    return [w for w in EN_WORD.findall(zh) if w.lower() not in ALLOW]

cat = json.loads((AUD / "catalog-zh.json").read_text())
lessons = []
for b in cat["books"]:
    for se in b["series"]:
        for l in se["lessons"]:
            l = dict(l); l["_book"] = b["name"]; l["_cat"] = b.get("category"); l["_series"] = se["teacher"]
            lessons.append(l)

probe = {}
pf = AUD / "probe.jsonl"
if pf.exists():
    for ln in pf.read_text().splitlines():
        try: d = json.loads(ln); probe[d["url"]] = d
        except Exception: pass

BASE = "https://td-audio.askbible.me/"
def full(u): return u if u.startswith("http") else BASE + u

# ---- 语料库 / 资源库 ----
lib = {}
lc = sqlite3.connect(LIB)
for r in lc.execute("select id,speaker,date,title_en,title_zh,scripture_raw,char_count,lang from sermons"):
    lib[r[0]] = dict(id=r[0], speaker=r[1], date=r[2], title_en=r[3], title_zh=r[4], scripture=r[5], chars=r[6], lang=r[7])
cc = sqlite3.connect(CORPUS)
cor = {}
by_audio = {}
for r in cc.execute("select id,speaker,code,date,title_en,title_zh,scripture_raw,audio_url,has_audio,length(coalesce(text_en,'')),length(coalesce(text_zh,'')),has_full_text,match_method,tingdao_short from sermons"):
    d = dict(id=r[0], speaker=r[1], code=r[2], date=r[3], title_en=r[4], title_zh=r[5], scripture=r[6], audio_url=r[7], has_audio=r[8], en_len=r[9], zh_len=r[10], has_full=r[11], match=r[12], short=r[13])
    cor[d["id"]] = d
    if d["audio_url"]: by_audio.setdefault(d["audio_url"], []).append(d["id"])
by_short = collections.defaultdict(list)
for d in cor.values():
    if d["short"]: by_short[d["short"]].append(d["id"])

def local_stats(dirname):
    f = GTYNEW / dirname / f"{dirname}.bilingual.json"
    if not f.exists(): return None
    try: d = json.loads(f.read_text())
    except Exception as e: return {"err": repr(e)[:80]}
    rows = d.get("rows", [])
    en = sum(len(r.get("en") or "") for r in rows); zh = sum(cjk(r.get("zh") or "") for r in rows)
    empty = [i for i, r in enumerate(rows) if not (r.get("zh") or "").strip() and not is_marker(r.get("en") or "")]
    short_rows = [i for i, r in enumerate(rows) if len(r.get("en") or "") >= 300 and cjk(r.get("zh") or "") < 0.12 * len(r.get("en") or "")]
    leak = [i for i, r in enumerate(rows) if STRUCT.search(r.get("zh") or "") or MODELSAY.search(r.get("zh") or "")]
    res = sum(len(en_residue(r.get("zh") or "")) for r in rows)
    meta = d.get("meta", {})
    return dict(rows=len(rows), en=en, zh=zh, empty=len(empty), empty_idx=empty[:5], short_rows=len(short_rows), leak=len(leak),
                leak_idx=leak[:3], residue=res, source=meta.get("source"), translated_at=meta.get("translated_at"),
                title_en=meta.get("title_en"), title_zh=meta.get("title_zh"), scripture=meta.get("scripture"), date=meta.get("date"), code=meta.get("code"))

LEAK = re.compile(r"(按规则\s*\d|规则\s*\d+\s*应|现更正|更正如下|修正后的?译文|翻译如下|译者注|（译者|【译者|（编者注|【编者注|（编注|"
                  r"（注：(?:以上|原文|此处|译文)|以下是.{0,10}(?:译文|翻译)|我会以中文转述|转述其大意|作为(?:一个)?(?:AI|人工智能|语言模型)|"
                  r"Let me|The user wants|Translation:|</?think>|\bprompt\b|系统提示|提示词|\*\*[^*\n]{1,40}\*\*|^#{1,4} |```)", re.M)

def reading_stats(rk):
    f = AUD / "reading" / (rk.replace("/", "_") + ".json")
    if not f.exists(): return None
    try: d = json.loads(f.read_text())
    except Exception as e: return {"err": "json:" + repr(e)[:60]}
    paras = d.get("paras") or []
    english = rk.endswith("-en")
    txt = "".join(p.get("t", "") for p in paras)
    n = cjk(txt)
    res = [] if english else en_residue(txt)
    fffd = txt.count("\ufffd")
    leaks = []
    if not english:
        for p in paras:
            for mm in LEAK.finditer(p.get("t", "")):
                t = p["t"]; leaks.append(t[max(0, mm.start() - 30):mm.end() + 50].replace("\n", " "))
    mx = max((len(p.get("t", "")) for p in paras), default=0)
    bigen = 0 if english else sum(1 for p in paras if len(p.get("t", "")) >= 80 and cjk(p["t"]) < 0.03 * len(p["t"]) and not p["t"].startswith("原文："))
    ts = [p.get("s", 0) for p in paras]
    mono = all(ts[i] <= ts[i + 1] for i in range(len(ts) - 1)) if ts else True
    return dict(paras=len(paras), cjk=n, chars=len(txt), dur=d.get("dur"), ver=d.get("ver"), resid=len(res), resid_ex=res[:6],
                fffd=fffd, leak=len(leaks), leak_ex=leaks[:3], maxpara=mx, bigen=bigen, mono=mono, english=english,
                lastS=ts[-1] if ts else None, hash=hashlib.md5(txt.encode()).hexdigest()[:12], head=txt[:60], tail=txt[-40:])

out = []
for l in lessons:
    rk = l.get("readingKey")
    r = dict(key=l["key"], short=l["short"], speaker=l["speakerName"], edition=l["edition"], title=l["title"], day=l.get("day"),
             book=l["_book"], series=l["_series"], audio=l.get("audioUrl"), dur=l.get("audioDur"), rk=rk, tsv=l.get("tsv"),
             hasAlts=len(l.get("audioAlts", [])), note=l.get("noteId"), pdf=l.get("fileUrl"), orig=l.get("originalAudioUrl"))
    # 音频探活
    au = full(l["audioUrl"]) if l.get("audioUrl") else None
    p = probe.get(au) if au else None
    r["audio_probe"] = None if not p else dict(status=p["status"], size=p["size"], ctype=p["ctype"])
    alts = []
    for a in l.get("audioAlts", []):
        u = full(a["audioUrl"]); q = probe.get(u)
        alts.append(dict(label=a.get("label"), status=q["status"] if q else None, size=q["size"] if q else None))
    r["alts"] = alts
    crk = rk
    if rk and rk.endswith("-en"):   # 马太福音系列：主轨是英文原声，中文文字页挂在备选音轨上
        for a in l.get("audioAlts", []):
            if a.get("readingKey"): crk = a["readingKey"]
    derived = False
    if not crk and (l.get("audioUrl") or "").startswith("audio/"):   # 与客户端 transcript.ts keyFor 一致：按音频文件名推导
        crk = urllib.parse.unquote(l["audioUrl"].split("?")[0].split("/")[-1]).rsplit(".", 1)[0]; derived = True
    r["crk"] = crk; r["derived_rk"] = derived
    if crk:
        r["reading"] = reading_stats(crk)
    # 本地译稿目录
    ld = None
    if l.get("audioUrl") and "audio/gty-new/" in l["audioUrl"]:
        stem = l["audioUrl"].split("audio/gty-new/")[1].split("?")[0].rsplit(".", 1)[0]
        ld = stem[4:] if stem.startswith("gty-") else stem
        r["local_dir"] = ld
        r["local"] = local_stats(ld)
    # 语料库匹配：麦克阿瑟按 code，派博按 slug
    cid = None
    if rk and l["speakerName"] == "麦克阿瑟" and rk.startswith("gty-") and not rk.endswith("-en"):
        cid = "mac:" + rk[4:]
    elif rk and l["speakerName"] == "约翰·派博" and l["edition"] == "译本朗读":
        cid = "piper:" + (rk[7:] if rk.startswith("gty-dg-") else rk)
    elif l["edition"] == "官方中文":
        m = re.search(r"ZHS[_-]([0-9A-Za-z]+(?:-[0-9A-Za-z]+)*?)_[0-9a-f]{8,}", l.get("audioUrl") or "")
        if m: cid = "mac:" + m.group(1)
    r["corpus_ids"] = [cid] if cid else []
    if cid:
        c = cor.get(cid); lb = lib.get(cid)
        r["corpus"] = dict(id=cid, in_corpus=bool(c), in_lib=bool(lb), code=c["code"] if c else None,
                           title_en=(c or lb or {}).get("title_en"), scripture=(c or lb or {}).get("scripture"), date=(c or lb or {}).get("date"),
                           en_len=c["en_len"] if c else 0, lib_chars=lb["chars"] if lb else None, has_audio=c["has_audio"] if c else None)
    out.append(r)

(AUD / "master.jsonl").write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in out))
print("lessons", len(out), "with reading", sum(1 for x in out if x.get("reading")), "with local", sum(1 for x in out if x.get("local")), "with corpus", sum(1 for x in out if x["corpus_ids"]))

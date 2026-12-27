#!/usr/bin/env python3
"""把体检发现的「要重配音」的课，交给两台 Windows 用现成的「旧课重做队列」配（Mac 不生成音频）。

不另造轮子：Windows 的 dub-worker.py 本来就会先扫 work/gty-new/queue-redo/（redo 通道），配完把成品传到 item 里
写的 key。这里把 item 的 key 指到暂存区 work/audit-redub/，不直接覆盖线上；Mac 回收后先过自动检查与时长校验，
再用 retranslate-old.py 现成的 swap（备份旧稿 + 整篇替换）、upload（强制上传三件）、publish（刷新目录）上线。
所以线上任何时候不会出现「新字配旧声」或截断音频。

    redub_queue.py publish 1812 1813 ...    # 单段巨行稿按句切成 ≤700 字，发到 redo 队列（追加，不动别人的项）
    redub_queue.py status                   # 队列、完成标记、Windows 心跳
    redub_queue.py collect [--publish]      # 回收配好的 → 校验 → 替换 → 上传 →（可选）发布目录
    redub_queue.py cancel 1812              # 从队列拿掉
"""
import importlib.util, json, os, re, shutil, subprocess, sys, time, urllib.request
from pathlib import Path

ROOT = Path("/Users/you/Desktop/APP/圣经项目/03听到")
STUDIO = ROOT / "配音室"
SC = STUDIO / "scripts"
LIVE = STUDIO / "01youtube/gty-new"
STAGE = STUDIO / "01youtube/gty-audit-redub"  # 不用 gty-retrans：Mac 的 retranslate-old dub 会扫那里并在 Mac 上配音
STATE = ROOT / "讲道语料库/work/audit-2026-12/redub-state.json"
sys.path.insert(0, str(SC))
import r2lib  # noqa: E402

INDEX = "work/gty-new/queue-redo/index.json"
ITEM = "work/gty-new/queue-redo/{code}.json"
DONE = "work/gty-new/redo-done/{code}.json"
SETNAME = "audit-redub"
SEP_ZH = re.compile(r"(?<=[。！？!?”」』])")
SEP_EN = re.compile(r"(?<=[.!?])\s+|(?<=[.!?][\"”’)])\s+")
CPM = 265  # 配音实测每分钟字数（fix_single_row 校准）
CJK = re.compile(r"[一-鿿]")


def log(m): print(f"[{time.strftime('%F %T')}] {m}", flush=True)
def qcode(code): return f"rd-{code}"
def load_state(): return json.loads(STATE.read_text()) if STATE.exists() else {}
def save_state(s):  # 原子写：循环进程同时在读，别让它读到写了一半的文件
    tmp = STATE.with_name(STATE.name + ".tmp"); tmp.write_text(json.dumps(s, ensure_ascii=False, indent=1)); os.replace(tmp, STATE)
def fetch(key): return urllib.request.urlopen(urllib.request.Request(f"{r2lib.PUBLIC}{key}?cb={time.time_ns()}", headers=r2lib.UA), timeout=300).read()


def chunk(sents, limit):
    out, cur = [], ""
    for s in sents:
        if cur and len(cur) + len(s) > limit:
            out.append(cur); cur = ""
        cur += s
    if cur: out.append(cur)
    return out


def resegment(doc, limit=700):
    """整篇一行 → 按句切段；英文按比例同步切。"""
    zh, en = doc["rows"][0]["zh"], doc["rows"][0]["en"]
    zrows = chunk([s for s in SEP_ZH.split(zh) if s], limit)
    esents = [s for s in SEP_EN.split(en) if s.strip()]
    tot = sum(len(z) for z in zrows)
    per = [sum(len(z) for z in zrows[:i + 1]) / tot for i in range(len(zrows))]
    erows, cur, pos = [], "", 0
    for s in esents:
        cur += s + " "; pos += len(s)
        if len(erows) < len(zrows) - 1 and pos / max(1, len(en)) >= per[len(erows)]:
            erows.append(cur.strip()); cur = ""
    erows.append(cur.strip())
    while len(erows) < len(zrows): erows.append("")
    return [{"en": e, "zh": z} for e, z in zip(erows, zrows)]


def index_get():
    try: return json.loads(fetch(INDEX))
    except Exception: return {"items": [], "count": 0}


def index_put(idx):
    idx["count"] = len(idx["items"]); idx["updatedAt"] = time.strftime("%FT%TZ", time.gmtime())
    r2lib.r2_put(INDEX, json.dumps(idx, ensure_ascii=False).encode(), "application/json; charset=utf-8")


def publish(codes):
    st, idx = load_state(), index_get()
    have = {i["code"] for i in idx["items"]}
    for code in codes:
        f = LIVE / code / f"{code}.bilingual.json"
        doc = json.loads(f.read_text(encoding="utf-8"))
        if len(doc["rows"]) == 1:
            rows = resegment(doc)
        elif len(doc["rows"]) > 1 and (doc["meta"].get("audioDuration") or 0) < 0.7 * sum(len(CJK.findall(r.get("zh", ""))) for r in doc["rows"]) / CPM * 60:
            rows = [{"en": r.get("en", ""), "zh": r["zh"]} for r in doc["rows"]]  # 已多段、只是音频短：原样重配
        else:
            log(f"[{code}] 不是截断稿（{len(doc['rows'])} 段，音频够长），跳过"); continue
        nd = json.loads(json.dumps(doc)); nd["rows"] = rows
        for k in ("audioDuration", "introDur"): nd["meta"].pop(k, None)
        chars = sum(len(CJK.findall(r["zh"])) for r in rows)
        sd = STAGE / code; sd.mkdir(parents=True, exist_ok=True)
        (sd / f"{code}.bilingual.json").write_text(json.dumps(nd, ensure_ascii=False, indent=1), encoding="utf-8")
        q = qcode(code)
        r2lib.r2_put(ITEM.format(code=q), json.dumps(nd, ensure_ascii=False).encode(), "application/json; charset=utf-8")
        item = {"code": q, "set": SETNAME, "audioKey": f"work/audit-redub/{code}.m4a", "trKey": f"work/audit-redub/{code}.tr.json",
                "rdKey": f"work/audit-redub/{code}.rd.json", "title": nd["meta"].get("title_zh", "")}
        if q not in have: idx["items"].append(item)
        st[code] = {"queued": time.strftime("%F %T"), "chars": chars, "rows": len(rows), "expect_min": round(chars / CPM, 1), "old_dur": doc["meta"].get("audioDuration")}
        log(f"[{code}] {len(rows)} 段 / {chars} 字，预计 {chars / CPM:.0f} 分钟（旧音频 {doc['meta'].get('audioDuration')} 秒）→ 已入队 {q}")
    index_put(idx); save_state(st)


def status():
    st, idx = load_state(), index_get()
    print("redo 队列共", len(idx["items"]), "项；本批：", len(st))
    for code, v in st.items():
        done = r2lib.public_exists(DONE.format(code=qcode(code)))
        print(f"  {code}: {'已配好待回收' if done else '排队/在配'}  预计 {v['expect_min']} 分钟  {v.get('collected', '')}")
    for n in ("win-a", "win-b"):
        try: d = json.loads(fetch(f"work/gty-new/status/{n}.json")); print(" ", n, d["host"], d["state"], d.get("current"), d["updated_at"], (d.get("last_error") or "")[:60])
        except Exception as e: print(" ", n, "读不到", e)


def lib(name, file):
    spec = importlib.util.spec_from_file_location(name, SC / file); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m


def probe(p):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)], capture_output=True, text=True)
    return float(r.stdout.strip() or 0)


def collect(do_publish):
    st = load_state(); ro = lib("ro", "retranslate-old.py"); tl = lib("tl", "translate-local.py"); ro.STAGE = STAGE; n = 0
    for code, v in st.items():
        if v.get("collected"): continue
        q = qcode(code)
        if not r2lib.public_exists(DONE.format(code=q)): continue
        try:
            doc = json.loads(fetch(DONE.format(code=q))); m4a = fetch(v_key := f"work/audit-redub/{code}.m4a")
            sd = STAGE / code; sd.mkdir(parents=True, exist_ok=True)
            (sd / f"{code}.m4a").write_bytes(m4a)
            real, claimed = probe(sd / f"{code}.m4a"), doc["meta"].get("audioDuration") or 0
            expect = v["chars"] / CPM * 60
            if not claimed or abs(real - claimed) > 0.03 * claimed + 3:
                raise RuntimeError(f"音频实际 {real:.0f}s 与时间轴 {claimed}s 对不上（疑似截断）")
            if not (0.75 * expect <= real <= 1.45 * expect):
                raise RuntimeError(f"音频 {real/60:.0f} 分钟，按字数应约 {expect/60:.0f} 分钟（0.75~1.45 倍之外）")
            doc["meta"]["ver"] = "r" + time.strftime("%m%d%H%M"); doc["meta"]["redub_audit"] = time.strftime("%F %T")
            (sd / f"{code}.bilingual.json").write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
            ro.swap(code, tl)  # 译稿/标题/时间轴 + check-translation 把关；旧稿挪到 素材备份待移，不删
            if not ro.upload(code):
                raise RuntimeError("上传失败（已替换本地，重跑 upload-gty-new.py --only %s --force）" % code)
            v["collected"] = time.strftime("%F %T"); v["new_min"] = round(real / 60, 1); save_state(st); n += 1
            log(f"[{code}] 已替换上线：{real/60:.1f} 分钟（预计 {expect/60:.0f}）")
        except Exception as e:  # noqa: BLE001
            log(f"[{code}] 回收没通过，线上保持原样：{e}")
    if n and do_publish: ro.publish(n)
    log(f"回收 {n} 篇")


# ---------------- 马太福音中文配音（O-239）：audio/matthew/matt-NNN.m4a ----------------
MATT = STUDIO / "01youtube/study_matthew"
MSTAGE = STUDIO / "01youtube/gty-audit-redub-matt"
CATALOG = ROOT / "讲道语料库/work/audit-2026-12/catalog-zh.json"
BACKUP = ROOT / "讲道语料库/work/backup/sermon-audit-2026-12/matt-live"
REF_TAIL = re.compile(r"[（(]\s*\d+[:：][^（）()]*节\s*[）)]\s*$")


def matt_titles():
    """线上目录里有「中文配音」备选音轨的马太课：{matt-NNN: 标题}。用线上最新目录，不用旧快照。"""
    cat = json.loads(urllib.request.urlopen(urllib.request.Request("https://td.askbible.me/data/v2/catalog-zh.json", headers=r2lib.UA), timeout=120).read())
    out = {}
    def walk(o):
        if isinstance(o, dict):
            for a in o.get("audioAlts") or []:
                m = re.search(r"audio/matthew/(matt-\d+)\.m4a", a.get("audioUrl") or "")
                if m: out[m.group(1)] = REF_TAIL.sub("", (o.get("displayLabel") or o.get("title") or "")).strip()
            for v in o.values(): walk(v)
        elif isinstance(o, list):
            for v in o: walk(v)
    walk(cat)
    return out


def matt_doc(code, title):
    rows = json.loads((MATT / f"{code}.bilingual.json").read_text(encoding="utf-8"))
    out = []
    for i, r in enumerate(rows):  # 「抱歉…更正如下」那行和它前面被更正的那行（matt-200）一起丢，后一行就是更正后的整句
        if re.search(r"更正如下|抱歉，第\d+句", r.get("zh") or "") or (i + 1 < len(rows) and re.search(r"更正如下|抱歉，第\d+句", rows[i + 1].get("zh") or "")):
            continue
        z = re.sub(r"\*\*|^#+\s*", "", (r.get("zh") or "")).strip()
        if z: out.append({"en": (r.get("en") or "").strip(), "zh": z})
    return {"meta": {"title_zh": title, "speaker_zh": "约翰·麦克阿瑟", "title_en": code, "code": code, "series": "马太福音"}, "rows": out}


def publish_matt(n, only=None):
    st, idx = load_state(), index_get(); have = {i["code"] for i in idx["items"]}
    titles = matt_titles(); todo = [c for c in sorted(titles) if f"matt:{c}" not in st and (not only or c in only)]
    live = set(r2lib.r2_list("audio/matthew/"))
    todo = [c for c in todo if f"audio/matthew/{c}.m4a" not in live][:n]
    for code in todo:
        doc = matt_doc(code, titles[code]); chars = sum(len(CJK.findall(r["zh"])) for r in doc["rows"])
        if chars < 3000: log(f"[{code}] 中文只有 {chars} 字，跳过"); continue
        q = f"rdm-{code}"
        r2lib.r2_put(ITEM.format(code=q), json.dumps(doc, ensure_ascii=False).encode(), "application/json; charset=utf-8")
        if q not in have:
            idx["items"].append({"code": q, "set": SETNAME, "audioKey": f"work/audit-redub/{code}.m4a", "trKey": f"work/audit-redub/{code}.tr.json",
                                 "rdKey": f"work/audit-redub/{code}.rd.json", "title": titles[code]})
        st[f"matt:{code}"] = {"kind": "matt", "code": code, "queued": time.strftime("%F %T"), "chars": chars, "rows": len(doc["rows"]), "expect_min": round(chars / CPM, 1)}
        log(f"[{code}] {titles[code]}：{len(doc['rows'])} 段 / {chars} 字，预计 {chars / CPM:.0f} 分钟 → 入队 {q}")
    index_put(idx); save_state(st)


def collect_matt():
    st = load_state(); got = []
    for key, v in st.items():
        if v.get("kind") != "matt" or v.get("collected"): continue
        code = v["code"]; q = f"rdm-{code}"
        if not r2lib.public_exists(DONE.format(code=q)): continue
        try:
            doc = json.loads(fetch(DONE.format(code=q))); m4a = fetch(f"work/audit-redub/{code}.m4a")
            tr = fetch(f"work/audit-redub/{code}.tr.json"); rd = fetch(f"work/audit-redub/{code}.rd.json")
            MSTAGE.mkdir(parents=True, exist_ok=True); f = MSTAGE / f"{code}.m4a"; f.write_bytes(m4a)
            real, claimed = probe(f), doc["meta"].get("audioDuration") or 0; expect = v["chars"] / CPM * 60
            if not claimed or abs(real - claimed) > 0.03 * claimed + 3: raise RuntimeError(f"音频实际 {real:.0f}s 与时间轴 {claimed}s 对不上（疑似截断）")
            if not (0.75 * expect <= real <= 1.45 * expect): raise RuntimeError(f"音频 {real/60:.0f} 分钟，按字数应约 {expect/60:.0f} 分钟（0.75~1.45 倍之外）")
            if len(json.loads(rd).get("paras", [])) < 5: raise RuntimeError("文字页段落太少")
            BACKUP.mkdir(parents=True, exist_ok=True)
            for k in (f"transcripts/{code}.json", f"reading/{code}.json"):  # 旧文字页（英文音频时间轴）先备份，不删
                b = BACKUP / k.replace("/", "_")
                if not b.exists(): b.write_bytes(fetch(k))
            r2lib.r2_put(f"transcripts/{code}.json", tr, "application/json; charset=utf-8")
            r2lib.r2_put(f"reading/{code}.json", rd, "application/json; charset=utf-8")
            r2lib.r2_put(f"audio/matthew/{code}.m4a", m4a, "audio/mp4")
            v["collected"] = time.strftime("%F %T"); v["dur"] = round(real, 1); save_state(st); got.append(code)
            DUR = SC / "data" / "matthew-dur.json"; dd = json.loads(DUR.read_text()) if DUR.exists() else {}
            dd[code] = round(real); DUR.write_text(json.dumps(dd, ensure_ascii=False, indent=1))
            log(f"[{code}] 已上线：{real/60:.1f} 分钟（预计 {expect/60:.0f}）")
        except Exception as e:  # noqa: BLE001
            log(f"[{code}] 回收没通过，线上保持原样：{e}")
    return got


if __name__ == "__main__":
    cmd, args = sys.argv[1], [a for a in sys.argv[2:] if not a.startswith("--")]
    if cmd == "publish": publish(args)
    elif cmd == "publish-matt": publish_matt(int(args[0]) if args else 20, set(args[1:]) or None)
    elif cmd == "collect-matt": collect_matt()
    elif cmd == "catalog-matt":  # 把已回收课的时长写进目录并发布（build-matthew-zh-book 读 data/matthew-dur.json）
        subprocess.run([sys.executable, str(SC / "build-matthew-zh-book.py")], cwd=STUDIO, check=True)
        ok = lib("ro", "retranslate-old.py").publish(int(args[0]) if args else 20); print("PUBLISH_OK", ok); sys.exit(0 if ok else 1)
    elif cmd == "status": status()
    elif cmd == "collect": collect("--publish" in sys.argv)
    elif cmd == "cancel":
        idx = index_get(); idx["items"] = [i for i in idx["items"] if i["code"] not in {qcode(c) for c in args}]; index_put(idx)

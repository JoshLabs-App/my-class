#!/usr/bin/env python3
"""讲道体检：读 master.jsonl（audit_build.py 的输出）逐篇判定 A/B/C/D，写 findings.json 和汇总。只读。
用法: audit_report.py AUDITDIR"""
import json, re, sys, collections, statistics, sqlite3
from pathlib import Path
AUD = Path(sys.argv[1])
ROOT = Path("/Users/you/Desktop/APP/圣经项目/03听到")
M = [json.loads(l) for l in (AUD / "master.jsonl").read_text().splitlines()]
probe = {}
for ln in (AUD / "probe.jsonl").read_text().splitlines():
    try: d = json.loads(ln); probe[d["url"]] = d
    except Exception: pass

# 明确的模型说明语 / 提示词残渣（收紧：不含「好的，我」「无法翻译」这类正常中文）
LEAK = re.compile(r"(按规则\s*\d|规则\s*\d+\s*应|现更正|更正如下|修正后的?译文|翻译如下|译者注|（译者|【译者|（编者注|【编者注|（编注|"
                  r"（注：(?:以上|原文|此处|译文)|以下是.{0,10}(?:译文|翻译)|我会以中文转述|转述其大意|作为(?:一个)?(?:AI|人工智能|语言模型)|"
                  r"Let me|The user wants|Translation:|</?think>|\bprompt\b|系统提示|提示词|\*\*[^*\n]{1,40}\*\*|^#{1,4} |```)", re.M)
EN_RUN = re.compile(r"(?:[A-Za-z][A-Za-z'’\-]*[ ,;]+){6,}[A-Za-z]")
CJKR = re.compile(r"[一-鿿]")

def audio_size_rate(m):
    p = m.get("audio_probe")
    if not p or not p.get("size") or not m.get("dur"): return None
    return p["size"] / m["dur"]   # 字节/秒

# ---------- 逐篇判定 ----------
for m in M:
    m["flags"] = []
    sp, ed = m["speaker"], m["edition"]
    rd = m.get("reading"); lo = m.get("local")
    m["kind"] = ("dub" if m.get("rk") and ed in ("中文配音", "译本朗读") else
                 "official_zh" if ed == "官方中文" else "zh_native" if ed == "中文原声" else
                 "notes" if ed == "笔记朗读" else "other")
    # C 音频
    p = m.get("audio_probe")
    if m.get("audio") is None: m["flags"].append("C:无音频地址")
    elif p is None: m["flags"].append("C:音频未探")
    elif p["status"] not in (200, 206): m["flags"].append(f"C:音频{p['status']}")
    elif p["size"] and p["size"] < 20000: m["flags"].append("C:音频过小")
    for a in m.get("alts", []):
        if a["status"] not in (200, 206, None): m["flags"].append(f"C:备选音轨{a['label']}{a['status']}")
    # C 文字页
    if m.get("crk"):
        if rd is None: m["flags"].append("B:无文字页(404)" if m.get("derived_rk") else "C:文字页打不开")
        elif "err" in rd: m["flags"].append("C:文字页JSON坏")
        elif rd["paras"] == 0: m["flags"].append("B:文字页无段落")
    # B 中文质量
    if rd and "paras" in rd and rd["paras"]:
        if rd["cjk"] < 300: m["flags"].append("B:中文过短")
        if rd["fffd"]: m["flags"].append("B:乱码")
        if rd["leak"]: m["flags"].append("B:模型说明语/残渣")
        if rd["bigen"]: m["flags"].append("B:残留英文大段")
        if not rd["mono"]: m["flags"].append("B:时间轴乱序")
        if rd["dur"] and m.get("dur") and abs(rd["dur"] - m["dur"]) > 3: m["flags"].append("D:文字页时长与音频目录不符")
        if rd["lastS"] is not None and rd["dur"] and rd["lastS"] > rd["dur"] + 2: m["flags"].append("B:文字页时间超出音频")
        # 与官方英文稿比例
        c = m.get("corpus")
        if c:
            en = c.get("lib_chars") or c.get("en_len") or 0
            if en > 3000:
                r = rd["cjk"] / en; m["ratio_en"] = round(r, 3)
                if r < 0.17: m["flags"].append("B:中文比英文稿偏短(漏段/截断)")
                elif r > 0.45: m["flags"].append("B:中文比英文稿偏长")
        if lo and "rows" in lo and lo["zh"]:
            r2 = rd["cjk"] / lo["zh"]; m["ratio_local"] = round(r2, 3)
            if r2 < 0.93: m["flags"].append("B:线上中文少于本地译稿")
            if r2 > 1.08: m["flags"].append("B:线上中文多于本地译稿")
        # 语速：汉字/分钟，抓音频错配/截断
        if rd["dur"] and rd["dur"] > 120 and not rd.get("english"):
            rate = rd["cjk"] / (rd["dur"] / 60); m["cpm"] = round(rate)
    if lo and "rows" in lo:
        if lo["empty"]: m["flags"].append("B:本地译稿有空段")
        if lo["short_rows"]: m["flags"].append("B:本地译稿有偏短段")
        if lo["leak"]: m["flags"].append("B:本地译稿模型说明语(待复核)")

# ---------- 重复 / 错配（D） ----------
by_hash = collections.defaultdict(list)
for m in M:
    rd = m.get("reading")
    if rd and rd.get("paras", 0) >= 3 and rd.get("hash"): by_hash[rd["hash"]].append(m)
for h, ms in by_hash.items():
    if len(ms) > 1:
        for m in ms: m["flags"].append("D:中文正文与他篇完全相同")
by_corp = collections.defaultdict(list)
for m in M:
    if m.get("corpus_ids") and m["kind"] in ("dub", "official_zh"): by_corp[(m["kind"], m["corpus_ids"][0])].append(m)
for k, ms in by_corp.items():
    if len(ms) > 1:
        for m in ms: m["flags"].append("D:同一篇英文稿对应多条线上课")
by_title = collections.defaultdict(list)
for m in M:
    if m["kind"] in ("dub", "zh_native", "official_zh"): by_title[(m["speaker"], m["book"], m["title"], m.get("day"))].append(m)
for k, ms in by_title.items():
    if len(ms) > 1:
        for m in ms: m["flags"].append("D:同讲员同标题同日期重复")
# 语速离群：dub 的 cpm 分布
cpms = [m["cpm"] for m in M if m.get("cpm") and m["kind"] == "dub"]
cpm_other = collections.defaultdict(list)
for m in M:
    if m.get("cpm") and m["kind"] != "dub": cpm_other[(m["speaker"], m["edition"])].append(m["cpm"])
print("cpm 其它类别", {k: (len(v), round(statistics.median(v))) for k, v in cpm_other.items()})
if cpms:
    q = statistics.quantiles(cpms, n=100)
    lo_c, hi_c = q[0] * 0.75, q[98] * 1.25
    for m in M:
        if m.get("cpm") and m["kind"] == "dub" and (m["cpm"] < lo_c or m["cpm"] > hi_c): m["flags"].append("D:语速离群(音频可能错配或截断)")
    print("cpm quantiles", [round(x) for x in q[::10]], "bounds", round(lo_c), round(hi_c))
# 音频码率离群（截断/错配）
rates = [(audio_size_rate(m), m) for m in M if m["kind"] == "dub" and audio_size_rate(m)]
if rates:
    vals = [r for r, _ in rates]; qq = statistics.quantiles(vals, n=100)
    print("bytes/sec quantiles", [round(x) for x in qq[::10]])
    for r, m in rates:
        if r < qq[0] * 0.7 or r > qq[98] * 1.3: m["flags"].append("C:音频大小与时长不符(可能截断)")

(AUD / "findings.json").write_text(json.dumps(M, ensure_ascii=False))
cnt = collections.Counter(f.split(":")[0] + ":" + f.split(":", 1)[1] for m in M for f in set(m["flags"]))
for k, v in sorted(cnt.items(), key=lambda x: (x[0][0], -x[1])): print(v, k)
print("lessons with any flag", sum(1 for m in M if m["flags"]), "of", len(M))

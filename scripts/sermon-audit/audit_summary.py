#!/usr/bin/env python3
"""讲道体检：汇总 findings.json + 语料库，输出 A/B/C/D 分类数量 summary.json 和打印表。只读。
用法: audit_summary.py AUDITDIR [OUT.json]"""
import json, re, sys, sqlite3, collections
from pathlib import Path
AUD = Path(sys.argv[1]); OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else AUD / "summary.json"
ROOT = Path("/Users/you/Desktop/APP/圣经项目/03听到/讲道语料库")
M = json.loads((AUD / "findings.json").read_text())

def kind(m):
    a = m.get("audio") or ""; rk = m.get("rk") or ""
    if "audio/macarthur/john-" in a: return "麦克阿瑟·约翰福音中文稿"
    if rk.startswith("matt-"): return "麦克阿瑟·马太福音系列"
    if m["edition"] == "官方中文": return "麦克阿瑟·官方中文音频"
    if m["edition"] == "笔记朗读": return "听道笔记朗读(麦/派)"
    if m["speaker"] == "高路": return "高路（中文原声）"
    if m["speaker"] == "寇绍涵": return "寇绍涵（中文原声）"
    if m["speaker"] == "约翰·派博": return "派博·译本朗读"
    if "audio/gty/strange_fire" in a: return "凡火特会整场配音"
    if "audio/hope/" in a: return "希望圣经教会配音"
    if m["speaker"] in ("麦克阿瑟", "约翰·麦克阿瑟"): return "麦克阿瑟·讲道译本配音"
    return "其它"
for m in M: m["k"] = kind(m)

def bflag(m): return [f for f in m["flags"] if f.startswith("B:") and "待复核" not in f]
rows = collections.OrderedDict()
for m in M:
    r = rows.setdefault(m["k"], collections.Counter())
    r["课数"] += 1
    rd = m.get("reading")
    has_text = bool(rd and "paras" in rd and rd["paras"] and rd["cjk"] >= 300) or bool(m.get("note"))
    r["B有中文可读"] += has_text
    if has_text and not bflag(m): r["B中文正常"] += 1
    p = m.get("audio_probe"); ok_audio = bool(p and p["status"] in (200, 206)) 
    r["C主音频可开"] += ok_audio
    if m.get("crk") or m.get("note"): r["C有文字页地址"] += 1
    r["C文字页可开"] += bool(rd and "paras" in rd) or bool(m.get("note"))
    r["C备选音轨失效"] += any(f.startswith("C:备选音轨") for f in m["flags"])
    r["D有疑点"] += any(f.startswith("D:") for f in m["flags"])
    r["B有问题"] += bool(bflag(m))
tot = collections.Counter()
for k, r in rows.items(): tot.update(r)
fl = collections.Counter(f for m in M for f in set(m["flags"]))
res = dict(rows={k: dict(v) for k, v in rows.items()}, total=dict(tot), flags=dict(fl), lessons=len(M))
OUT.write_text(json.dumps(res, ensure_ascii=False, indent=1))
cols = ["课数", "B有中文可读", "B中文正常", "B有问题", "C主音频可开", "C文字页可开", "C备选音轨失效", "D有疑点"]
print("|类别|" + "|".join(cols) + "|"); print("|---|" + "---|" * len(cols))
for k, r in rows.items(): print(f"|{k}|" + "|".join(str(r[c]) for c in cols) + "|")
print("|合计|" + "|".join(str(tot[c]) for c in cols) + "|")
print(json.dumps(fl, ensure_ascii=False, indent=0))

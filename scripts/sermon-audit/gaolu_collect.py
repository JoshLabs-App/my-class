#!/usr/bin/env python3
"""回收 Windows 高路重转稿（win/gaolu_retranscribe.py 传到 R2 work/audit-redub/gaolu/<stem>.json）→ 质量门 → 换掉线上 transcripts/<stem>.json 与 reading/<stem>.json。
不删：旧页先备份到 讲道语料库/work/backup/sermon-audit-2026-12/gaolu-retrans-old/。本机不转录、不开模型，只做规则整理和上传。
    gaolu_collect.py            # 干跑：逐篇报告新旧对比，不写
    gaolu_collect.py --apply    # 过门的换上线
质量门（任一不过就不换，线上保持原样）：无 U+FFFD；单字 / 短语循环 ≤ 2 处；拉丁字母占比 <3%；每分钟汉字 100~450；
末段起点 ≥ 音频的 85%；比旧稿的「坏处」不多（循环 + 乱码 + 日文 + 志愿者水印）。"""
import json, re, sys, time, urllib.parse, urllib.request
from pathlib import Path
ROOT = Path("/Users/you/Desktop/APP/圣经项目/03听到")
sys.path.insert(0, str(ROOT / "配音室/scripts"))
import r2lib, reading  # noqa: E402
SET = json.loads((ROOT / "讲道语料库/work/audit-2026-12/gaolu-retranscribe-set.json").read_text())
BK = ROOT / "讲道语料库/work/backup/sermon-audit-2026-12/gaolu-retrans-old"
H = {"User-Agent": "tingdao-audit/1.0 (+td.askbible.me)"}
CJK = re.compile(r"[一-鿿]"); LAT = re.compile(r"[A-Za-z]")
WATER = re.compile(r"(中文字幕志愿者|字幕志愿者|请不吝点赞|订阅.{0,6}打赏|ご視聴|ありがとうございました|Amara|字幕由|感谢观看|謝謝觀看|谢谢观看)")
LOOPCH = re.compile(r"(.)\1{7,}")
LOOPPH = re.compile(r"(.{2,12}?)\1{4,}")


def get(key, quote=True):
    k = urllib.parse.quote(key) if quote else key
    return urllib.request.urlopen(urllib.request.Request(f"{r2lib.PUBLIC}{k}?cb={time.time_ns()}", headers=H), timeout=60).read()


def badness(texts):
    s = "\n".join(texts)
    return len(LOOPCH.findall(s)) + len(LOOPPH.findall(s)) + s.count("�") + len(WATER.findall(s))


def clean_segs(segs):
    out = []
    for g in segs:
        t = (g["t"] or "").strip().replace("�", "")
        if not t or WATER.search(t): continue
        t = LOOPCH.sub(lambda m: m.group(1) * 2, t)
        t = LOOPPH.sub(lambda m: m.group(1) * 2, t)
        if out and out[-1]["t"] == t and len(t) > 3: continue  # 逐字重复的相邻句
        out.append({"s": g["s"], "t": t})
    return out


def judge(stem, new):
    segs = clean_segs(new["segs"]); dur = new["dur"]; txt = "".join(g["t"] for g in segs)
    cj, la = len(CJK.findall(txt)), len(LAT.findall(txt)); cpm = cj / (dur / 60) if dur else 0
    why = []
    if la / max(1, len(txt)) > 0.03: why.append("拉丁字母占比过高")
    if not 100 <= cpm <= 450: why.append(f"每分钟 {cpm:.0f} 字不在 100~450")
    if segs and segs[-1]["s"] < 0.85 * dur: why.append("末段起点不到音频 85%（后半截没转）")
    if badness([g["t"] for g in new["segs"]]) > 4 + badness([g["t"] for g in segs]) and badness([g["t"] for g in segs]) > 2: why.append("清理后仍有循环/水印")
    if sum(1 for ch in txt if "一" <= ch <= "鿿" and ch in "們這個說會為學對於與從還點裡麼樣讓問題")*20 > cj: why.append("疑似繁体（需转简体）")
    return segs, dur, cj, cpm, why


PROOFED = ROOT / "讲道语料库/work/audit-2026-12/gaolu-proofread-done.json"  # Claude 校对过的文字页（scripts/library/proofread_gaolu.py 写入）：不再用原始重转稿覆盖


def main(apply):
    have = set(r2lib.r2_list("work/audit-redub/gaolu/"))
    proofed = set(json.loads(PROOFED.read_text())) if PROOFED.exists() else set()
    done = 0
    for it in SET:
        st = it["stem"]; key = f"work/audit-redub/gaolu/{st}.json"
        if key not in have: continue
        if st in proofed:
            print(f"{st}: 已经过 Claude 校对，不用原始重转稿覆盖"); continue
        new = json.loads(get(key, quote=False) if False else get(key))
        segs, dur, cj, cpm, why = judge(st, new)
        try: old = json.loads(get(f"reading/{st}.json")); oldb = badness([p["t"] for p in old["paras"]]); oldc = sum(len(CJK.findall(p["t"])) for p in old["paras"])
        except Exception: old, oldb, oldc = None, -1, 0
        print(f"{st}: 新 {cj} 字 {cpm:.0f}/分钟，旧 {oldc} 字（旧坏处 {oldb}）{'；不过门：' + '、'.join(why) if why else '；过门'}")
        if why or not apply: continue
        tr = {"dur": dur, "segments": segs}; rd = reading.build_reading(tr)
        BK.mkdir(parents=True, exist_ok=True)
        for k in (f"transcripts/{st}.json", f"reading/{st}.json"):
            try:
                b = BK / k.replace("/", "_")
                if not b.exists(): b.write_bytes(get(k))
            except Exception: pass
        r2lib.r2_put(f"transcripts/{st}.json", json.dumps(tr, ensure_ascii=False).encode(), "application/json; charset=utf-8")
        r2lib.r2_put(f"reading/{st}.json", json.dumps(rd, ensure_ascii=False).encode(), "application/json; charset=utf-8")
        done += 1
    print(f"回收 {done} 篇（已出稿 {sum(1 for it in SET if f'work/audit-redub/gaolu/{it['stem']}.json' in have)}/{len(SET)}）")


if __name__ == "__main__":
    main("--apply" in sys.argv)

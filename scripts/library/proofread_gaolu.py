#!/usr/bin/env python3
"""高路语音转写校对（Claude Sonnet）：不重转录，只改转写错误；原文备份，校对稿过检查后再上传 / 写入。

  python3 scripts/library/proofread_gaolu.py --sel /tmp/gaolu-sel.json --workers 2          # 生成校对稿（不上线）
  python3 scripts/library/proofread_gaolu.py --sel ... --apply                                  # 备份后上传 R2 文字页 + 写本地转写稿

选定清单 JSON：[{key, crk, book, title, short}]。key = 语料库 id 后缀（gaolu:<key>），crk = R2 文字页 key（reading/<crk>.json）。
线上文字页（用户看到的）是校对对象；本地 sources/gaolu/transcripts/<key>.txt 是资源库的原文来源，校对后用同一份文字覆盖（旧稿备份）。
只改明显错误：同音 / 近音错字、专名、断句标点、whisper 幻觉（重复口号、日韩俄字符、无意义重复）；不增删内容、不改写、不总结。
"""
from __future__ import annotations

import argparse
import difflib
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

WORK = CORPUS_ROOT / "work/proofread-gaolu"
BACKUP = CORPUS_ROOT / "work/backup/claude-window-2026-12/gaolu-proofread"
TX = GAOLU_TX
LOG = CORPUS_ROOT / "work/logs/proofread-gaolu.log"
SCHEMA_OUT = {"type": "object", "properties": {"paras": {"type": "array", "items": {"type": "string"}}}, "required": ["paras"]}
BATCH_CHARS = 3200
HALLU = re.compile(r"[぀-ヿ가-힯Ѐ-ӿ]")


def log(m):
    LOG.parent.mkdir(parents=True, exist_ok=True)
    line = f"{now()} {m}"
    print(line, flush=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")


def fetch_reading(crk: str) -> dict:
    url = "https://td-audio.askbible.me/reading/" + urllib.parse.quote(crk) + ".json"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 tingdao-proofread"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def make_batches(paras):
    out, cur, n = [], [], 0
    for i, p in enumerate(paras):
        cur.append(i)
        n += len(p["t"])
        if n >= BATCH_CHARS:
            out.append(cur)
            cur, n = [], 0
    if cur:
        out.append(cur)
    return out


def prompt_for(lesson, paras, idxs):
    prev = paras[idxs[0] - 1]["t"][-160:] if idxs[0] > 0 else ""
    nxt = paras[idxs[-1] + 1]["t"][:160] if idxs[-1] + 1 < len(paras) else ""
    body = "\n".join(f"[{k}] {paras[i]['t']}" for k, i in enumerate(idxs, 1))
    return f"""你是中文讲道转写的校对员。下面是华人教会圣经教师高路牧师主日学讲道（课程：{lesson['book']}，{lesson['title']}）的语音自动转写（whisper），分成 {len(idxs)} 段，每段以 [序号] 开头。
转写有这些毛病：同音 / 近音错字（例：“佛人”应为“仆人”）、圣经人名地名书卷和神学术语写错、断句和标点不当、whisper 幻觉（反复出现的口号如“请不吝点赞订阅转发”、日文 / 韩文 / 俄文字符、无意义的重复片段）。
请逐段校对，规则：
1. 只改明显的错误；结合上下文和圣经知识判断，拿不准就不改。
2. 不增加内容、不删减意思、不改写句子、不总结、不润色；口语的语气和用词保留。
3. 幻觉内容（与讲道无关的重复口号、外文乱码、同一短语连续重复）直接删掉；整段都是幻觉就输出空字符串。
4. 保持简体中文；圣经专名用中文和合本通行写法（如：哥林多、帖撒罗尼迦、以弗所、彼得、巴拿巴）。
5. 输出 JSON：{{"paras": [...]}}，数组恰好 {len(idxs)} 项，顺序与输入一致，每项只含校对后的该段文字（不要带序号）。
上文末尾（只供参考，不要输出）：{prev}
下文开头（只供参考，不要输出）：{nxt}

待校对：
{body}"""


KANA_RUN = re.compile(r"[\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff][\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff。！？、，\s]*")


def post_clean(t: str) -> str:
    """校对后的确定性清理：日韩俄字符整串删掉（含夹在里面的标点），连续 3 个以上的感叹号收成一个句号。"""
    t = KANA_RUN.sub("", t)
    t = re.sub(r"[！？。]{3,}", "。", t)
    t = re.sub(r"(?<![A-Za-z])([A-Za-z][A-Za-z']*)(?:\s+\1){5,}(?![A-Za-z])", "", t)  # 英文词连续重复 6 次以上（whisper 幻觉）
    return t.strip()


def check_para(orig: str, new: str):
    """返回 (采用的文字, 状态)。新文字改动过大就退回原文。"""
    if new == orig:
        return orig, "same"
    if not new.strip():
        return "", "dropped" if (HALLU.search(orig) or len(orig) < 400 or len(set(orig)) < 40) else "rejected"
    ratio = difflib.SequenceMatcher(None, orig, new, autojunk=False).quick_ratio()
    if len(new) < len(orig) * 0.6 or len(new) > len(orig) * 1.15 or ratio < 0.75:
        return orig, "rejected"
    return new, "fixed"


def proof_lesson(lesson, args):
    key, crk = lesson["key"], lesson["crk"]
    out_dir = WORK / key
    out_dir.mkdir(parents=True, exist_ok=True)
    if (out_dir / "proofread.json").exists() and not args.force:
        return key, json.loads((out_dir / "stats.json").read_text())
    d = fetch_reading(crk)
    (out_dir / "original.reading.json").write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    paras = d["paras"]
    res = [None] * len(paras)
    st = {"paras": len(paras), "same": 0, "fixed": 0, "dropped": 0, "rejected": 0, "chars_before": sum(len(p["t"]) for p in paras)}
    for idxs in make_batches(paras):
        err = None
        for attempt in range(3):
            try:
                so, _ = claude_json(prompt_for(lesson, paras, idxs), SCHEMA_OUT, model=args.model, effort=args.effort, timeout=900)
                got = so["paras"]
                if len(got) != len(idxs):
                    raise RuntimeError(f"段数不符 {len(got)}!={len(idxs)}")
                break
            except RateLimit:
                raise
            except Exception as e:  # noqa: BLE001
                err = e
                got = None
        if got is None:
            raise RuntimeError(f"{key} 批 {idxs[0]}-{idxs[-1]} 失败: {err}")
        for i, new in zip(idxs, got):
            txt, status = check_para(paras[i]["t"], new.strip())
            res[i] = post_clean(txt)
            st[status] += 1
    out_paras = []
    for p, t in zip(paras, res):
        if t:
            q = dict(p)
            q["t"] = t
            out_paras.append(q)
    nd = dict(d)
    nd["paras"] = out_paras
    st["chars_after"] = sum(len(p["t"]) for p in out_paras)
    (out_dir / "proofread.json").write_text(json.dumps(nd, ensure_ascii=False), encoding="utf-8")
    (out_dir / "stats.json").write_text(json.dumps(st, ensure_ascii=False), encoding="utf-8")
    # 对照表，方便抽查
    diffs = []
    for p, t in zip(paras, res):
        if t != p["t"]:
            sm = difflib.SequenceMatcher(None, p["t"], t, autojunk=False)
            for op, a1, a2, b1, b2 in sm.get_opcodes():
                if op != "equal":
                    diffs.append(f"{p['t'][max(0,a1-6):a1]}[{p['t'][a1:a2]} -> {t[b1:b2]}]{p['t'][a2:a2+6]}")
    (out_dir / "diff.txt").write_text("\n".join(diffs), encoding="utf-8")
    log(f"OK {lesson['short']} {key} {st}")
    return key, st


R2_API = "https://api.cloudflare.com/client/v4/accounts/YOUR_CLOUDFLARE_ACCOUNT_ID/r2/buckets/myclass-audio/objects"


def put_reading(crk: str, data: bytes):
    """上传到 R2 桶 myclass-audio 的 reading/<crk>.json（和 fix_gaolu_reading.py 同一做法；令牌读 ~/.config/cloudflare/token）。"""
    token = (Path.home() / ".config/cloudflare/token").read_text().strip()
    req = urllib.request.Request(f"{R2_API}/reading/{urllib.parse.quote(crk)}.json", data=data, method="PUT",
                                 headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json; charset=utf-8"})
    last = None
    for i in range(6):  # 偶发 No route to host 等网络错误：等一会儿再试
        try:
            urllib.request.urlopen(req, timeout=120).read()
            return
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(20 * (i + 1))
    raise last


def header(lesson):
    return f"# {lesson['book']} · {lesson['title']}\n书卷：{lesson['book']}\n听道链接：https://td.askbible.me/{lesson['short']}\n\n"


def apply_lesson(lesson):
    key, crk = lesson["key"], lesson["crk"]
    out_dir = WORK / key
    new = json.loads((out_dir / "proofread.json").read_text(encoding="utf-8"))
    BACKUP.mkdir(parents=True, exist_ok=True)
    orig = out_dir / "original.reading.json"
    bk = BACKUP / f"{key}.reading.json"
    if not bk.exists():
        bk.write_bytes(orig.read_bytes())
    tx = TX / f"{key}.txt"
    if tx.exists() and not (BACKUP / f"{key}.txt").exists():
        (BACKUP / f"{key}.txt").write_bytes(tx.read_bytes())
    body = "\n".join(p["t"] for p in new["paras"])
    old_head = ""
    if tx.exists():
        m = re.match(r"\A(?:#.*\n|书卷：.*\n|听道链接：.*\n)+\n?", tx.read_text(encoding="utf-8", errors="ignore"))
        old_head = m.group(0) if m else ""
    tx.write_text((old_head or header(lesson)) + ("\n" if old_head and not old_head.endswith("\n\n") else "") + body + "\n", encoding="utf-8")
    tmp = out_dir / "upload.json"
    tmp.write_text(json.dumps(new, ensure_ascii=False), encoding="utf-8")
    put_reading(crk, tmp.read_bytes())
    mark = CORPUS_ROOT / "work/audit-2026-12/gaolu-proofread-done.json"  # 重转回收（gaolu_collect.py）据此不覆盖校对稿
    done = set(json.loads(mark.read_text())) if mark.exists() else set()
    if crk not in done:
        mark.write_text(json.dumps(sorted(done | {crk}), ensure_ascii=False), encoding="utf-8")
    log(f"APPLY {lesson['short']} {key} 已上传 reading/{crk}.json，本地转写稿已覆盖（备份 {BACKUP.name}）")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sel", required=True)
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--model", default="sonnet")
    ap.add_argument("--effort", default="medium")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    sel = json.loads(Path(a.sel).read_text(encoding="utf-8"))
    if a.limit:
        sel = sel[: a.limit]
    if a.apply:
        for l in sel:
            if (WORK / l["key"] / "proofread.json").exists():
                apply_lesson(l)
        return
    def safe(l):
        try:
            return proof_lesson(l, a)
        except RateLimit as e:
            log(f"RATE-STOP {l['short']} Claude 限额 / 不可用，停下：{str(e)[:120]}")
            raise
        except Exception as e:  # noqa: BLE001
            log(f"FAIL {l['short']} {l['key']}: {str(e)[:200]}")
            return l["key"], None

    with ThreadPoolExecutor(a.workers) as ex:
        res = list(ex.map(safe, sel))
    bad = [k for k, st in res if st is None]
    if bad:
        log(f"本批失败 {len(bad)} 课：{bad}")
        sys.exit(1)


if __name__ == "__main__":
    main()

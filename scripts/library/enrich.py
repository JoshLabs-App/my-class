#!/usr/bin/env python3
"""用 Claude 给每篇讲道做摘要卡 + 段落块要点 + 主题标签 + 争议议题立场（可断点续跑）。

  python3 scripts/library/enrich.py --pilot 6                 # 试跑 6 篇，打印结果不入库对比用 --dry
  python3 scripts/library/enrich.py --workers 3 --model haiku # 正式后台跑；Ctrl-C / 重启后再跑同一条命令即接着做
  python3 scripts/library/enrich.py --status

日志：讲道语料库/work/logs/enrich.log。只用 claude -p（Max 订阅），不用 API 密钥、不走 Vertex、不用千问、不用 WorkBuddy。
Claude 不可用 / 限额时：整个任务明确停下并告警（日志 ALERT-STOP、写 work/logs/enrich-ALERT.txt、退出码 3），不写入任何内容、不记失败；恢复后重跑同一条命令接着做。
"""
from __future__ import annotations

import argparse
import json
import random
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa
from build_chunks import SCHEMA  # noqa

LOG = CORPUS_ROOT / "work/logs/enrich.log"
TOPICS = json.loads((LIB_DATA / "topics.json").read_text(encoding="utf-8"))["topics"]
TOPIC_IDS = {t["id"] for t in TOPICS}
CONTESTED = {t["id"] for t in TOPICS if t["contested"]}

SCHEMA_OUT = {
    "type": "object",
    "properties": {
        "title_zh": {"type": "string"},
        "thesis": {"type": "string"},
        "outline": {"type": "array", "items": {"type": "string"}},
        "key_verses": {"type": "array", "items": {"type": "string"}},
        "main_passage": {"type": "string"},
        "applications": {"type": "array", "items": {"type": "string"}},
        "topics": {"type": "array", "items": {"type": "object", "properties": {
            "id": {"type": "string"}, "level": {"type": "string", "enum": ["core", "major"]}},
            "required": ["id", "level"]}},
        "stances": {"type": "array", "items": {"type": "object", "properties": {
            "topic": {"type": "string"}, "position": {"type": "string"}, "block": {"type": "integer"}},
            "required": ["topic", "position", "block"]}},
        "blocks": {"type": "array", "items": {"type": "object", "properties": {
            "n": {"type": "integer"}, "gist": {"type": "string"},
            "topics": {"type": "array", "items": {"type": "string"}},
            "kw": {"type": "array", "items": {"type": "string"}}},
            "required": ["n", "gist", "topics", "kw"]}},
    },
    "required": ["title_zh", "thesis", "outline", "key_verses", "main_passage", "applications", "topics", "stances", "blocks"],
}


def topic_menu() -> str:
    return "\n".join(f"{t['id']} = {t['zh']}" + ("（争议议题）" if t["contested"] else "") for t in TOPICS)


PROMPT = """你是严谨的福音派神学资料编辑，为「听到」讲道资源库做标注。下面是一篇讲道的全文，已按顺序切成编号段落块 [B1] [B2] …。
请忠实概括这篇讲道本身说了什么，不添加讲员没有说的内容，不替讲员下结论，不评价对错。全部用简体中文（经文书卷名用和合本全称，如「罗马书 8:28-30」）。

讲员：{speaker}；标题：{title}；日期：{date}；官方标注经文：{scripture}

输出 JSON，字段：
- title_zh：中文标题（英文讲道请意译，简短）。
- thesis：核心论点，1-2 句，不超过 120 字。
- outline：讲道要点 3-6 条，每条不超过 40 字，按讲道顺序。
- key_verses：这篇讲道最关键的经文，最多 8 条，如「罗马书 8:28-30」。
- main_passage：这篇讲道主要讲解的那一段经文（一个范围，如「提摩太前书 2:8-15」）；如果是主题式、没有一段主经文，留空字符串。官方标注经文是「Selected Scriptures」或空时尤其要自己判断。
- applications：适用场景 2-4 条，每条不超过 20 字，写成「什么处境的人用得上」（如「面对长期苦难的信徒」「准备婚姻的弟兄」）。
- topics：整篇讲道的主题标签，只能从下面主题表选 id；level=core 表示这篇主要就在讲它，major 表示有一大段实质讨论；只是顺带提到的不要列。宁缺毋滥，通常 1-4 个。
- stances：只针对表中「争议议题」，且讲员在本篇明确表态时，写出他的立场（≤60 字，用讲员自己的立场，不要替他加码），block 填表态所在的块号。没有就给空数组。
- blocks：每个编号块一条，n 为块号，gist 为该块一句话要点（中文，≤40 字，说清这一块的具体论述，不要泛泛），topics 为该块实质讨论的主题 id（0-3 个，没有就空），kw 为 3-6 个检索关键词（中文为主，关键英文神学词也可）。块数必须与输入一致。

主题表（id = 名称）：
{menu}

讲道正文：
{body}
"""


def log(msg: str):
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(f"{now()} {msg}\n")


def build_prompt(lc, s) -> str:
    chunks = lc.execute("select idx,text from chunks where sermon_id=? order by idx", (s["id"],)).fetchall()
    body = "\n\n".join(f"[B{c['idx']}]\n{c['text']}" for c in chunks)
    return PROMPT.format(
        speaker=s["speaker_zh"], title=s["title_en"] or s["title_zh"] or s["id"], date=s["date"] or "未知",
        scripture=s["scripture_raw"] or "无", menu=topic_menu(), body=body,
    ), len(chunks)


def validate(res: dict, n_chunks: int) -> dict:
    res["topics"] = [t for t in res.get("topics", []) if t.get("id") in TOPIC_IDS]
    res["stances"] = [t for t in res.get("stances", []) if t.get("topic") in CONTESTED and 1 <= int(t.get("block", 0)) <= n_chunks]
    seen = {}
    for b in res.get("blocks", []):
        n = int(b.get("n", 0))
        if 1 <= n <= n_chunks:
            b["topics"] = [t for t in b.get("topics", []) if t in TOPIC_IDS][:3]
            seen[n] = b
    if len(seen) < n_chunks * 0.5:
        raise RuntimeError(f"块要点缺太多：{len(seen)}/{n_chunks}")
    res["blocks"] = [seen[k] for k in sorted(seen)]
    if len(res.get("thesis", "")) < 10:
        raise RuntimeError("核心论点为空")
    return res


def store(lc, lock, s, res, model, usage):
    key_main = res.get("main_passage", "")
    with lock, lc:
        lc.execute("insert or replace into cards values (?,?,?,?,?,?,?,?,?,?,?,?,?)", (
            s["id"], res["title_zh"], res["thesis"], json.dumps(res["outline"], ensure_ascii=False),
            json.dumps(res["key_verses"], ensure_ascii=False), key_main, json.dumps(res["applications"], ensure_ascii=False),
            json.dumps(res["topics"], ensure_ascii=False), json.dumps(res["stances"], ensure_ascii=False),
            model, now(), s["text_hash"], json.dumps(usage)))
        for b in res["blocks"]:
            lc.execute("update chunks set gist_zh=?, topics=?, kw=? where chunk_id=?",
                       (b["gist"], json.dumps(b["topics"]), " ".join(b["kw"]), f"{s['id']}#{b['n']}"))
        lc.execute("delete from sermon_refs where sermon_id=? and source in ('model-main','model-key')", (s["id"],))
        for src, txt in (("model-main", key_main), ("model-key", "；".join(res["key_verses"]))):
            for bk, sc, sv, ec, ev in parse_scripture_ranges(txt):
                lc.execute("insert into sermon_refs values (?,?,?,?,?,?,?)", (s["id"], bk, sc, sv, ec, ev, src))
        lc.execute("delete from enrich_fail where sermon_id=?", (s["id"],))


class Pause:
    until = 0.0


class Claude:
    """Claude 不可用 / 限额 → 整个任务明确停下并告警，不写入任何内容（JOSHUA 2026-12-23：不再用 WorkBuddy 等替代来源）。"""
    stopped = ""   # 非空 = 已停，值是原因


def work(lc, lock, s, args, stats):
    while time.time() < Pause.until:
        time.sleep(5)
    with lock:  # 另一路进程可能已经做完了，别重复花额度
        if lc.execute("select 1 from cards where sermon_id=? and text_hash=?", (s["id"], s["text_hash"])).fetchone():
            return s, None, None
    with lock:
        prompt, n = build_prompt(lc, s)
    t0 = time.time()
    err = None
    for attempt in range(3):
        if Claude.stopped:
            return s, None, None  # 已停：不写成功也不记失败，Claude 恢复后重跑会接着做
        try:
            res, usage = claude_json(prompt, SCHEMA_OUT, model=args.model, effort=args.effort, timeout=900)
            res = validate(res, n)
            if args.dry:
                return s, res, usage
            store(lc, lock, s, res, args.model, usage)
            stats["ok"] += 1
            stats["in"] += usage["in"]
            stats["out"] += usage["out"]
            log(f"OK {s['id']} chunks={n} in={usage['in']} out={usage['out']} {time.time()-t0:.0f}s")
            return s, res, usage
        except RateLimit as e:
            stats["rate"] += 1
            Claude.stopped = str(e)[:160] or "限额"
            log(f"ALERT-STOP {s['id']} Claude 限额/不可用，任务停下，不写入任何内容: {Claude.stopped}")
            return s, None, None
        except Exception as e:
            err = e
            log(f"FAIL {s['id']} try{attempt+1}: {str(e)[:200]}")
    with lock, lc:
        lc.execute("insert or replace into enrich_fail values (?,?,coalesce((select tries from enrich_fail where sermon_id=?),0)+1,?)",
                   (s["id"], str(err)[:300], s["id"], now()))
    stats["fail"] += 1
    return s, None, None


def pending(lc, args):
    q = """select s.* from sermons s left join cards c on c.sermon_id=s.id and c.text_hash=s.text_hash
           left join enrich_fail f on f.sermon_id=s.id
           where c.sermon_id is null and coalesce(f.tries,0) < ?"""
    rows = lc.execute(q, (args.max_tries,)).fetchall()
    if args.speaker:
        rows = [r for r in rows if r["speaker"].startswith(args.speaker)]
    if args.ids:
        ids = set(args.ids.split(","))
        rows = [r for r in rows if r["id"] in ids]
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="haiku")
    ap.add_argument("--effort", default="low")
    ap.add_argument("--workers", type=int, default=3)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--speaker", default="")
    ap.add_argument("--ids", default="")
    ap.add_argument("--pilot", type=int, default=0)
    ap.add_argument("--dry", action="store_true")
    ap.add_argument("--max-tries", type=int, default=3)
    ap.add_argument("--status", action="store_true")
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--reverse", action="store_true", help="从队尾往前做，和主进程并行")
    args = ap.parse_args()
    lc = lib_conn()
    lc.executescript(SCHEMA)
    if args.status:
        t = lc.execute("select count(*) from sermons").fetchone()[0]
        d = lc.execute("select count(*) from cards c join sermons s on s.id=c.sermon_id and s.text_hash=c.text_hash").fetchone()[0]
        f = lc.execute("select count(*) from enrich_fail").fetchone()[0]
        print(f"讲道 {t}，已做摘要卡 {d}，失败 {f}，待做 {t-d}")
        return
    rows = pending(lc, args)
    random.Random(args.seed).shuffle(rows)  # 打散，哪个讲员/书卷都先有一点
    has_ref = {r[0] for r in lc.execute("select distinct sermon_id from sermon_refs where source='corpus'")}
    rows.sort(key=lambda r: (r["id"] in has_ref))  # 没有经节坐标的先做（要靠模型补坐标，章末接入最急）
    if args.reverse:
        rows.reverse()
    if args.pilot:
        by = {}
        for r in rows:
            by.setdefault(r["speaker"], []).append(r)
        rows = [x for sp in by.values() for x in sp[: max(1, args.pilot // len(by))]]
    if args.limit:
        rows = rows[: args.limit]
    print(f"待做 {len(rows)} 篇，模型 {args.model}，并发 {args.workers}")
    stats = {"ok": 0, "fail": 0, "rate": 0, "in": 0, "out": 0}
    lock = threading.Lock()
    t0 = time.time()
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = [ex.submit(work, lc, lock, s, args, stats) for s in rows]
        for i, f in enumerate(futs, 1):
            s, res, usage = f.result()
            if args.dry and res:
                print("=" * 60, s["id"], s["title_en"], usage)
                print(json.dumps({k: v for k, v in res.items() if k != "blocks"}, ensure_ascii=False, indent=1))
                for b in res["blocks"][:4]:
                    print("  B", b)
            if i % 25 == 0:
                print(f"[{i}/{len(rows)}] {stats} {time.time()-t0:.0f}s", flush=True)
    print("完成", stats, f"{time.time()-t0:.0f}s")
    if Claude.stopped:
        msg = f"!! 告警：Claude 不可用 / 限额，摘要任务已停下（本次成功 {stats['ok']} 篇，其余没动、没写任何内容）。原因：{Claude.stopped}。恢复后重跑本脚本即可接着做；12-27 订阅到期后如无新的模型来源，摘要流水线暂停，等 JOSHUA 定来源。"
        print(msg)
        log("ALERT " + msg)
        (LOG.parent / "enrich-ALERT.txt").write_text(f"{now()} {msg}\n", encoding="utf-8")
        sys.exit(3)
    if stats["fail"]:
        sys.exit(1)


if __name__ == "__main__":
    main()

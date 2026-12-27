#!/usr/bin/env python3
"""语料变化后自动重建并上传：新讲道 / 新转录稿 / 改过的原文 -> 切块 -> Claude 摘要 -> 导出 -> 传 D1 与文字讲道清单 -> 刷新寻到章末。

  python3 scripts/library/library_sync.py              # 有变化才做；没变化直接退出
  python3 scripts/library/library_sync.py --force      # 不管有没有变化都走一遍
  python3 scripts/library/library_sync.py --no-publish # 只重建，不上传（试跑）
由 launchd（com.joshlabs.library-sync，每 3 小时）和 听到 publish 之后调用。日志：讲道语料库/work/logs/library-sync.log。
"""
from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

STATE = CORPUS_ROOT / "work/sync-state.json"
LOCK = CORPUS_ROOT / "work/sync.lock"
LOG = CORPUS_ROOT / "work/logs/library-sync.log"


def log(msg):
    LOG.parent.mkdir(parents=True, exist_ok=True)
    line = f"{now()} {msg}"
    print(line, flush=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")


def fingerprint() -> dict:
    st = CORPUS_DB.stat()
    tx = list(GAOLU_TX.glob("*.txt")) if GAOLU_TX.exists() else []
    piper = list(PIPER_DATA.glob("*.json")) if PIPER_DATA.exists() else []
    topics = hashlib.sha1((LIB_DATA / "topics.json").read_bytes()).hexdigest()[:10]
    return {
        "corpus": f"{st.st_mtime_ns}:{st.st_size}",
        "gaolu_tx": f"{len(tx)}:{max((p.stat().st_mtime_ns for p in tx), default=0)}",
        "piper_data": f"{len(piper)}:{max((p.stat().st_mtime_ns for p in piper), default=0)}",
        "topics": topics,
    }


def run(cmd, **kw):
    log("$ " + " ".join(str(c) for c in cmd))
    p = subprocess.run(cmd, cwd=REPO, **kw)
    if p.returncode != 0:
        raise SystemExit(f"失败：{' '.join(map(str, cmd[:3]))} 退出码 {p.returncode}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--no-publish", action="store_true")
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()
    LOCK.parent.mkdir(parents=True, exist_ok=True)
    lock = open(LOCK, "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        log("另一个同步正在跑，退出")
        return
    old = json.loads(STATE.read_text()) if STATE.exists() else {}
    fp = fingerprint()
    py = sys.executable
    if old.get("fp") == fp and not a.force:
        pend = subprocess.run([py, "scripts/library/enrich.py", "--status"], cwd=REPO, capture_output=True, text=True).stdout
        if "待做 0" in pend:
            log("语料没有变化，跳过")
            return
    run([py, "scripts/library/build_chunks.py"])
    run([py, "scripts/library/ingest_extra.py"])  # 听到自己译稿的讲道 + 凡火特会讲员更正（build_chunks 之后跑，不会被冲掉）
    run([py, "scripts/library/enrich.py", "--workers", str(a.workers), "--model", "haiku"])
    if a.no_publish:
        log("试跑结束（--no-publish）")
        return
    run([py, "scripts/library/publish_library.py", "--skip-chunks"])
    run([py, "scripts/library/export_tx.py", "--upload"])
    run([py, "scripts/library/export_suggest.py", "--upload"])  # 搜索框索引
    run(["node", "scripts/sync-askbible-companion.mjs"])
    STATE.write_text(json.dumps({"fp": fp, "at": now()}))
    log("同步完成")


if __name__ == "__main__":
    main()

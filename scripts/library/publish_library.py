#!/usr/bin/env python3
"""把资源库上传到 Cloudflare D1（tingdao-library）。语料变化后一条命令：重建切块 -> 导出 -> 上传有变化的讲道。

  python3 scripts/library/publish_library.py            # 增量：只传摘要有变化的讲道（默认）
  python3 scripts/library/publish_library.py --full     # 全量：清空线上库重传（首次或结构变了）
  python3 scripts/library/publish_library.py --dry-run  # 只导出，不上传
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

EXPORT = CORPUS_ROOT / "work/export"
WORKER = REPO / "workers/tingdao-library"
DROP = """drop table if exists chunks_fts; drop table if exists chunks; drop table if exists sermons; drop table if exists chunk_topics;
drop table if exists sermon_topics; drop table if exists sermon_refs; drop table if exists chunk_refs; drop table if exists topics;
drop table if exists stances; drop table if exists chapter_index; drop table if exists meta;"""


def d1(file: Path, retries=4):
    for i in range(1, retries + 1):
        p = subprocess.run(["npx", "wrangler", "d1", "execute", "tingdao-library", "--remote", "--file", str(file)],
                           cwd=WORKER, capture_output=True, text=True)
        if p.returncode == 0:
            return
        print(f"  上传 {file.name} 第 {i} 次失败: {(p.stderr or p.stdout)[-300:]}", flush=True)
        time.sleep(5 * i)
    raise SystemExit(f"{file.name} 上传失败，已停（可直接重跑同一条命令，未转正的状态不会丢）")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--full", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--skip-chunks", action="store_true", help="不重新切块（默认会先跑 build_chunks 吃进新转录稿）")
    a = ap.parse_args()
    py = sys.executable
    if not a.skip_chunks:
        subprocess.run([py, str(REPO / "scripts/library/build_chunks.py")], check=True)
    exp = [py, str(REPO / "scripts/library/export_library.py")] + ([] if a.full else ["--incremental"])
    subprocess.run(exp, check=True)
    sqld = EXPORT / "sql"
    prefix = "full" if a.full else "inc"
    shards = sorted(sqld.glob(f"{prefix}-*.sql"))
    print(f"[publish] {prefix} 分片 {len(shards)} 个")
    if a.dry_run:
        return
    if a.full:
        drop = EXPORT / "drop.sql"
        drop.write_text(DROP, encoding="utf-8")
        d1(drop)
        d1(sqld / "schema.sql")
    for i, f in enumerate(shards, 1):
        d1(f)
        if i % 10 == 0 or i == len(shards):
            print(f"[publish] {i}/{len(shards)}", flush=True)
    pend = EXPORT / "state.pending.json"
    if pend.exists():
        shutil.copy(pend, EXPORT / "state.json")
    print("[publish] 已上传，状态已转正")


if __name__ == "__main__":
    main()

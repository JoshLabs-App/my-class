#!/usr/bin/env python3
"""讲道资源库公共件：路径、读语料库、取原文、经文范围 -> 章归属、调 Claude。

语料库 corpus.sqlite 只读；资源库派生数据放 library.sqlite（语料库目录内，不进 git，build_corpus 重建也不会冲掉）。
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
CORPUS_ROOT = Path(os.environ.get("CORPUS_ROOT", Path.home() / "Desktop/APP/圣经项目/03听到/讲道语料库"))
CORPUS_DB = CORPUS_ROOT / "corpus.sqlite"
LIB_DB = CORPUS_ROOT / "library.sqlite"
PIPER_DATA = Path.home() / "Desktop/APP/圣经项目/03听到/主仓/content/piper-dg-corpus/desiringgod-md/_data"
GAOLU_TX = CORPUS_ROOT / "sources/gaolu/transcripts"
COMPANION_INDEX = Path.home() / "Desktop/APP/圣经项目/01AskBible/data/companion/companion-index.json"
LIB_DOCS = REPO / "docs/library"
LIB_DATA = REPO / "scripts/library/data"

sys.path.insert(0, str(CORPUS_ROOT / "scripts"))
from bible_refs import BOOK_CODE_TO_ZH, parse_scripture_ranges  # noqa: E402

# 66 卷顺序（OSIS，与 companion-index / sermon_verses 一致）
BOOK_ORDER = list(BOOK_CODE_TO_ZH.keys())

SPAN_LIMIT = 4  # 一篇讲道的经文范围超过 4 章，只挂在起始章（总览性讲道不挂满整卷）


def corpus_conn(rw: bool = False) -> sqlite3.Connection:
    uri = f"file:{CORPUS_DB}?mode={'rw' if rw else 'ro'}"
    c = sqlite3.connect(uri, uri=True)
    c.row_factory = sqlite3.Row
    return c


def lib_conn() -> sqlite3.Connection:
    c = sqlite3.connect(str(LIB_DB), timeout=60, check_same_thread=False)
    c.row_factory = sqlite3.Row
    c.execute("pragma journal_mode=wal")
    c.execute("pragma synchronous=normal")
    return c


def chapters_of_range(book: str, sc: int, ec: int) -> list[tuple[str, int]]:
    """经文范围 -> 所挂的章列表。"""
    if ec < sc:
        ec = sc
    if ec - sc + 1 > SPAN_LIMIT:
        ec = sc
    return [(book, ch) for ch in range(sc, ec + 1)]


def load_chapter_keys() -> list[str]:
    """1189 章清单，来自寻到 companion-index（分章规则的唯一出处在寻到）。"""
    d = json.loads(COMPANION_INDEX.read_text(encoding="utf-8"))
    keys = list(d["chapters"].keys())
    keys.sort(key=lambda k: (BOOK_ORDER.index(k.split(".")[0]), int(k.split(".")[1])))
    return keys


_piper_cache: dict[str, str] = {}


def piper_manuscript(slug: str) -> str:
    if slug in _piper_cache:
        return _piper_cache[slug]
    f = PIPER_DATA / f"{slug}.json"
    txt = ""
    if f.exists():
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
            if d.get("status") == "ok":
                txt = (d.get("manuscript") or "").strip()
        except Exception:
            txt = ""
    _piper_cache[slug] = txt
    return txt


def sermon_text(row) -> tuple[str, str]:
    """返回 (正文, 语言 en|zh)。优先英文原稿（引用原文），派博/麦克阿瑟没有就用中文；高路读转录稿。"""
    sid = row["id"]
    sp = row["speaker"]
    en = (row["text_en"] or "").strip()
    zh = (row["text_zh"] or "").strip()
    if sp == "gaolu":
        f = GAOLU_TX / (sid.split(":", 1)[1] + ".txt")
        if f.exists():
            t = f.read_text(encoding="utf-8", errors="ignore")
            # 去掉转录稿头三行（标题、书卷、听道链接）
            t = re.sub(r"\A(?:#.*\n|书卷：.*\n|听道链接：.*\n)+", "", t).strip()
            return t, "zh"
        return "", "zh"
    if sp == "piper" and not en:
        m = piper_manuscript(sid.split(":", 1)[1])
        if m:
            en = m
    if len(en) >= 800:
        return en, "en"
    if len(zh) >= 800:
        return zh, "zh"
    return (en or zh), ("en" if en else "zh")


# ---------------------------------------------------------------- Claude 调用

CLAUDE_BASE = [
    "claude", "-p", "--safe-mode", "--setting-sources", "", "--tools", "",
    "--strict-mcp-config", "--no-session-persistence", "--output-format", "json",
]


class RateLimit(Exception):
    pass


RATE_RE = re.compile(r"rate.?limit|usage limit|quota|429|overloaded|too many|limit reached|try again", re.I)


def claude_json(prompt: str, schema: dict, model: str = "haiku", effort: str = "low", timeout: int = 600) -> tuple[dict, dict]:
    """调 claude -p（Max 订阅，不用 API 密钥、不走 Vertex）。返回 (结构化结果, 用量信息)。"""
    cmd = CLAUDE_BASE + ["--model", model, "--effort", effort, "--json-schema", json.dumps(schema)]
    env = {k: v for k, v in os.environ.items() if k not in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")}
    with tempfile.TemporaryDirectory(prefix="lib-claude-") as td:
        p = subprocess.run(cmd, input=prompt, capture_output=True, text=True, timeout=timeout, cwd=td, env=env)
    out = (p.stdout or "").strip()
    err = (p.stderr or "").strip()
    if p.returncode != 0 and not out:
        if RATE_RE.search(err):
            raise RateLimit(err[:300])
        raise RuntimeError(err[:300] or f"exit {p.returncode}")
    try:
        env_json = json.loads(out)
    except Exception:
        raise RuntimeError("非 JSON 输出: " + out[:200])
    if env_json.get("is_error"):
        msg = str(env_json.get("result") or env_json.get("error") or "")
        if RATE_RE.search(msg):
            raise RateLimit(msg[:300])
        raise RuntimeError(msg[:300])
    so = env_json.get("structured_output")
    if so is None:
        raise RuntimeError("没有 structured_output: " + str(env_json.get("result"))[:200])
    u = env_json.get("usage") or {}
    return so, {"in": u.get("input_tokens", 0) + u.get("cache_creation_input_tokens", 0) + u.get("cache_read_input_tokens", 0),
                "out": u.get("output_tokens", 0), "cost": env_json.get("total_cost_usd", 0)}


def now() -> str:
    return time.strftime("%Y-%m-%d %H:%M:%S")


def r2_put(key: str, file: Path, content_type: str = "application/json; charset=utf-8", cache: str = "public, max-age=300"):
    """传到 R2（复用 publish-pack.mjs 的 putR2Object，令牌读 ~/.config/cloudflare/token）。"""
    js = ("import {putR2Object,readToken} from './scripts/publish-pack.mjs';import fs from 'node:fs';"
          f"await putR2Object(readToken(),{json.dumps(key)},fs.readFileSync({json.dumps(str(file))}),{json.dumps(content_type)},{json.dumps(cache)});")
    p = subprocess.run(["node", "--input-type=module", "-e", js], cwd=REPO, capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError("R2 上传失败: " + (p.stderr or p.stdout)[-300:])

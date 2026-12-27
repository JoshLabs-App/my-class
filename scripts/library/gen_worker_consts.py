#!/usr/bin/env python3
"""生成 Worker 用的常量：书卷别名（来自语料库 bible_refs.py）和系统提示词（宪章 + 回答规则）。

  python3 scripts/library/gen_worker_consts.py          # 写 workers/tingdao-library/src/{refs,rules}.generated.js 和 scripts/library/data/system-prompt.md
  python3 scripts/library/gen_worker_consts.py --check  # 宪章改了没重新生成就退出码 1（发布前检查用）
"""
from __future__ import annotations
import hashlib, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa
import bible_refs  # noqa

OUT = REPO / "workers/tingdao-library/src"
SYNC_OUT = REPO / "workers/tingdao-sync/src/library-rules.generated.js"  # 听到 MCP 转发资源库工具时带同一份系统提示
CHARTER = CORPUS_ROOT / "docs/THEOLOGY-CHARTER.md"
RULES = LIB_DATA / "answer-rules.md"
PROMPT_MD = LIB_DATA / "system-prompt.md"
CHARTER_COPY = LIB_DATA / "THEOLOGY-CHARTER.md"


def build_prompt() -> tuple[str, str]:
    charter = CHARTER.read_text(encoding="utf-8").strip()
    rules = RULES.read_text(encoding="utf-8").strip()
    ch = hashlib.sha256(charter.encode()).hexdigest()[:12]
    prompt = f"{rules}\n\n---\n\n{charter}\n"
    return prompt, ch


def main():
    prompt, ch = build_prompt()
    books = [{"code": c, "zh": zh, "en": en, "abbr": zl} for c, zh, en, zl in bible_refs.BOOK_DEFS]
    rules_js = (
        "// 由 scripts/library/gen_worker_consts.py 生成，不要手改。来源：讲道语料库/docs/THEOLOGY-CHARTER.md + scripts/library/data/answer-rules.md\n"
        f"export const CHARTER_HASH = {json.dumps(ch)};\n"
        f"export const SYSTEM_PROMPT = {json.dumps(prompt, ensure_ascii=False)};\n"
    )
    refs_js = (
        "// 由 scripts/library/gen_worker_consts.py 生成，不要手改。来源：讲道语料库/scripts/bible_refs.py\n"
        f"export const BOOKS = {json.dumps(books, ensure_ascii=False)};\n"
    )
    if "--check" in sys.argv:
        cur = (OUT / "rules.generated.js").read_text(encoding="utf-8") if (OUT / "rules.generated.js").exists() else ""
        cur2 = SYNC_OUT.read_text(encoding="utf-8") if SYNC_OUT.exists() else ""
        if cur != rules_js or cur2 != rules_js or (not PROMPT_MD.exists()) or PROMPT_MD.read_text(encoding="utf-8") != prompt:
            print("宪章 / 回答规则已改，但系统提示词没重新生成：先跑 python3 scripts/library/gen_worker_consts.py")
            sys.exit(1)
        print(f"系统提示词与宪章一致（charter {ch}）")
        return
    OUT.mkdir(parents=True, exist_ok=True)
    SYNC_OUT.write_text(rules_js, encoding="utf-8")
    (OUT / "rules.generated.js").write_text(rules_js, encoding="utf-8")
    (OUT / "refs.generated.js").write_text(refs_js, encoding="utf-8")
    PROMPT_MD.write_text(prompt, encoding="utf-8")
    CHARTER_COPY.write_text(CHARTER.read_text(encoding="utf-8"), encoding="utf-8")
    print(f"已生成（charter {ch}，系统提示 {len(prompt)} 字）")


if __name__ == "__main__":
    main()

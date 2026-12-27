#!/usr/bin/env python3
"""生成 汉字→拼音（无声调）对照表 workers/tingdao-library/src/pinyin.generated.js（搜索框同音字 / 近音字容错用）。
一次性工具：需要 pypinyin（python3 -m pip install --target /tmp/pyp pypinyin），生成物进 git，运行时不依赖它。
覆盖 GB2312 一二级汉字（6763 个，简体常用字）。
"""
import sys
from pathlib import Path
sys.path.insert(0, "/tmp/pyp")
from pypinyin import lazy_pinyin, Style  # noqa

chars, syl = [], []
for hi in range(0xB0, 0xF8):
    for lo in range(0xA1, 0xFF):
        try:
            ch = bytes([hi, lo]).decode("gb2312")
        except UnicodeDecodeError:
            continue
        p = lazy_pinyin(ch, style=Style.NORMAL, errors="ignore")
        if len(p) == 1 and p[0].isalpha():
            chars.append(ch)
            syl.append(p[0])
out = Path(__file__).resolve().parents[2] / "workers/tingdao-library/src/pinyin.generated.js"
out.write_text("// 由 scripts/library/gen_pinyin.py 生成，不要手改。汉字 → 拼音（无声调，每字取最常见读音）。\n"
               f'export const PY_CHARS = "{"".join(chars)}";\nexport const PY_SYL = "{" ".join(syl)}";\n', encoding="utf-8")
print(len(chars), "字 →", out, out.stat().st_size // 1024, "KB")

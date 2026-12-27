#!/usr/bin/env python3
"""生成繁→简逐字对照表 workers/tingdao-library/src/t2s.generated.js（搜索框简繁通用）。
一次性工具：需要 zhconv（python3 -m pip install --target /tmp/zhc zhconv），生成物进 git，运行时不依赖它。
"""
import sys
from pathlib import Path
sys.path.insert(0, "/tmp/zhc")
from zhconv import convert  # noqa

frm, to = [], []
for cp in list(range(0x4E00, 0xA000)) + list(range(0x3400, 0x4DC0)):
    ch = chr(cp)
    s = convert(ch, "zh-hans")
    if len(s) == 1 and s != ch and ord(s) < 0x10000:
        frm.append(ch)
        to.append(s)
out = Path(__file__).resolve().parents[2] / "workers/tingdao-library/src/t2s.generated.js"
out.write_text("// 由 scripts/library/gen_t2s.py 生成，不要手改。繁体字 → 简体字逐字对照。\n"
               f"export const T2S_FROM = {''.join(frm)!r};\nexport const T2S_TO = {''.join(to)!r};\n".replace("'", '"'), encoding="utf-8")
print(len(frm), "字 →", out)

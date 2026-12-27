#!/usr/bin/env python3
"""故障演练：Claude 不可用时，译稿流水线会不会写出坏稿。桩 claude 一律退出码 1 + 限额文案；写到临时目录，不碰线上译稿；不开本机模型。
用法: nice -n 10 python3 drill_translate_claude_down.py [CODE]"""
import importlib.util, json, os, sqlite3, sys, tempfile, time
from pathlib import Path
ROOT = Path("/Users/you/Desktop/APP/圣经项目/03听到")
os.environ["GTY_CLAUDE_BIN"] = "/tmp/drill/claude"
engine = sys.argv[2] if len(sys.argv) > 2 else "claude"
os.environ["GTY_ENGINE"] = engine
spec = importlib.util.spec_from_file_location("tl", ROOT / "配音室/scripts/translate-local.py")
tl = importlib.util.module_from_spec(spec); spec.loader.exec_module(tl)
tl.ENGINE = engine
tmp = Path(tempfile.mkdtemp(prefix="drill-"))
tl.OUT_DIR = tmp
code = sys.argv[1] if len(sys.argv) > 1 else None
if not code:
    db = sqlite3.connect(ROOT / "讲道语料库/corpus.sqlite")
    code = db.execute("select code from sermons where speaker='macarthur' and length(text_en) between 3000 and 6000 limit 1").fetchone()[0]
print("引擎", engine, "篇", code, "输出目录", tmp)
t = time.time()
try:
    ok = tl.translate_sermon(code)
    print("translate_sermon 返回", ok)
except Exception as e:  # noqa: BLE001
    print("抛异常:", str(e)[:160]); ok = False
print(f"用时 {time.time()-t:.0f}s")
files = sorted(p.name for p in tmp.rglob("*") if p.is_file())
print("产出文件:", files)
for p in tmp.rglob("*.bilingual.json"):
    d = json.loads(p.read_text())
    empt = sum(1 for r in d["rows"] if not (r.get("zh") or "").strip())
    print("  bilingual.json 行数", len(d["rows"]), "空译文行", empt, "→", "写出了残缺稿！" if empt else "完整")
print("结论:", "没有写出坏稿" if not any(f.endswith(".bilingual.json") for f in files) else "有产出，见上")

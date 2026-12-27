#!/usr/bin/env python3
"""DTS 神学课程笔记（Obsidian Vault 里的副本）接入「讲道关系图」：补主题 / 关键词 / 书卷的 [[链接]]，图谱里加「神学课程」一类颜色。

只动 Vault 里的副本（`~/Documents/Obsidian Vault/DTS 神学课程`）和图谱配置；原项目 `~/Desktop/APP/圣经项目/00神学课` 一字不动
（脚本开头和结尾各算一次原项目的文件清单哈希，对不上就报错）。链接指向讲道关系图已有的枢纽笔记（79 个主题、关键词、书卷），
所以和讲道共用同一批枢纽；只链接存在的笔记，保证 0 断链。可重复：笔记里的链接块用标记包着，重跑是替换，不会越加越多。

分工（可重复、不依赖模型的部分在前）：
  书卷    笔记正文里的经文引用（罗马书 8:28、太 5:3 这类）计数，取最多的 ≤3 卷；书卷类课程的所属书卷一定算。确定性。
  关键词  讲道关系图「关键词」枢纽（出现在 ≥40 课讲道里的高频词）里，在笔记正文里出现最多（按稀有度加权）的 ≤5 个。确定性。
  主题    79 个标准主题里挑 1-4 个（核心 / 次要），Claude 按标题 + 目录 + 开头 + 结尾读出来挑；结果存
          scripts/library/data/dts-graph-cache.json（按内容哈希），之后重跑只读缓存，不再调模型。

  python3 scripts/library/build_dts_graph_copy.py             # 分类（缺的才调模型）+ 写笔记 + 图谱配置 + 查断链
  python3 scripts/library/build_dts_graph_copy.py --no-model  # 只用缓存（缓存里没有的笔记不加主题）
  python3 scripts/library/build_dts_graph_copy.py --check     # 只查断链 / 统计，不写
  python3 scripts/library/build_dts_graph_copy.py --pilot 5   # 只分类 5 篇打印出来看，不写
"""
from __future__ import annotations

import argparse, hashlib, json, math, os, re, sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import *  # noqa

HOME = Path.home()
VAULT = HOME / "Documents/Obsidian Vault"
DTS_DIR = VAULT / "DTS 神学课程"
GRAPH = VAULT / "讲道关系图"
ORIG = HOME / "Desktop/APP/圣经项目/00神学课"
CACHE = LIB_DATA / "dts-graph-cache.json"
START, END = "<!-- dts-graph:start -->", "<!-- dts-graph:end -->"
BLOCK_RE = re.compile(r"\n?" + re.escape(START) + r".*?" + re.escape(END) + r"\n?", re.S)
SKIP_DIRS = {"原始页面资料", "英文讲稿原文", "证书"}
MIN_CHARS = 2500
TOPICS = {t["id"]: t for t in json.loads((LIB_DATA / "topics.json").read_text(encoding="utf-8"))["topics"]}

COLOR_GROUP = {"query": 'path:"DTS 神学课程"', "color": {"a": 1, "rgb": 14701138}}  # 青绿以外的亮粉紫，和已有 9 组都不同
FILTER = '(path:"讲道关系图" -path:"讲道关系图/讲道" -file:"00 说明首页") OR (path:"DTS 神学课程" -path:"原始页面资料")'


def tree_hash(root: Path) -> str:
    h = hashlib.sha1()
    for p in sorted(root.rglob("*")):
        if p.is_file():
            st = p.stat()
            h.update(f"{p.relative_to(root)}|{st.st_size}|{st.st_mtime_ns}\n".encode())
    return h.hexdigest()


def notes():
    out = []
    for p in sorted(DTS_DIR.rglob("*.md")):
        rel = p.relative_to(DTS_DIR)
        if SKIP_DIRS & set(rel.parts) or rel.parts[0] == "00 项目导览":
            continue
        out.append(p)
    return out


def split_front(text: str):
    m = re.match(r"\A---\n.*?\n---\n", text, re.S)
    return (text[: m.end()], text[m.end():]) if m else ("", text)


def body_of(text: str) -> str:
    """去掉前面的 YAML 和我们自己的链接块"""
    _, b = split_front(text)
    return BLOCK_RE.sub("", b)


def body_hash(text: str) -> str:
    """正文哈希：去掉链接块和全部空白再算，写链接块（会多出空行）不会让哈希变"""
    return hashlib.sha1(re.sub(r"\s+", "", body_of(text)).encode()).hexdigest()[:12]


def excerpt(rel: str, text: str) -> str:
    body = body_of(text)
    heads = [l.strip() for l in body.splitlines() if re.match(r"#{1,3} ", l)][:70]
    head = body[:5500]
    tail = body[-1500:] if len(body) > 9000 else ""
    return f"文件：{rel}\n\n【目录】\n" + "\n".join(heads) + f"\n\n【开头】\n{head}" + (f"\n\n【结尾】\n{tail}" if tail else "")


def hubs():
    kw = sorted(f[:-3] for f in os.listdir(GRAPH / "关键词") if f.endswith(".md"))
    books = {f[:-3] for f in os.listdir(GRAPH / "书卷") if f.endswith(".md")}
    return kw, books


def course_book(rel: Path):
    m = re.match(r"\d+ 第.+课：(.+)$", rel.parts[0])
    return m.group(1) if m else ""


def pick_books(text: str, rel: Path, have: set[str]):
    c = Counter()
    for b, *_ in parse_scripture_ranges(body_of(text)):
        c[BOOK_CODE_TO_ZH[b]] += 1
    out = []
    cb = course_book(rel)
    if cb in have:
        out.append(cb)
    tot = sum(c.values()) or 1
    for b, n in c.most_common(6):
        if b in out or b not in have:
            continue
        if n >= 4 and n / tot >= 0.12:
            out.append(b)
        if len(out) >= 3:
            break
    return out[:3]


def pick_keywords(text: str, kws: list[str], df: Counter, ndocs: int):
    body = body_of(text)
    sc = []
    for k in kws:
        if len(k) < 2:
            continue
        n = body.count(k)
        if n >= 3:
            sc.append((n ** 0.6 * math.log((ndocs + 1) / (df[k] + 1) + 1) * (1 + 0.15 * min(len(k), 6)), k))
    sc.sort(reverse=True)
    return [k for _, k in sc[:5]]


SCHEMA_OUT = {"type": "object", "properties": {"topics": {"type": "array", "items": {"type": "object", "properties": {
    "id": {"type": "string"}, "level": {"type": "string", "enum": ["core", "major"]}}, "required": ["id", "level"]}}}, "required": ["topics"]}

PROMPT = """你是严谨的福音派神学资料编辑。下面是达拉斯神学院（DTS）一门在线课程的一篇中文学习笔记（目录、开头、结尾）。
请从下面的主题表里，为这篇笔记挑出它真正在讲的主题：level=core 表示整篇主要在讲它，major 表示有一大段实质讨论。只能用表里的 id；宁缺毋滥，通常 1-4 个，core 不超过 2 个；
只是顺带提到的不要列；如果这篇笔记不是神学内容（只是术语表、目录、学习安排、测验记录之类），topics 给空数组。不要评价对错，不要添加笔记里没有的内容。

主题表（id = 名称）：
{menu}

笔记：
{body}
"""


def classify(rel: str, text: str, model: str):
    menu = "\n".join(f"{t['id']} = {t['zh']}" for t in TOPICS.values())
    res, usage = claude_json(PROMPT.format(menu=menu, body=excerpt(rel, text)), SCHEMA_OUT, model=model, effort="low", timeout=600)
    tp = [t for t in res.get("topics", []) if t.get("id") in TOPICS][:4]
    return tp, usage


def link(path: str, name: str) -> str:
    return f"[[讲道关系图/{path}/{name}|{name}]]"


def block(topics, kws, books):
    lines = [START, "> 关联到讲道关系图（脚本生成，重跑会替换这一块；原项目笔记没有这些链接）"]
    if topics:
        core = [t for t in topics if t["level"] == "core"]
        major = [t for t in topics if t["level"] != "core"]
        if core:
            lines.append("- 核心主题：" + "、".join(link("主题", "主题·" + TOPICS[t["id"]]["zh"]) for t in core))
        if major:
            lines.append("- 相关主题：" + "、".join(link("主题", "主题·" + TOPICS[t["id"]]["zh"]) for t in major))
    if books:
        lines.append("- 书卷：" + "、".join(link("书卷", b) for b in books))
    if kws:
        lines.append("- 关键词：" + "、".join(link("关键词", k) for k in kws))
    lines.append(END)
    return "\n".join(lines) + "\n"


def apply_block(text: str, blk: str) -> str:
    text = BLOCK_RE.sub("", text)
    front, body = split_front(text)
    if front and not re.search(r"^type:", front, re.M):
        front = front.replace("---\n", "---\ntype: 神学课程\n", 1)
    m = re.search(r"^# .*\n", body, re.M)
    if m:
        body = body[: m.end()] + "\n" + blk + body[m.end():]
    else:
        body = blk + "\n" + body
    return front + body


def vault_index():
    """整个 Vault 里所有文件：{完整相对路径（去 .md）, 文件名（去 .md / 保留扩展名）}"""
    rels, names = set(), set()
    for p in VAULT.rglob("*"):
        if p.is_file() and ".obsidian" not in p.parts:
            r = str(p.relative_to(VAULT))
            rels.add(r[:-3] if r.endswith(".md") else r)
            names.add(p.stem if p.suffix == ".md" else p.name)
    return rels, names


def copy_attachments():
    """笔记里链接了、但副本里没有的附件（canvas / PDF / 图片），从原项目复制进副本同一相对位置（只读原项目，不改它）"""
    rels, names = vault_index()
    src = {}
    for p in (ORIG / "DTS 神学课程").rglob("*"):
        if p.is_file() and p.suffix != ".md":
            src.setdefault(p.name, []).append(p)
    n = 0
    for p in DTS_DIR.rglob("*.md"):
        for m in re.finditer(r"\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]", p.read_text(encoding="utf-8", errors="ignore")):
            t = m.group(1).strip()
            name = Path(t).name
            if name in names or t in rels or Path(name).suffix in ("", ".md") or name not in src or len(src[name]) != 1:
                continue
            rel = src[name][0].relative_to(ORIG / "DTS 神学课程")
            dst = DTS_DIR / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            if not dst.exists():
                dst.write_bytes(src[name][0].read_bytes())
                n += 1
            names.add(name)
    return n


def link_check():
    """DTS 副本和讲道关系图枢纽里所有 [[...]]：能不能找到对应的笔记 / 附件。返回 (总链接数, 断链列表)"""
    rels, names = vault_index()
    total, broken = 0, []
    for root in (DTS_DIR, GRAPH):
        for p in root.rglob("*.md"):
            if root == GRAPH and p.relative_to(GRAPH).parts[0] == "讲道":
                continue  # 6000 多篇讲道笔记由 build_obsidian_graph.py 管，这里只查枢纽到枢纽
            for m in re.finditer(r"\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]", p.read_text(encoding="utf-8", errors="ignore")):
                total += 1
                t = m.group(1).strip()
                ext = Path(t).suffix.lower()
                if not (t in rels or t.rstrip("/") in rels or Path(t).name in names or (ext not in (".pdf", ".canvas", ".png", ".jpg", ".jpeg", ".webp", ".mp4", ".m4a", ".txt", ".json") and Path(t).stem in names)):
                    broken.append((str(p.relative_to(VAULT)), t))
    return total, broken


def update_graph_config():
    """讲道关系图/graph.json（配置备份）：9 组颜色 + 神学课程 = 10 组，并把过滤改成同时显示 DTS 笔记；
    Vault 当前正在用的 .obsidian/graph.json：只加「神学课程」这一组颜色，其余设置（过滤、力度、别的颜色）不动。"""
    f = GRAPH / "graph.json"
    g = json.loads(f.read_text(encoding="utf-8"))
    g["colorGroups"] = [x for x in g.get("colorGroups", []) if x.get("query") != COLOR_GROUP["query"]] + [COLOR_GROUP]
    g["search"] = FILTER
    f.write_text(json.dumps(g, ensure_ascii=False), encoding="utf-8")
    print(f"[graph] 已更新 讲道关系图/graph.json：颜色分组 {len(g['colorGroups'])} 组，含「神学课程」")
    a = VAULT / ".obsidian/graph.json"
    if a.exists():
        g = json.loads(a.read_text(encoding="utf-8"))
        g["colorGroups"] = [x for x in g.get("colorGroups", []) if x.get("query") != COLOR_GROUP["query"]] + [COLOR_GROUP]
        a.write_text(json.dumps(g, ensure_ascii=False, indent=2), encoding="utf-8")
        print("[graph] 已更新 .obsidian/graph.json：加了「神学课程」一组颜色（其余设置不动）")


def update_readme(stats):
    f = GRAPH / "00 说明首页.md"
    t = f.read_text(encoding="utf-8")
    t = re.sub(r"\n<!-- dts-readme:start -->.*?<!-- dts-readme:end -->\n", "\n", t, flags=re.S)
    add = (f"\n<!-- dts-readme:start -->\n## 神学课程（DTS）\n\n`DTS 神学课程` 文件夹里的 {stats['notes']} 篇学习笔记（课程笔记、总览、附录）已接进来："
           f"每篇都带到本图谱的主题 / 关键词 / 书卷枢纽的链接，和讲道共用同一批枢纽；图谱里是单独一类颜色（路径 `DTS 神学课程`）。"
           f"链接由 `scripts/library/build_dts_graph_copy.py` 生成，只改这个 Vault 里的副本，原项目 `00神学课` 一字没动。\n<!-- dts-readme:end -->\n")
    f.write_text(t.rstrip("\n") + "\n" + add, encoding="utf-8")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-model", action="store_true")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--pilot", type=int, default=0)
    ap.add_argument("--model", default="haiku")
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()
    if a.check:
        tot, br = link_check()
        print(f"[check] 链接 {tot} 条，断链 {len(br)}")
        for x in br[:20]:
            print("  断：", *x)
        sys.exit(1 if br else 0)
    h0 = tree_hash(ORIG)
    kws, have_books = hubs()
    cache = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {}
    ns = notes()
    texts = {str(p.relative_to(DTS_DIR)): p.read_text(encoding="utf-8") for p in ns}
    texts = {k: v for k, v in texts.items() if len(body_of(v)) >= MIN_CHARS}
    hh = body_hash
    todo = [k for k, v in texts.items() if cache.get(k, {}).get("hash") != hh(v)]
    if a.pilot:
        todo = todo[:: max(1, len(todo) // a.pilot)][: a.pilot]
    if todo and not a.no_model:
        print(f"[dts] 需要分类 {len(todo)} 篇（共 {len(texts)} 篇），模型 {a.model}")
        stopped = []

        def one(k):
            if stopped:
                return k, None
            try:
                tp, u = classify(k, texts[k], a.model)
                return k, tp
            except RateLimit as e:
                stopped.append(str(e))
                return k, None
            except Exception as e:  # noqa
                print("  失败", k, str(e)[:120])
                return k, None

        with ThreadPoolExecutor(max_workers=a.workers) as ex:
            for i, (k, tp) in enumerate(ex.map(one, todo), 1):
                if tp is not None:
                    cache[k] = {"hash": hh(texts[k]), "topics": tp}
                    if a.pilot:
                        print(k, [(TOPICS[t["id"]]["zh"], t["level"]) for t in tp])
                if i % 40 == 0:
                    print(f"  [{i}/{len(todo)}]", flush=True)
        if not a.pilot:
            CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=0, sort_keys=True), encoding="utf-8")
        if stopped:
            print("!! Claude 不可用 / 限额，已停：", stopped[0][:120], "；已分类的存进缓存，恢复后重跑接着做")
            sys.exit(3)
    if a.pilot:
        return
    df = Counter()
    for t in texts.values():
        b = body_of(t)
        for k in kws:
            if k in b:
                df[k] += 1
    stats = Counter()
    for p in ns:
        rel = str(p.relative_to(DTS_DIR))
        t = p.read_text(encoding="utf-8")
        if rel not in texts:
            new = BLOCK_RE.sub("", t)
            if new != t:
                p.write_text(new, encoding="utf-8")
            continue
        c = cache.get(rel, {})
        tp = c.get("topics", []) if c.get("hash") == hh(t) else []
        blk = block(tp, pick_keywords(t, kws, df, len(texts)), pick_books(t, p.relative_to(DTS_DIR), have_books))
        new = apply_block(t, blk)
        if new != t:
            p.write_text(new, encoding="utf-8")
        stats["notes"] += 1
        stats["topics"] += len(tp)
        stats["有主题"] += 1 if tp else 0
    print(f"[dts] 补附件 {copy_attachments()} 个（原项目里的 canvas / PDF，复制到副本，原件不动）")
    update_graph_config()
    update_readme(stats)
    tot, br = link_check()
    print(f"[dts] 写入 {stats['notes']} 篇；有主题 {stats['有主题']} 篇；链接检查：{tot} 条，断链 {len(br)}")
    for x in br[:20]:
        print("  断：", *x)
    if tree_hash(ORIG) != h0:
        raise SystemExit("!! 原项目 00神学课 的文件清单变了（不是本脚本改的，请核对）")
    print("[dts] 原项目 00神学课 文件清单哈希未变")


if __name__ == "__main__":
    main()

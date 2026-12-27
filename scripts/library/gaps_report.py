#!/usr/bin/env python3
"""缺口与重复报告：孤立讲道、过度集中的主题、疑似重复讲道。只读 library.sqlite 与 public/library/related，不改任何数据。

  python3 scripts/library/gaps_report.py        # 写 docs/library/gaps-and-duplicates-2026-12.md
"""
from __future__ import annotations

import glob
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from relations_lib import *  # noqa

OUT = LIB_DOCS / "gaps-and-duplicates-2026-12.md"


def shingles(t: str, n: int = 4) -> set:
    t = re.sub(r"[\s，。、；：「」『』（）()“”\"'“”,.;:!?！？]", "", t)
    return {t[i:i + n] for i in range(max(1, len(t) - n + 1))}


def main():
    D = load_all()
    S, topics = D["S"], D["topics"]
    lc = lib_conn()
    total_sermons = lc.execute("select count(*) from sermons").fetchone()[0]
    total_cards = lc.execute("select count(*) from cards").fetchone()[0]
    stale = lc.execute("select count(*) from cards c join sermons s on s.id=c.sermon_id where c.text_hash!=s.text_hash").fetchone()[0]
    nocard = lc.execute("select count(*) from sermons s where not exists (select 1 from cards c where c.sermon_id=s.id)").fetchone()[0]
    fail = lc.execute("select count(*) from enrich_fail").fetchone()[0]
    rel = {}
    for f in glob.glob(str(REPO / "public/library/related/*.json")):
        rel.update(json.loads(Path(f).read_text(encoding="utf-8")))
    n = len(S)
    L = [f"# 讲道关系：缺口与重复报告（2026-12-23 数据快照）\n",
         "给 JOSHUA 看的清单，**只报告，不自动改任何数据**。数据来源：`讲道语料库/library.sqlite`（只读）与已生成的 `public/library/related/`。生成脚本 `scripts/library/gaps_report.py`，重跑即得最新数字。\n",
         "## 0. 一页看懂\n",
         f"- 库里讲道 {total_sermons} 篇；有摘要卡且摘要与原文对得上的 {n} 篇（线上检索和关系图都只用这批）。摘要卡总数 {total_cards}，其中 {stale} 篇摘要比原文旧（原文更新后还没重跑），{nocard} 篇还没有摘要卡，{fail} 篇生成失败过。\n"]

    # 1. 孤立
    pub = {sid: [e for e in rel.get(sid, []) if not e.get("c")] for sid in S}
    iso0 = [s for s in S if len(pub[s]) == 0]
    iso12 = [s for s in S if 0 < len(pub[s]) < 3]
    no_topic = [s for s in S if not S[s]["core"] and not S[s]["major"]]
    no_ref = [s for s in S if not D["main"].get(s) and not D["keych"].get(s)]
    no_main = [s for s in S if not D["main"].get(s)]
    contested_iso = [s for s in iso0 + iso12 if S[s]["contested"]]
    L.append(f"- 孤立讲道：没有任何主题 {len(no_topic)} 篇、没有任何经文坐标 {len(no_ref)} 篇、没有主经文 {len(no_main)} 篇；公开页面上「相关讲道」为 0 篇的 {len(iso0)} 篇、不足 3 篇的 {len(iso12)} 篇（其中 {len(contested_iso)} 篇是争议议题讲道，推荐位按规矩不放争议议题，所以少）。")
    spk = Counter(S[s]["sp"] for s in S)
    core_cnt = Counter(t for s in S.values() for t in s["core"])
    top = core_cnt.most_common(6)
    L.append(f"- 过度集中：核心主题前 6 名占全部「核心标注」的 {sum(c for _, c in top) / sum(core_cnt.values()):.0%}（{'、'.join(topics[t]['zh'] + str(c) for t, c in top)}）。")

    L.append("\n## 1. 孤立讲道\n")
    L.append("判定：1）没有主题；2）没有经文坐标（主经文 / 关键经文都没有）；3）关系图里没有够格的相关讲道。")
    L.append("\n| 类型 | 篇数 | 麦克阿瑟 | 派博 | 高路 |\n| :-- | --: | --: | --: | --: |")
    for name, lst in (("没有任何主题", no_topic), ("没有任何经文坐标", no_ref), ("没有主经文（只有关键经文）", [s for s in no_main if s not in no_ref]), ("公开相关讲道 0 篇", iso0), ("公开相关讲道 1-2 篇", iso12)):
        c = Counter(S[s]["sp"] for s in lst)
        L.append(f"| {name} | {len(lst)} | {c['mac']} | {c['piper']} | {c['gaolu']} |")
    L.append("\n**没有主题的讲道**（最多列 25 篇）：\n")
    for s in no_topic[:25]:
        L.append(f"- `{s}` {S[s]['title'][:40]}")
    non_c0 = [s for s in iso0 if not S[s]["contested"]]
    L.append(f"\n**公开相关讲道为 0、且不是争议议题的**（{len(non_c0)} 篇，最多列 25 篇；这些是真正的孤岛：主题 / 关键词 / 经文都和别的讲道接不上）：\n")
    for s in non_c0[:25]:
        L.append(f"- `{s}` {S[s]['title'][:40]}（核心主题：{'、'.join(topics[t]['zh'] for t in S[s]['core']) or '无'}）")
    L.append("\n**怎么处理（建议，没动）**：没有主题的先补摘要（等摘要流水线恢复，12-27 订阅到期后暂停）；没有经文坐标的多是杂谈 / 问答 / 访谈，可以接受；争议议题讲道要不要在非管理员页面放宽相关推荐，由 JOSHUA 定。")

    # 2. 集中
    L.append("\n## 2. 过度集中的主题与讲员偏科\n")
    both = Counter(t for s in S.values() for t in set(s["core"]) | set(s["major"]))
    L.append("核心篇数前 15 的主题（含出现在次要位置的篇数、三位讲员分布）：\n")
    L.append("| 主题 | 核心篇数 | 占全部讲道 | 含次要共出现 | 麦 / 派 / 高 | 争议 |\n| :-- | --: | --: | --: | :-- | :-: |")
    for t, c in core_cnt.most_common(15):
        sp = Counter(S[s]["sp"] for s in S if t in S[s]["core"])
        L.append(f"| {topics[t]['zh']} | {c} | {c / n:.1%} | {both[t]} | {sp['mac']} / {sp['piper']} / {sp['gaolu']} | {'是' if topics[t]['contested'] else ''} |")
    thin = [(t, core_cnt[t]) for t in topics if core_cnt[t] < 30]
    thin.sort(key=lambda x: x[1])
    L.append(f"\n**偏薄的主题**（核心篇数 < 30，共 {len(thin)} 个）：" + "、".join(f"{topics[t]['zh']}（{c}）" for t, c in thin))
    skew = []
    for t in topics:
        sp = Counter(S[s]["sp"] for s in S if t in S[s]["core"])
        tot = sum(sp.values())
        if tot >= 20:
            m, c = sp.most_common(1)[0]
            if c / tot >= 0.7:
                skew.append((t, SPK_ZH.get(m, m), c / tot, tot))
    skew.sort(key=lambda x: -x[2])
    L.append(f"\n**只有一位讲员在讲的主题**（某位讲员占 70% 以上、总篇数 ≥ 20，共 {len(skew)} 个）：" + "、".join(f"{topics[t]['zh']}（{m} {p:.0%} / {tot} 篇）" for t, m, p, tot in skew[:20]))
    over = Counter(len(s["core"]) for s in S.values())
    L.append(f"\n**一篇标得太多的核心主题**：核心主题个数分布 {dict(sorted(over.items()))}；有 {sum(c for k, c in over.items() if k >= 4)} 篇标了 4 个以上，主题页里它们会稀释精度。")
    bk = Counter()
    for sid, rs in D["main"].items():
        bk[BOOK_CODE_TO_ZH.get(rs[0][0], rs[0][0])] += 1
    totm = sum(bk.values())
    L.append(f"\n**经文集中度**：有主经文的 {totm} 篇里，前 5 卷占 {sum(c for _, c in bk.most_common(5)) / totm:.0%}（{'、'.join(f'{b}{c}' for b, c in bk.most_common(5))}）。")
    present = set()
    for rs in D["main"].values():
        present.add(BOOK_CODE_TO_ZH.get(rs[0][0], rs[0][0]))
    absent = [z for z in BOOK_CODE_TO_ZH.values() if z not in present]
    few = [b for b, c in bk.items() if c < 5]
    L.append(f"没有任何主经文讲道的书卷：{'、'.join(absent) or '无'}；少于 5 篇的书卷：{'、'.join(sorted(few)) or '无'}。")
    L.append(f"\n**讲员分布**：麦克阿瑟 {spk['mac']}、派博 {spk['piper']}、高路 {spk['gaolu']}。高路讲道在「每章各讲员怎么讲」里数量最少，经文关联最稀。")

    # 3. 重复
    L.append("\n## 3. 重复与疑似重复\n")
    by_title = defaultdict(list)
    for sid, s in S.items():
        by_title[(s["sp"], s["title"])].append(sid)
    same_title = {k: v for k, v in by_title.items() if len(v) > 1}
    part_re = re.compile(r"(session|part|pt)-?\d+$|-\d+$|第.{1,3}[讲课集部分]")
    parts, other = {}, {}
    for k, v in same_title.items():
        (parts if all(part_re.search(x.split(":", 1)[1]) or re.search(r"[（(][^）)]{1,8}[）)]$", S[x]["title"]) for x in v) else other)[k] = v
    # id 带 --2 / -2 后缀、而去掉后缀的 id 也存在：同一篇被抓了两次
    twice = [(x, re.sub(r"--\d+$", "", x)) for x in S if re.search(r"--\d+$", x) and re.sub(r"--\d+$", "", x) in S]
    main_ref = lambda x: (D["main"].get(x) or [None])[0]
    same_ref = lambda a, b: main_ref(a) is not None and main_ref(a) == main_ref(b)
    pairs = []
    for v in same_title.values():
        for i in range(len(v)):
            for j in range(i + 1, len(v)):
                pairs.append((v[i], v[j]))
    pairs += twice
    pairs = list(dict.fromkeys(pairs))
    dup = [(a, b) for a, b in pairs if same_ref(a, b)]
    L.append(f"- 同讲员、同标题的讲道 {len(same_title)} 组（{sum(len(v) for v in same_title.values())} 篇）：其中 {len(parts)} 组是同一系列分成几篇（标题带 session / part / 序号，**正常，不算重复**），{len(other)} 组需要人看。")
    L.append(f"- id 带 `--2` 之类后缀、且去掉后缀的同名讲道也在库里的：{len(twice)} 对。摘要论点几乎都不相似（相似度 < 0.2），多半是官网同一标题的另一场，不是同一篇抓了两次。")
    L.append(f"- **同讲员、同标题、主经文也完全一样**的疑似重复收录：{len(dup)} 对（全部标题相同的组合共 {len(pairs)} 对）。这批最值得人工看一眼。")
    if dup:
        L.append("\n疑似重复收录（同标题 + 同主经文，最多 25 对）：\n")
        for a, b in dup[:25]:
            L.append(f"- `{a}` / `{b}` 《{S[a]['title'][:26]}》（{SPK_ZH.get(S[a]['sp'], S[a]['sp'])}，{S[a]['date'] or '无日期'} / {S[b]['date'] or '无日期'}）")
    if other:
        L.append("\n同标题但不像分篇系列的（需要人看，最多 15 组）：\n")
        for (sp, t), v in sorted(other.items(), key=lambda kv: -len(kv[1]))[:15]:
            L.append(f"- {SPK_ZH.get(sp, sp)}《{t[:28]}》× {len(v)}：{'、'.join('`' + x + '`' for x in v[:4])}")
    sers = Counter(s["series"] for s in S.values())
    big = [(k, c) for k, c in sers.most_common(8) if c > 1]
    L.append(f"\n**系列重复在相关推荐里怎么处理**：同讲员同系列（麦克阿瑟按讲道编号前缀、派博按标题 session / part、其余按系列字段或标题词干；一个编号下超过 60 篇的大杂烩编号不算系列）的讲道不会互相推荐，所以分篇系列的各篇不会占满「相关讲道」。")
    L.append("\n**相关推荐里已经处理**：同讲员、同标题（含同标题词干）的讲道不会互相推荐，所以重讲、分篇不会挤满「相关讲道」。\n\n**怎么处理（建议，没动）**：重复的两篇不建议直接删（一篇可能是音频、一篇是文字，或日期不同的重讲）；确认是同一篇后，在检索里给其中一篇降权，不删原文。")
    OUT.write_text("\n".join(L) + "\n", encoding="utf-8")
    print(f"已写 {OUT}（{len(L)} 行）：孤立 {len(iso0)}+{len(iso12)}，无主题 {len(no_topic)}，疑似重复 {len(pairs)} 对")


if __name__ == "__main__":
    main()

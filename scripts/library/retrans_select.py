#!/usr/bin/env python3
"""Windows 重转稿（R2 work/audit-redub/gaolu/）里还没被 Claude 校对的课 -> 校对清单 JSON（给 proofread_batches.sh 用）。
用法：retrans_select.py <输出.json>；打印待校对课数。"""
import json, os, sys
sys.path.insert(0, os.path.expanduser("~/Desktop/APP/圣经项目/03听到/配音室/scripts"))
import r2lib  # noqa: E402

R = os.path.expanduser("~/Desktop/APP/圣经项目/03听到/讲道语料库/")
have = {k.rsplit("/", 1)[-1][:-5] for k in r2lib.r2_list("work/audit-redub/gaolu/")}
S = json.load(open(R + "work/audit-2026-12/gaolu-retranscribe-set.json"))
F = {x["crk"]: x for x in json.load(open(R + "work/audit-2026-12/findings.json")) if x["speaker"] == "高路" and x.get("crk")}
mark = R + "work/audit-2026-12/gaolu-proofread-done.json"
done = set(json.load(open(mark))) if os.path.exists(mark) else set()
out = []
for s in S:
    st = s["stem"]
    if st in have and st not in done and st in F:
        x = F[st]
        out.append({"short": x["short"], "key": x["key"], "crk": st, "book": x["book"], "title": x["title"]})
json.dump(out, open(sys.argv[1], "w"), ensure_ascii=False)
print(len(out), f"（已出稿 {len(have)}/{len(S)}）")

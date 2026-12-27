"""笔记朗读：提到的经节后面插读和合本经文（取自 01查到 的和合本，统一来源）。

从旧 scripts/notes-tts.py 抽出（with_verses 及其依赖），路径改到 圣经项目/01查到/data/cuv。
"""
import json, re
from pathlib import Path

D = "零一二三四五六七八九"
# 朗读专用：会读错的多音字换同音字（O-34）；文字版不动
PRON = {"使徒行传": "使徒行撰", "差巴拿巴": "拆巴拿巴"}
BOOKS = {"徒": "使徒行传", "太": "马太福音", "可": "马可福音", "路": "路加福音", "约": "约翰福音", "罗": "罗马书",
         "林前": "哥林多前书", "林后": "哥林多后书", "加": "加拉太书", "弗": "以弗所书", "腓": "腓立比书", "西": "歌罗西书",
         "帖前": "帖撒罗尼迦前书", "帖后": "帖撒罗尼迦后书", "提前": "提摩太前书", "提后": "提摩太后书", "多": "提多书",
         "来": "希伯来书", "雅": "雅各书", "彼前": "彼得前书", "彼后": "彼得后书", "约壹": "约翰一书", "启": "启示录",
         "创": "创世记", "出": "出埃及记", "诗": "诗篇", "赛": "以赛亚书", "耶": "耶利米书", "珥": "约珥书", "申": "申命记",
         # 麦克阿瑟教会治理笔记（D-147）用到的其余缩写
         "利": "利未记", "民": "民数记", "书": "约书亚记", "士": "士师记", "撒上": "撒母耳记上", "撒下": "撒母耳记下",
         "王上": "列王纪上", "王下": "列王纪下", "代上": "历代志上", "代下": "历代志下", "拉": "以斯拉记", "尼": "尼希米记",
         "伯": "约伯记", "箴": "箴言", "结": "以西结书", "但": "但以理书", "何": "何西阿书", "亚": "撒迦利亚书",
         "约一": "约翰一书", "约贰": "约翰二书", "约叁": "约翰三书", "犹": "犹大书", "门": "腓利门书", "俄": "俄巴底亚书"}
ONE_CH = "犹|约贰|约叁|门|俄"  # 只有一章的书，经文只写节：「犹 22–23」
# 和合本（简体 1919，公有领域），01查到（原名 01查经）离线存的那份；找不到就报错，别悄悄不读经文
CUV = Path.home() / "Desktop/APP/圣经项目/01查到/data/cuv"  # 和合本唯一来源（01查到）
assert CUV.is_dir(), f"和合本目录不在：{CUV}"
CUV_NAME, CUV_TEXT = {}, {}
for _f in CUV.glob("[0-9A-Z]*.json"):
    _b = json.loads(_f.read_text()); CUV_NAME[_b["name"]] = _b["id"]; CUV_TEXT[_b["id"]] = _b["chapters"]
ABBR = {**BOOKS, "约一": "约翰一书", "王上": "列王纪上", "王下": "列王纪下", "撒上": "撒母耳记上", "撒下": "撒母耳记下"}
VREF = re.compile("({})\\s*(\\d+):(\\d+)(?:[-–～~](\\d+))?|(?<=[、，,和及])\\s*(\\d+):(\\d+)(?:[-–～~](\\d+))?".format(
    "|".join(sorted(set(CUV_NAME) | {k for k in ABBR if len(k) > 1}, key=len, reverse=True))))
MAXV = 4  # 超过 4 节的只读出处
# 66 卷全名都放进去：单字缩写「书」（约书亚记）不能吃掉「传道书 3:1」的末字
BOOK_RE = "|".join(sorted(set(BOOKS) | set(BOOKS.values()) | set(CUV_NAME) | {"哥林多前书", "哥林多后书"}, key=len, reverse=True))


def cn(n):
    n = int(n)
    if n < 10: return D[n]
    if n < 20: return "十" + (D[n % 10] if n % 10 else "")
    if n < 100: return D[n // 10] + "十" + (D[n % 10] if n % 10 else "")
    return D[n // 100] + "百" + (("零" + D[n % 10]) if n % 100 < 10 and n % 10 else (cn(n % 100) if n % 100 else ""))


def year_cn(y):
    return "".join(D[int(c)] for c in y)


def refs(t):
    def r(m):
        book = BOOKS.get(m.group(1) or "", m.group(1) or "")
        v = cn(m.group(3)) + (("到" + cn(m.group(5))) if m.group(5) else "")
        return f"{book}{cn(m.group(2))}章{v}节"
    t = re.sub(rf"({BOOK_RE})?\s*(\d+):(\d+)([-–～~](\d+))?", r, t)
    t = re.sub(rf"({ONE_CH})\s*(\d+)(?:[-–～~](\d+))?(?![\d:])",
               lambda m: f"{BOOKS[m[1]]}{cn(m[2])}" + (f"到{cn(m[3])}" if m[3] else "") + "节", t)
    t = re.sub(r"(\d+)\s*[-–～~]\s*(\d+)\s*(节|章)", lambda m: f"{cn(m[1])}到{cn(m[2])}{m[3]}", t)
    t = re.sub(r"(\d+)\s*章", lambda m: cn(m.group(1)) + "章", t)
    return t


def with_verses(line, seen):
    """在提到经节的那一句后面插「出处：「经文」」。续写的「、5:8」沿用前一个书名。"""
    ins, book = {}, None
    for m in VREF.finditer(line):
        if m.group(1):
            book = ABBR.get(m.group(1), m.group(1)); c, v1, v2 = m.group(2), m.group(3), m.group(4)
        elif book:
            c, v1, v2 = m.group(5), m.group(6), m.group(7)
        else:
            continue
        c, v1 = int(c), int(v1); v2 = int(v2 or v1)
        s, e = m.start(), m.end()
        if re.match(r"\s*[：:，,]?\s*(说：?|记着：)?「", line[e:]) or re.search(r"」\s*[（(]?$", line[max(0, s - 3):s]):
            continue  # 笔记里已经引了原文
        if not 1 <= v2 - v1 + 1 <= MAXV or (book, c, v1, v2) in seen or book not in CUV_NAME:
            continue
        ch = CUV_TEXT[CUV_NAME[book]]
        if c > len(ch) or v2 > len(ch[c - 1]):
            continue
        seen.add((book, c, v1, v2))
        text = re.sub(r"〔.*?〕", "", "".join(ch[c - 1][v1 - 1:v2])).strip().rstrip("，；：、")
        if not re.search(r"[。！？」』]$", text):
            text += "。"
        ref = f"{book} {c}:{v1}" + (f"-{v2}" if v2 > v1 else "")
        # 「提前 5:17：转述……」→ 冒号后直接接经文，不再重复出处
        if (k := re.match(r"\s*[：:]", line[e:])):
            ins.setdefault(e + k.end(), []).append(f"「{text}」")
            continue
        # 否则插在这一句末尾；出处是句号后面的括号（「…。（徒 2:47）」）就插在括号后
        if re.search(r"[。！？]\s*[（(][^（）()]*$", line[:s]) and (k := line.find("）", e)) >= 0:
            at = k + 1
        else:
            k = re.search(r"[。！？]」?", line[e:])
            at = e + k.end() if k else len(line)
        ins.setdefault(at, []).append(f"{ref}：「{text}」")
    for at in sorted(ins, reverse=True):
        line = line[:at] + "".join(ins[at]) + line[at:]
    return line



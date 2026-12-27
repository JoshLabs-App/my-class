"""中文和合本（CUV）书卷名与常见圣经人名：配音前把英文名换成中文读法。

只用于朗读文本（spoken），不改译文本身。
"""
import re

BOOKS = [
    ("创世记", "Genesis|Gen"), ("出埃及记", "Exodus|Exod?"), ("利未记", "Leviticus|Lev"),
    ("民数记", "Numbers|Num"), ("申命记", "Deuteronomy|Deut?"), ("约书亚记", "Joshua|Josh"),
    ("士师记", "Judges|Judg"), ("路得记", "Ruth"),
    ("撒母耳记上", "(?:1|I|First) ?Samuel|1 ?Sam"), ("撒母耳记下", "(?:2|II|Second) ?Samuel|2 ?Sam"),
    ("列王纪上", "(?:1|I|First) ?Kings|1 ?Kgs"), ("列王纪下", "(?:2|II|Second) ?Kings|2 ?Kgs"),
    ("历代志上", "(?:1|I|First) ?Chronicles|1 ?Chr"), ("历代志下", "(?:2|II|Second) ?Chronicles|2 ?Chr"),
    ("以斯拉记", "Ezra"), ("尼希米记", "Nehemiah|Neh"), ("以斯帖记", "Esther|Esth?"),
    ("约伯记", "Job"), ("诗篇", "Psalms?|Pss?"), ("箴言", "Proverbs|Prov"),
    ("传道书", "Ecclesiastes|Eccl?"), ("雅歌", "Song of Solomon|Song of Songs|Song"),
    ("以赛亚书", "Isaiah|Isa"), ("耶利米书", "Jeremiah|Jer"), ("耶利米哀歌", "Lamentations|Lam"),
    ("以西结书", "Ezekiel|Ezek?"), ("但以理书", "Daniel|Dan"), ("何西阿书", "Hosea|Hos"),
    ("约珥书", "Joel"), ("阿摩司书", "Amos"), ("俄巴底亚书", "Obadiah|Obad?"), ("约拿书", "Jonah"),
    ("弥迦书", "Micah|Mic"), ("那鸿书", "Nahum|Nah"), ("哈巴谷书", "Habakkuk|Hab"),
    ("西番雅书", "Zephaniah|Zeph"), ("哈该书", "Haggai|Hag"), ("撒迦利亚书", "Zechariah|Zech"),
    ("玛拉基书", "Malachi|Mal"),
    ("马太福音", "Matthew|Matt?"), ("马可福音", "Mark"), ("路加福音", "Luke"),
    ("约翰福音", "John|Jn"), ("使徒行传", "Acts"), ("罗马书", "Romans|Rom"),
    ("哥林多前书", "(?:1|I|First) ?Corinthians|1 ?Cor"), ("哥林多后书", "(?:2|II|Second) ?Corinthians|2 ?Cor"),
    ("加拉太书", "Galatians|Gal"), ("以弗所书", "Ephesians|Eph"), ("腓立比书", "Philippians|Phil"),
    ("歌罗西书", "Colossians|Col"),
    ("帖撒罗尼迦前书", "(?:1|I|First) ?Thessalonians|1 ?Thess?"), ("帖撒罗尼迦后书", "(?:2|II|Second) ?Thessalonians|2 ?Thess?"),
    ("提摩太前书", "(?:1|I|First) ?Timothy|1 ?Tim"), ("提摩太后书", "(?:2|II|Second) ?Timothy|2 ?Tim"),
    ("提多书", "Titus"), ("腓利门书", "Philemon|Phlm"), ("希伯来书", "Hebrews|Heb"),
    ("雅各书", "James|Jas"), ("彼得前书", "(?:1|I|First) ?Peter|1 ?Pet"), ("彼得后书", "(?:2|II|Second) ?Peter|2 ?Pet"),
    ("约翰一书", "(?:1|I|First) ?John|1 ?Jn"), ("约翰二书", "(?:2|II|Second) ?John|2 ?Jn"),
    ("约翰三书", "(?:3|III|Third) ?John|3 ?Jn"), ("犹大书", "Jude"), ("启示录", "Revelation|Rev"),
]

# 常见圣经人物 / 地名（和合本译名）
NAMES = [
    ("耶稣", "Jesus"), ("基督", "Christ"), ("亚当", "Adam"), ("夏娃", "Eve"), ("该隐", "Cain"),
    ("亚伯", "Abel"), ("挪亚", "Noah"), ("亚伯拉罕", "Abraham"), ("撒拉", "Sarah"), ("以撒", "Isaac"),
    ("雅各", "Jacob"), ("约瑟", "Joseph"), ("摩西", "Moses"), ("亚伦", "Aaron"), ("约书亚", "Joshua"),
    ("大卫", "David"), ("所罗门", "Solomon"), ("以利亚", "Elijah"), ("以赛亚", "Isaiah"),
    ("耶利米", "Jeremiah"), ("以西结", "Ezekiel"), ("但以理", "Daniel"), ("约拿", "Jonah"),
    ("约伯", "Job"), ("彼得", "Peter"), ("保罗", "Paul"), ("约翰", "John"), ("雅各", "James"),
    ("马太", "Matthew"), ("路加", "Luke"), ("马可", "Mark"), ("提摩太", "Timothy"), ("提多", "Titus"),
    ("巴拿巴", "Barnabas"), ("司提反", "Stephen"), ("马利亚", "Mary"), ("拉撒路", "Lazarus"),
    ("犹大", "Judas"), ("希律", "Herod"), ("彼拉多", "Pilate"), ("耶和华", "Jehovah|Yahweh"),
    ("耶路撒冷", "Jerusalem"), ("以色列", "Israel"), ("伯利恒", "Bethlehem"), ("加利利", "Galilee"),
    ("埃及", "Egypt"), ("巴比伦", "Babylon"), ("罗马", "Rome"), ("以弗所", "Ephesus"), ("哥林多", "Corinth"),
    ("各各他", "Golgotha|Calvary"), ("锡安", "Zion"), ("西奈", "Sinai"),
]

_BOOK = [(zh, re.compile(r"(?<![A-Za-z])(?:" + en + r")\.?(?![A-Za-z])")) for zh, en in BOOKS]
_NAME = [(zh, re.compile(r"(?<![A-Za-z])(?:" + en + r")(?:’s|'s)?(?![A-Za-z])")) for zh, en in NAMES]
# 需要后随章节数字才算书卷名（避免把 "Mark" / "Job" / "John" 等人名误当书卷）
_REF_AFTER = r"(?=\s?\d{1,3}\s?(?:[:：]|章))"


def chinese_names(text):
    """书卷名（后随章节时）与人名换成和合本中文。"""
    # 括注里的纯英文/希腊文转写（如（Jehovah）（Christos，Mashiach））朗读时会变成外语，直接略去
    text = re.sub(r"\s?[（(［\[〔][A-Za-zāēīōūēōĀ-ž\s,，.;:'’\-/]+[）)］\]〕]", "", text)
    text = expand_abbreviations(text)
    for zh, pattern in _BOOK:
        text = re.sub(pattern.pattern + r"\s?" + _REF_AFTER.replace("\\s?", ""), zh, text)
    for zh, pattern in _NAME:
        text = pattern.sub(zh, text)
    return text


# 笔记里的书卷简称（"提前 3:1"、"徒 20:29–30"）→ 和合本全名，再交给中文数字读法
ABBR = {"徒": "使徒行传", "太": "马太福音", "可": "马可福音", "路": "路加福音", "约": "约翰福音", "罗": "罗马书",
        "林前": "哥林多前书", "林后": "哥林多后书", "加": "加拉太书", "弗": "以弗所书", "腓": "腓立比书", "西": "歌罗西书",
        "帖前": "帖撒罗尼迦前书", "帖后": "帖撒罗尼迦后书", "提前": "提摩太前书", "提后": "提摩太后书", "多": "提多书",
        "来": "希伯来书", "雅": "雅各书", "彼前": "彼得前书", "彼后": "彼得后书", "约壹": "约翰一书", "约一": "约翰一书",
        "启": "启示录", "创": "创世记", "出": "出埃及记", "诗": "诗篇", "赛": "以赛亚书", "耶": "耶利米书",
        "珥": "约珥书", "申": "申命记", "利": "利未记", "民": "民数记", "书": "约书亚记", "士": "士师记",
        "撒上": "撒母耳记上", "撒下": "撒母耳记下", "王上": "列王纪上", "王下": "列王纪下", "代上": "历代志上",
        "代下": "历代志下", "拉": "以斯拉记", "尼": "尼希米记", "伯": "约伯记", "箴": "箴言", "结": "以西结书",
        "但": "但以理书", "何": "何西阿书", "亚": "撒迦利亚书", "犹": "犹大书", "门": "腓利门书", "俄": "俄巴底亚书"}
_AFTER = r"\s?(?=\d{1,3}(?:[:：]|\s?章))"
_MULTI = "|".join(sorted((k for k in ABBR if len(k) > 1), key=len, reverse=True))
_SINGLE = "|".join(k for k in ABBR if len(k) == 1)
# 双字简称（提前、林后…）任何位置都认；单字简称（约、出、来…）只在句首/标点/「在看见读与和及从至」后才认
_ABBR_RE = re.compile(r"(" + _MULTI + r")" + _AFTER + r"|(?:(?<![\u4e00-\u9fff])|(?<=[在看见读与和及从至、；]))(" + _SINGLE + r")" + _AFTER)


def expand_abbreviations(text):
    """书卷简称仅在后随「章:节」时展开，避免误伤「约翰」「出来」等普通词。"""
    return _ABBR_RE.sub(lambda m: ABBR[m[1] or m[2]], text)

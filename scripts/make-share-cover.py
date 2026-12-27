#!/usr/bin/env python3
"""课外页微信分享封面（600×600 深棕金框 / 玫瑰金框），所有课外页共用这一份版式。
用法: python3 scripts/make-share-cover.py 输出.png "标题行1|标题行2" "副标题" "底行" [rose]
"""
import sys
from PIL import Image, ImageDraw, ImageFont
out, title, sub, foot = sys.argv[1:5]
theme = sys.argv[5] if len(sys.argv) > 5 else 'default'
THEMES = {
    'default': {
        'top': (0x5a, 0x2e, 0x16),
        'bot': (0x40, 0x20, 0x0f),
        'border': (160, 128, 70),
        'kicker': (212, 170, 90),
        'title': (254, 248, 233),
        'sub': (233, 217, 184),
        'foot': (200, 185, 160),
    },
    'rose': {
        'top': (0x88, 0x3d, 0x58),
        'bot': (0x60, 0x24, 0x3a),
        'border': (230, 185, 198),
        'kicker': (247, 206, 220),
        'title': (255, 247, 249),
        'sub': (244, 218, 228),
        'foot': (224, 194, 206),
    },
}
pal = THEMES.get(theme, THEMES['default'])
W = 600
im = Image.new('RGB', (W, W)); d = ImageDraw.Draw(im)
for y in range(W):
    t = y / W
    d.line([(0, y), (W, y)], fill=tuple(int(pal['top'][i] + (pal['bot'][i] - pal['top'][i]) * t) for i in range(3)))
d.rectangle([36, 36, 564, 564], outline=pal['border'], width=2)
F = lambda s, i=1: ImageFont.truetype('/System/Library/Fonts/Supplemental/Songti.ttc', s, index=i)
def c(t, y, f, col):
    d.text(((W - d.textlength(t, font=f)) / 2, y), t, font=f, fill=col)
lines = title.split('|')
size = 66 if max(len(l) for l in lines) <= 6 else 56
y0 = 200 if len(lines) == 2 else 240
c('听到 · 课外', 110, F(26), pal['kicker'])
for i, l in enumerate(lines):
    c(l, y0 + i * (size + 19), F(size, 0), pal['title'])
d.rectangle([250, 382, 350, 384], fill=pal['kicker'])
c(sub, 410, F(30), pal['sub'])
c(foot, 480, F(22), pal['foot'])
im.save(out, optimize=True)

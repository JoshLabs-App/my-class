#!/usr/bin/env node
/**
 * 字体分片（TingdaoTitle-Bold 790KB → core 首屏片 + ext 扩展片）、封面字体 WOFF2 与讲员台前图 WebP 转换器。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_DIR = path.join(ROOT, 'public/app');
const SPEAKERS_DIR = path.join(ROOT, 'public/covers/speakers');

function collectCoreChars() {
  const chars = new Set();
  const addText = (s) => {
    for (const ch of String(s || '')) chars.add(ch);
  };
  // ASCII + 常见中文标点 + 仅真正在 .hero-title / .nav-title-large / .section-title 等大标题字体出现的高频字
  for (let cp = 0x20; cp <= 0x7e; cp++) chars.add(String.fromCodePoint(cp));
  addText('·—–…「」『』《》〈〉（）【】、。，；：？！""\'\'•×÷％℃');
  addText(
    '听到书卷课外我的全部讲员专辑新上架最近火的大家都在听继续上次听道从一卷书开始主日希望圣经教会高路高牧师罗比麦克阿瑟寇绍涵约翰派博离线下载收藏笔记收听记录搜索热门主题文字版播放器文稿同屏按章按讲员概论绪论我在学的系列听友动态释经读本每日一句第课场年听道笔记共总篇讲集'
  );

  const zh = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/v2/catalog-zh.json'), 'utf8'));
  for (const sp of zh.speakers || []) {
    addText(sp.name);
    addText(sp.fullName);
  }
  for (const mod of zh.readingModules || []) {
    addText(mod.title);
  }
  const latestDays = [];
  for (const b of zh.books || []) {
    addText(b.name);
    addText(b.initial);
    for (const s of b.series || []) {
      for (const l of s.lessons || []) {
        if (l.day && l.audioUrl && b.category !== '笔记') latestDays.push([l.day, l.title]);
      }
    }
  }
  latestDays.sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
  for (const [, title] of latestDays.slice(0, 6)) addText(title);
  return [...chars].map((c) => c.codePointAt(0)).filter((cp) => cp >= 0x20).sort((a, b) => a - b);
}

function toUnicodeRanges(cps) {
  if (!cps.length) return '';
  const ranges = [];
  let start = cps[0];
  let prev = cps[0];
  for (let i = 1; i < cps.length; i++) {
    if (cps[i] === prev + 1) {
      prev = cps[i];
    } else {
      ranges.push(start === prev ? `U+${start.toString(16).toUpperCase()}` : `U+${start.toString(16).toUpperCase()}-${prev.toString(16).toUpperCase()}`);
      start = prev = cps[i];
    }
  }
  ranges.push(start === prev ? `U+${start.toString(16).toUpperCase()}` : `U+${start.toString(16).toUpperCase()}-${prev.toString(16).toUpperCase()}`);
  return ranges.join(', ');
}

function runFontTools(pyCode, args = []) {
  const res = spawnSync('uvx', ['--from', 'fonttools[woff]', 'python', '-c', pyCode, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  if (res.status !== 0) {
    throw new Error(`fonttools 执行失败:\n${res.stderr || res.stdout}`);
  }
  return res.stdout;
}

const wantCoreCps = collectCoreChars();
const titleSrc = path.join(APP_DIR, 'TingdaoTitle-Bold.woff2');
const titleCoreOut = path.join(APP_DIR, 'TingdaoTitle-Bold-core-v2.woff2');
const titleExtOut = path.join(APP_DIR, 'TingdaoTitle-Bold-ext-v2.woff2');

const pyScript = `
import json, sys
from fontTools.ttLib import TTFont
from fontTools.subset import main as subset_main

src, core_out, ext_out = sys.argv[1], sys.argv[2], sys.argv[3]
want = set(json.loads(sys.argv[4]))
f = TTFont(src)
cmap = set(f.getBestCmap().keys())
core_cps = sorted(cmap & want)
ext_cps = sorted(cmap - set(core_cps))

def to_ranges(cps):
    if not cps:
        return ''
    out = []
    a = b = cps[0]
    for cp in cps[1:]:
        if cp == b + 1:
            b = cp
        else:
            out.append(f'U+{a:X}' if a == b else f'U+{a:X}-{b:X}')
            a = b = cp
    out.append(f'U+{a:X}' if a == b else f'U+{a:X}-{b:X}')
    return ', '.join(out)

def make_sub(cps, out_path):
    uc = ','.join(f'U+{cp:X}' for cp in cps)
    subset_main([src, f'--unicodes={uc}', f'--output-file={out_path}', '--flavor=woff2', '--layout-features=*', '--no-hinting'])

make_sub(core_cps, core_out)
make_sub(ext_cps, ext_out)
print(json.dumps({
    'total': len(cmap),
    'core_n': len(core_cps),
    'ext_n': len(ext_cps),
    'core_range': to_ranges(core_cps),
    'ext_range': to_ranges(ext_cps),
}))
`;

const splitInfo = JSON.parse(runFontTools(pyScript, [titleSrc, titleCoreOut, titleExtOut, JSON.stringify(wantCoreCps)]));
console.log(
  `[font] TingdaoTitle-Bold 拆片完成: total=${splitInfo.total}, core=${splitInfo.core_n} (${(fs.statSync(titleCoreOut).size / 1024).toFixed(1)} KB), ext=${splitInfo.ext_n} (${(fs.statSync(titleExtOut).size / 1024).toFixed(1)} KB)`,
);

const fontsCss = [
  '/* 听到（Tingdao）大标题字体异步样式表：core 首屏核心字（~133KB），ext 扩展冷门字（按需拉取） */',
  '@font-face {',
  "  font-family: 'TingdaoTitle';",
  "  src: url('/app/TingdaoTitle-Bold-core-v2.woff2?v=v2') format('woff2');",
  '  font-weight: 600 700;',
  '  font-display: swap;',
  `  unicode-range: ${splitInfo.core_range};`,
  '}',
  '@font-face {',
  "  font-family: 'TingdaoTitle';",
  "  src: url('/app/TingdaoTitle-Bold-ext-v2.woff2?v=v2') format('woff2');",
  '  font-weight: 600 700;',
  '  font-display: swap;',
  `  unicode-range: ${splitInfo.ext_range};`,
  '}',
  '',
].join('\n');
fs.writeFileSync(path.join(APP_DIR, 'fonts-v2.css'), fontsCss, 'utf8');
console.log(`[font] 写入 public/app/fonts-v2.css (${(Buffer.byteLength(fontsCss) / 1024).toFixed(1)} KB)`);

// 封面字体 TTF -> WOFF2
const coverPy = `
import sys
from fontTools.subset import main as subset_main
for src, out in zip(sys.argv[1::2], sys.argv[2::2]):
    subset_main([src, '--unicodes=*', f'--output-file={out}', '--flavor=woff2', '--layout-features=*'])
`;
runFontTools(coverPy, [
  path.join(APP_DIR, 'TingdaoCover-Bold.ttf'),
  path.join(APP_DIR, 'TingdaoCover-Bold.woff2'),
  path.join(APP_DIR, 'TingdaoCover-Regular.ttf'),
  path.join(APP_DIR, 'TingdaoCover-Regular.woff2'),
]);
for (const name of ['TingdaoCover-Bold.woff2', 'TingdaoCover-Regular.woff2']) {
  console.log(`[font] ${name}: ${(fs.statSync(path.join(APP_DIR, name)).size / 1024).toFixed(1)} KB`);
}

// 讲员台前图 JPG -> WebP
let jpgTotal = 0;
let webpTotal = 0;
for (const file of fs.readdirSync(SPEAKERS_DIR).filter((f) => f.endsWith('.jpg'))) {
  const src = path.join(SPEAKERS_DIR, file);
  const dst = path.join(SPEAKERS_DIR, file.replace(/\.jpg$/, '.webp'));
  const r = spawnSync('/opt/homebrew/bin/cwebp', ['-q', '82', '-quiet', src, '-o', dst], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`cwebp 失败 ${file}: ${r.stderr}`);
  jpgTotal += fs.statSync(src).size;
  webpTotal += fs.statSync(dst).size;
}
console.log(`[webp] 讲员台前图转换完成: ${(jpgTotal / 1024).toFixed(1)} KB JPG -> ${(webpTotal / 1024).toFixed(1)} KB WebP`);

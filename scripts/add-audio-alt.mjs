#!/usr/bin/env node
/**
 * 给一期节目加 / 改一个版本音频（audioAlts），并刷新 public/data/v2/version.json 的 sha256 / bytes / gzipBytes（D-322）。
 * 播放页有 ≥2 个版本时自动出现切换控件（src/sheets-and-player.ts altSwitchHtml），不用改界面代码。
 *
 * 用法（项目根目录）：
 *   node scripts/add-audio-alt.mjs --lesson strange_fire_06 --label 潮语 \
 *     --url audio/gty/strange_fire_06-teochew.m4a --dur 3000 [--note "AI 潮语朗读（试验版）"] [--file 本机.m4a]
 *   --lesson  课 id 或其中一段（只能命中一课）；--file 给了就用 ffprobe 量时长（覆盖 --dur）
 *   --remove  删掉这个 label 的版本
 * 音频本体先传 R2 myclass-audio 桶同名 key（td-audio.askbible.me/<url> 可播），再跑本脚本。
 *
 * 同一份改动也写进 public/data/books-final.json（及 books-gty.json）：iOS 2.0.x 原生版读的是线上
 * td.askbible.me/data/books-final.json 的 audioAlts，只改 catalog-zh 原生版就看不到新版本（O-238）。
 * 按默认版 audioUrl 匹配同一课。
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const arg = (k) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const CAT = 'public/data/v2/catalog-zh.json';
const VER = 'public/data/v2/version.json';
const lessonQ = arg('lesson');
const label = arg('label');
if (!lessonQ || !label) throw new Error('需要 --lesson 和 --label');

const doc = JSON.parse(fs.readFileSync(CAT, 'utf8'));
const hits = [];
(function walk(o) {
  if (Array.isArray(o)) return o.forEach(walk);
  if (o && typeof o === 'object') {
    if (typeof o.id === 'string' && o.audioUrl && o.id.includes(lessonQ)) hits.push(o);
    Object.values(o).forEach(walk);
  }
})(doc);
if (hits.length !== 1) throw new Error(`--lesson ${lessonQ} 命中 ${hits.length} 课，要正好 1 课`);
const l = hits[0];
const alts = (l.audioAlts ||= []);
const at = alts.findIndex((a) => a.label === label);

if (process.argv.includes('--remove')) {
  if (at >= 0) alts.splice(at, 1);
  if (!alts.length) delete l.audioAlts;
} else {
  const url = arg('url');
  if (!url || !/^audio\//.test(url)) throw new Error('--url 要写 audio/ 开头的相对路径');
  let dur = Number(arg('dur') || 0);
  const file = arg('file');
  if (file) {
    dur = Math.round(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })));
  }
  if (!(dur > 0)) throw new Error('需要 --dur 或 --file');
  const alt = { label, audioUrl: url, dur, ...(arg('note') ? { note: arg('note') } : {}) };
  if (at >= 0) alts[at] = alt;
  else alts.push(alt);
}

// 原生旧版读的数据（books-final.json 紧凑写法；books-gty.json 是 build-gty-dub.py 的中间产物，缩进写法）
const LEGACY = [
  ['public/data/books-final.json', (d) => JSON.stringify(d)],
  ['public/data/books-gty.json', (d) => JSON.stringify(d, null, 2) + '\n'],
];
let legacyHits = 0;
for (const [file, dump] of LEGACY) {
  if (!fs.existsSync(file)) continue;
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  const same = [];
  (function walk(o) {
    if (Array.isArray(o)) return o.forEach(walk);
    if (o && typeof o === 'object') {
      if (o.audioUrl === l.audioUrl && (o.lesson || o.id)) same.push(o);
      else Object.values(o).forEach(walk);
    }
  })(d);
  for (const o of same) {
    if (l.audioAlts?.length) o.audioAlts = structuredClone(l.audioAlts);
    else delete o.audioAlts;
  }
  if (same.length) fs.writeFileSync(file, dump(d));
  if (file.endsWith('books-final.json')) legacyHits = same.length;
}
if (legacyHits !== 1) throw new Error(`books-final.json 按 audioUrl ${l.audioUrl} 命中 ${legacyHits} 课，要正好 1 课（iOS 原生旧版读它）`);
// iOS 安装包内置副本与 books-final.json 必须一致（build.mjs 会校验）
execFileSync('node', ['scripts/build-ios-data.mjs'], { stdio: 'inherit' });

const raw = JSON.stringify(doc);
fs.writeFileSync(CAT, raw);
const ver = JSON.parse(fs.readFileSync(VER, 'utf8'));
const buf = Buffer.from(raw);
Object.assign(ver.zh, {
  sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  bytes: buf.length,
  gzipBytes: zlib.gzipSync(buf, { level: 9 }).length,
});
fs.writeFileSync(VER, JSON.stringify(ver));
console.log(`${l.title}：${[l.audioLabel || '中文', ...(l.audioAlts || []).map((a) => a.label)].join(' / ')}`);

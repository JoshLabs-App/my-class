#!/usr/bin/env node
/**
 * 从 public/data/v2/catalog-zh.json 提取 WOMEN-V2 / WOMEN-V4 引用的全部短链真实音频直链与片头秒数，
 * 生成离线静态文件 audios-map.json，确保点击讲道卡片与时间节切片即刻本页直放。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AUDIO_HOST = 'https://td-audio.askbible.me/';

function cleanAudioUrl(raw) {
  let s = String(raw || '').trim().replace(/&quot;.*$/i, '').replace(/#.*$/, '').replace(/["'\s]+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = AUDIO_HOST + s.replace(/^\/+/, '').replace(/\?v=[\w-]+$/, '');
  try {
    const u = new URL(s);
    if (/\.r2\.dev$/i.test(u.hostname)) return AUDIO_HOST + u.pathname.replace(/^\/+/, '');
    return u.href;
  } catch {
    return '';
  }
}

const TARGETS = [
  { dir: 'WOMEN-V2', files: ['WOMEN-V2/data-ot.js', 'WOMEN-V2/data-nt.js'] },
  { dir: 'WOMEN-V4', files: ['WOMEN-V4/data-m1.js', 'WOMEN-V4/data-m2.js', 'WOMEN-V4/data-m3.js'] },
];

const targetNeeded = new Map();
const allNeeded = new Set();
for (const t of TARGETS) {
  const dirPath = path.join(ROOT, t.dir);
  if (!fs.existsSync(dirPath)) continue;
  const needed = new Set();
  for (const fn of t.files) {
    const abs = path.join(ROOT, fn);
    if (!fs.existsSync(abs)) continue;
    const txt = fs.readFileSync(abs, 'utf8');
    for (const m of txt.matchAll(/https:\/\/td\.askbible\.me\/(\d+\/\d+)/g)) {
      needed.add(m[1]);
      allNeeded.add(m[1]);
    }
  }
  targetNeeded.set(t.dir, needed);
}

const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/v2/catalog-zh.json'), 'utf8'));
const catalogByShort = new Map();
for (const book of cat.books || []) {
  for (const ser of book.series || []) {
    for (const lesson of ser.lessons || []) {
      const sh = lesson.short;
      if (!sh || !allNeeded.has(sh)) continue;
      const src = cleanAudioUrl(lesson.audioUrl);
      if (!src || !src.startsWith('https://')) {
        throw new Error(`Invalid audioUrl for short ${sh}: ${lesson.audioUrl}`);
      }
      catalogByShort.set(sh, {
        src,
        startSec: Number(lesson.startSec || 0),
        dur: Number(lesson.audioDur || 0),
      });
    }
  }
}

for (const t of TARGETS) {
  const needed = targetNeeded.get(t.dir);
  if (!needed) continue;
  const map = {};
  for (const sh of needed) {
    if (catalogByShort.has(sh)) map[sh] = catalogByShort.get(sh);
  }
  const missing = [...needed].filter((s) => !map[s]);
  if (missing.length) {
    throw new Error(`Missing short audio entries in ${t.dir}: ${missing.join(', ')}`);
  }
  const outPath = path.join(ROOT, t.dir, 'audios-map.json');
  const sorted = Object.fromEntries(Object.keys(map).sort().map((k) => [k, map[k]]));
  fs.writeFileSync(outPath, JSON.stringify(sorted), 'utf8');
  const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
  console.log(`✅ ${t.dir}/audios-map.json 生成完成：${Object.keys(sorted).length} 条直链 (${kb} KB)`);
}

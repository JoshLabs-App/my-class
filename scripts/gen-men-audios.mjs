#!/usr/bin/env node
/**
 * 从 public/data/v2/catalog-zh.json 提取 MEN-LIFE 与 MEN-PORTRAITS 引用的全部短链真实音频直链与片头秒数，
 * 生成离线静态文件 audios-map.json，确保点击讲道卡片即刻本页直放且零死链。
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

const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/v2/catalog-zh.json'), 'utf8'));
const catalogByShort = new Map();
for (const book of cat.books || []) {
  for (const ser of book.series || []) {
    for (const lesson of ser.lessons || []) {
      if (lesson.short) catalogByShort.set(lesson.short, lesson);
    }
  }
}

const TARGETS = [
  { dir: 'MEN-LIFE', files: ['data-m1.js', 'data-m2.js', 'data-m3.js'] },
  { dir: 'MEN-PORTRAITS', files: ['data-ot.js', 'data-nt.js'] },
];

for (const t of TARGETS) {
  const dirPath = path.join(ROOT, t.dir);
  const needed = new Set();
  for (const fn of t.files) {
    const txt = fs.readFileSync(path.join(dirPath, fn), 'utf8');
    for (const m of txt.matchAll(/https:\/\/td\.askbible\.me\/(\d+\/\d+)/g)) {
      needed.add(m[1]);
    }
  }
  const map = {};
  const missing = [];
  for (const sh of [...needed].sort()) {
    const lesson = catalogByShort.get(sh);
    if (!lesson) {
      missing.push(sh);
      continue;
    }
    const src = cleanAudioUrl(lesson.audioUrl);
    if (!src || !src.startsWith('https://')) {
      missing.push(`${sh}(empty audioUrl)`);
      continue;
    }
    map[sh] = {
      src,
      startSec: Number(lesson.startSec || 0),
      dur: Number(lesson.audioDur || 0),
    };
  }
  if (missing.length) {
    throw new Error(`Missing short audio entries (${t.dir}): ${missing.join(', ')}`);
  }
  const outPath = path.join(dirPath, 'audios-map.json');
  fs.writeFileSync(outPath, JSON.stringify(map), 'utf8');
  const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
  console.log(`✅ ${t.dir}/audios-map.json 生成完成：${Object.keys(map).length} 条直链 (${kb} KB)`);
}

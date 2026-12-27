/**
 * 给中文目录里还没短号的《笔记》系列补号（append-only：short-ids.json 里已有的 1–161 号一条不动）。
 * 表按 v2 目录的 book.key / lesson.key 存（与 assign-short-ids.mjs 同一套 hashKey），
 * 并把 shortId / short 写回 catalog-zh.json，再刷新 version.json 的 sha256 / bytes / gzipBytes。
 *
 *   node scripts/assign-note-short-ids.mjs          # 补号并写回
 *   node scripts/assign-note-short-ids.mjs --dry    # 只看会加哪些
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

export function assignNoteShortIds(root, { dry = false } = {}) {
  const idsFile = path.join(root, 'public/data/short-ids.json');
  const catFile = path.join(root, 'public/data/v2/catalog-zh.json');
  const verFile = path.join(root, 'public/data/v2/version.json');
  const table = JSON.parse(fs.readFileSync(idsFile, 'utf8'));
  table.b ||= {}; table.l ||= {}; table.s ||= {};
  const cat = JSON.parse(fs.readFileSync(catFile, 'utf8'));

  let nextBook = Math.max(0, ...Object.values(table.b)) + 1;
  let books = 0, lessons = 0;
  for (const b of cat.books) {
    const all = b.series.flatMap((s) => s.lessons);
    if (!all.some((l) => !l.short && !table.l[l.key])) {
      // 已有号：只把表里的号回填到目录（目录与表不一致时以表为准）
      if (!b.shortId && table.b[b.key]) b.shortId = table.b[b.key];
      for (const l of all) if (!l.short && table.l[l.key]) l.short = table.l[l.key];
      continue;
    }
    if (!table.b[b.key]) { table.b[b.key] = nextBook++; books++; }
    const n = table.b[b.key];
    b.shortId = n;
    let next = Math.max(0, ...Object.values(table.l).filter((v) => v.startsWith(`${n}/`)).map((v) => Number(v.split('/')[1]))) + 1;
    for (const l of all) {
      if (!table.l[l.key]) { table.l[l.key] = `${n}/${next++}`; lessons++; }
      l.short = table.l[l.key];
    }
  }
  if (!dry && (books || lessons)) {
    fs.writeFileSync(idsFile, JSON.stringify({ b: table.b, l: table.l, s: table.s }) + '\n');
    const buf = Buffer.from(JSON.stringify(cat));
    fs.writeFileSync(catFile, buf);
    const ver = JSON.parse(fs.readFileSync(verFile, 'utf8'));
    ver.zh = { ...ver.zh, sha256: crypto.createHash('sha256').update(buf).digest('hex'), bytes: buf.length, gzipBytes: gzipSync(buf, { level: 9 }).length };
    fs.writeFileSync(verFile, JSON.stringify(ver));
  }
  return { books, lessons };
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const r = assignNoteShortIds(root, { dry: process.argv.includes('--dry') });
  console.log(`补号：${r.books} 卷 / ${r.lessons} 课`);
}

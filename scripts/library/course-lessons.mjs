#!/usr/bin/env node
// 把专题课（MEN-LIFE / WOMEN-V4 / MEN-PORTRAITS / WOMEN-V2）的课程数据读成 JSON：{course, lessons:[{n,title,scriptures,related,audios}]}
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const COURSES = {
  'MEN-LIFE': { lessonsKey: 'MenLifeLessons', files: ['data-m1.js', 'data-m2.js', 'data-m3.js'], gender: 'men' },
  'WOMEN-V4': { lessonsKey: 'WomenV4Lessons', files: ['data-m1.js', 'data-m2.js', 'data-m3.js'], gender: 'women' },
  'MEN-PORTRAITS': { lessonsKey: '', files: ['data-nt.js', 'data-ot.js'], gender: 'men' },
  'WOMEN-V2': { lessonsKey: '', files: ['data-nt.js', 'data-ot.js'], gender: 'women' },
};

export function loadCourse(name) {
  const cfg = COURSES[name];
  const ctx = vm.createContext({ window: {} });
  ctx.window = ctx;
  for (const f of ['data-meta.js', ...cfg.files]) {
    const p = path.join(ROOT, name, f);
    if (fs.existsSync(p)) vm.runInContext(fs.readFileSync(p, 'utf8'), ctx, { filename: p });
  }
  const lists = Object.entries(ctx).filter(([k, v]) => Array.isArray(v) && v.length && v[0] && typeof v[0].n !== 'undefined');
  const lessons = lists.flatMap(([, v]) => v);
  return lessons
    .map((l) => ({
      n: l.n,
      title: l.title,
      scriptures: [...(l.scriptures || []), ...(l.coreScriptures || [])],
      related: l.relatedScriptures || [],
      audios: (l.audios || []).map((a) => a.url),
    }))
    .sort((a, b) => a.n - b.n);
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1] || '')) {
  const out = {};
  for (const name of Object.keys(COURSES)) out[name] = { gender: COURSES[name].gender, lessons: loadCourse(name) };
  console.log(JSON.stringify(out));
}

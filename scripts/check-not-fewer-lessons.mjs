#!/usr/bin/env node
/**
 * 门禁：要发布的课不能比线上少（JOSHUA 2026-12-17「查并补上」）。
 * 仓库里提交的课程数据常比线上旧（当天实测少 177 课），直接从提交发布会把已上线的课冲掉。
 * 用法：node scripts/check-not-fewer-lessons.mjs <产物目录> [--live <网址或本机文件>]
 * 确实要下架课程时：ALLOW_FEWER_LESSONS=<下架课数> npm run publish（数字必须对得上）
 */
import fs from 'node:fs';
import path from 'node:path';

const dist = process.argv[2] || 'dist';
const i = process.argv.indexOf('--live');
const live = i > 0 ? process.argv[i + 1] : `https://td.askbible.me/data/v2/catalog-zh.json?v=${Date.now()}`;

async function liveCatalog() {
  if (!/^https?:/.test(live)) return JSON.parse(fs.readFileSync(live, 'utf8'));
  let why = '';
  for (let n = 0; n < 3; n++) {
    try {
      const res = await fetch(live, { headers: { 'user-agent': 'Mozilla/5.0 tingdao-publish' }, signal: AbortSignal.timeout(60_000) });
      if (res.ok) return await res.json();
      why = `HTTP ${res.status}`;
    } catch (e) {
      why = String(e).slice(0, 120);
    }
  }
  throw new Error(`读不到线上课表（${why}）`);
}

// 每卷的课 id 清单；课没有 id 就当课表读不出来
const read = (catalog) => {
  const byBook = new Map();
  for (const book of catalog.books || []) {
    const ids = (book.series || []).flatMap((s) => (s.lessons || []).map((l) => l.id));
    if (ids.some((id) => !id)) throw new Error(`课表里「${book.slug}」有课没有 id，格式可能变了`);
    byBook.set(book.slug, ids);
  }
  return byBook;
};
const sum = (m) => [...m.values()].reduce((n, ids) => n + ids.length, 0);

const next = read(JSON.parse(fs.readFileSync(path.join(dist, 'data/v2/catalog-zh.json'), 'utf8')));
const now = read(await liveCatalog());
if (now.size < 50 || sum(now) < 1000) {
  console.error(`❌ [课数] 线上课表读出来只有 ${now.size} 卷 ${sum(now)} 课，格式可能变了，停下来查`);
  process.exit(1);
}
// 某卷变少时，看少掉的课在整份新课表里还在不在：还在是换卷（如 D-529 书卷合并），真不在才算丢课
const everywhere = new Set([...next.values()].flat());
const lost = [];
const moved = [];
for (const [slug, ids] of now) {
  if ((next.get(slug)?.length ?? 0) >= ids.length) continue;
  const here = new Set(next.get(slug) ?? []);
  const gone = ids.filter((id) => !here.has(id));
  const missing = gone.filter((id) => !everywhere.has(id)).length;
  if (missing) lost.push([slug, missing]);
  if (gone.length > missing) moved.push([slug, gone.length - missing]);
}
const brief = (list, word) => list.slice(0, 8).map(([slug, n]) => `${slug} ${word} ${n}`).join('、');
if (moved.length) console.log(`[课数] 有课换了卷，内容都还在，放行：${brief(moved, '移走')}`);
const total = lost.reduce((a, [, d]) => a + d, 0);
if (total && Number(process.env.ALLOW_FEWER_LESSONS || 0) !== total) {
  console.error(`❌ [课数] 这次会让线上少 ${total} 课（线上 ${sum(now)}，本次 ${sum(next)}）：${brief(lost, '少')}`);
  console.error('   多半是课程数据旧了：本机走 npm run publish:main；云端发布前先把最新 public/data 提交进 main。');
  process.exit(1);
}
console.log(`[课数] ✅ 线上 ${sum(now)} 课，本次 ${sum(next)} 课，没有丢课`);

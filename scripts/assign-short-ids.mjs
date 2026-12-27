/**
 * 分享网址的数字编号（D-123）：专辑 / 书卷 `/12`、第几课 `/12/3`、讲员 `/s5`。
 *
 * 表在 public/data/short-ids.json，按现有短码（D-56 的 hashKey）存：
 *   { b: { <书卷 key>: 12 }, l: { <课 key>: "12/3" }, s: { <讲员 key>: 5 } }
 * 号码**只发一次、永不改、永不复用**：这里只往表里追加没编过号的，已有的一条不动，
 * 下架的内容也留在表里（号空着，不会发给别的）。build.mjs 每次构建先跑它，新内容自动有号。
 *
 * 首次编号顺序：专辑按 albums.json 的顺序排最前，其余书卷按课表顺序；课按专辑里的顺序
 * （凡火特会这种按「第N场」排的按场次）；讲员按课表里出现的先后。
 *
 * 书卷改名 / 改分类：自动沿用原号（看这卷的课原来属于哪个号），不用手动改。
 * 课 id 变了、讲员改名 → 当成新内容另发一个号，旧号落空；跑完会列出「表里有、课表里找不到」的号。
 *
 *   node scripts/assign-short-ids.mjs          # 追加新号并写回
 *   node scripts/assign-short-ids.mjs --dry    # 只看会加哪些
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appLib } from './build-share-meta.mjs';

export function assignShortIds(root, { dry = false } = {}) {
  const file = path.join(root, 'public/data/short-ids.json');
  const table = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  table.b ||= {};
  table.l ||= {};
  table.s ||= {};

  const { mergeSameName, renumber, hashKey, bookKey, epOf } = appLib(root);
  const raw = JSON.parse(fs.readFileSync(path.join(root, 'public/data/books-final.json'), 'utf8')).books;
  let order = [];
  try {
    order = JSON.parse(fs.readFileSync(path.join(root, 'public/data/albums.json'), 'utf8')).albums.map((a) => a.name);
  } catch {}
  const rank = (b) => {
    const i = b.category === '系列' ? order.indexOf(b.name) : -1;
    return i < 0 ? order.length : i;
  };
  const books = mergeSameName(raw).map(renumber);
  const sorted = books.map((b, i) => [b, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map(([b]) => b);

  const added = { b: [], l: [], s: [] };
  let nextBook = Math.max(0, ...Object.values(table.b)) + 1;
  const seen = { b: new Set(), l: new Set(), s: new Set() };
  const live = new Set(books.map(bookKey));
  for (const b of sorted) {
    const bk = bookKey(b);
    seen.b.add(bk);
    if (!table.b[bk]) {
      // 改名 / 改分类：短码变了，但课还是那些课（课号按课 id 存，不受书名影响）。
      // 课大多已经属于某个号、而那个号原来的书卷已经不在了 → 沿用那个号，旧链接照样打开这一卷
      const votes = {};
      for (const l of b.lessons) {
        const v = table.l[hashKey(l.id)];
        if (v) votes[v.split('/')[0]] = (votes[v.split('/')[0]] || 0) + 1;
      }
      const [top, cnt] = Object.entries(votes).sort((x, y) => y[1] - x[1])[0] || [];
      const oldKey = top && Object.keys(table.b).find((k) => String(table.b[k]) === top);
      if (oldKey && !live.has(oldKey) && cnt * 2 > b.lessons.length) {
        delete table.b[oldKey];
        table.b[bk] = Number(top);
        added.b.push(`${top} ${b.category}|${b.name}（改名，沿用原号）`);
      } else {
        table.b[bk] = nextBook++;
        added.b.push(`${table.b[bk]} ${b.category}|${b.name}`);
      }
    }
    const n = table.b[bk];
    const flat = b.category === '系列' && b.lessons.every((l) => epOf(l) != null);
    const lessons = flat ? [...b.lessons].sort((x, y) => epOf(x) - epOf(y)) : b.lessons;
    // 这张专辑已发过的最大课号（下架的也算，号不复用）
    let next = Math.max(0, ...Object.values(table.l).filter((v) => v.startsWith(`${n}/`)).map((v) => Number(v.split('/')[1]))) + 1;
    for (const l of lessons) {
      const lk = hashKey(l.id);
      seen.l.add(lk);
      if (table.l[lk]) continue;
      table.l[lk] = `${n}/${next++}`;
      added.l.push(`${table.l[lk]} ${b.name} ${l.label || l.title || ''}`);
    }
  }
  let nextSpeaker = Math.max(0, ...Object.values(table.s)) + 1;
  for (const b of books) for (const l of b.lessons) {
    const sk = hashKey(l.speakerName);
    if (seen.s.has(sk)) continue;
    seen.s.add(sk);
    if (!table.s[sk]) {
      table.s[sk] = nextSpeaker++;
      added.s.push(`s${table.s[sk]} ${l.speakerName}`);
    }
  }

  const orphans = Object.keys(seen).flatMap((t) => Object.entries(table[t]).filter(([k]) => !seen[t].has(k)).map(([k, v]) => `${t === 's' ? 's' : ''}${v}（${k}）`));
  const changed = added.b.length + added.l.length + added.s.length > 0;
  if (changed && !dry) fs.writeFileSync(file, JSON.stringify({ b: table.b, l: table.l, s: table.s }) + '\n');
  return { added, orphans, changed, count: { b: Object.keys(table.b).length, l: Object.keys(table.l).length, s: Object.keys(table.s).length } };
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const dry = process.argv.includes('--dry');
  const r = assignShortIds(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), { dry });
  for (const t of ['b', 's']) for (const x of r.added[t]) console.log('+', x);
  if (r.added.l.length) console.log(`+ ${r.added.l.length} 课（如 ${r.added.l.slice(0, 3).join('；')}）`);
  if (r.orphans.length) console.log(`落空的号（课表里已找不到）：${r.orphans.join('、')}`);
  console.log(`${dry ? '[dry] ' : ''}共 ${r.count.b} 卷 / ${r.count.l} 课 / ${r.count.s} 位讲员${r.changed ? '' : '，无新增'}`);
}

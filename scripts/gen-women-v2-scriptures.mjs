#!/usr/bin/env node
/**
 * 从本地 01AskBible 简体和合本真源离线抽取 WOMEN-V2 / WOMEN-V4 涉及的全部经文，
 * 分别生成静态离线经文包 scriptures-cuv.json（支持新旧约全 66 卷）。
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CUV_DIR = path.resolve(ROOT, '../01AskBible/public/scripture/cuv-simp');

const BOOKS = {
  创世记: { code: 'GEN', full: '创世记' }, 创: { code: 'GEN', full: '创世记' },
  出埃及记: { code: 'EXO', full: '出埃及记' }, 出: { code: 'EXO', full: '出埃及记' },
  利未记: { code: 'LEV', full: '利未记' }, 利: { code: 'LEV', full: '利未记' },
  民数记: { code: 'NUM', full: '民数记' }, 民: { code: 'NUM', full: '民数记' },
  申命记: { code: 'DEU', full: '申命记' }, 申: { code: 'DEU', full: '申命记' },
  约书亚记: { code: 'JOS', full: '约书亚记' }, 书: { code: 'JOS', full: '约书亚记' },
  士师记: { code: 'JDG', full: '士师记' }, 士: { code: 'JDG', full: '士师记' },
  路得记: { code: 'RUT', full: '路得记' }, 得: { code: 'RUT', full: '路得记' },
  撒母耳记上: { code: '1SA', full: '撒母耳记上' }, 撒上: { code: '1SA', full: '撒母耳记上' },
  撒母耳记下: { code: '2SA', full: '撒母耳记下' }, 撒下: { code: '2SA', full: '撒母耳记下' },
  列王纪上: { code: '1KI', full: '列王纪上' }, 王上: { code: '1KI', full: '列王纪上' },
  列王纪下: { code: '2KI', full: '列王纪下' }, 王下: { code: '2KI', full: '列王纪下' },
  历代志上: { code: '1CH', full: '历代志上' }, 代上: { code: '1CH', full: '历代志上' },
  历代志下: { code: '2CH', full: '历代志下' }, 代下: { code: '2CH', full: '历代志下' },
  以斯拉记: { code: 'EZR', full: '以斯拉记' }, 拉: { code: 'EZR', full: '以斯拉记' },
  尼希米记: { code: 'NEH', full: '尼希米记' }, 尼: { code: 'NEH', full: '尼希米记' },
  以斯帖记: { code: 'EST', full: '以斯帖记' }, 斯: { code: 'EST', full: '以斯帖记' },
  约伯记: { code: 'JOB', full: '约伯记' }, 伯: { code: 'JOB', full: '约伯记' },
  诗篇: { code: 'PSA', full: '诗篇' }, 诗: { code: 'PSA', full: '诗篇' },
  箴言: { code: 'PRO', full: '箴言' }, 箴: { code: 'PRO', full: '箴言' },
  传道书: { code: 'ECC', full: '传道书' }, 传: { code: 'ECC', full: '传道书' },
  雅歌: { code: 'SNG', full: '雅歌' }, 歌: { code: 'SNG', full: '雅歌' },
  以赛亚书: { code: 'ISA', full: '以赛亚书' }, 赛: { code: 'ISA', full: '以赛亚书' },
  耶利米书: { code: 'JER', full: '耶利米书' }, 耶: { code: 'JER', full: '耶利米书' },
  耶利米哀歌: { code: 'LAM', full: '耶利米哀歌' }, 哀: { code: 'LAM', full: '耶利米哀歌' },
  以西结书: { code: 'EZK', full: '以西结书' }, 结: { code: 'EZK', full: '以西结书' },
  但以理书: { code: 'DAN', full: '但以理书' }, 但: { code: 'DAN', full: '但以理书' },
  何西阿书: { code: 'HOS', full: '何西阿书' }, 何: { code: 'HOS', full: '何西阿书' },
  约珥书: { code: 'JOL', full: '约珥书' }, 珥: { code: 'JOL', full: '约珥书' },
  阿摩司书: { code: 'AMO', full: '阿摩司书' }, 摩: { code: 'AMO', full: '阿摩司书' },
  俄巴底亚书: { code: 'OBA', full: '俄巴底亚书' }, 俄: { code: 'OBA', full: '俄巴底亚书' },
  约拿书: { code: 'JON', full: '约拿书' }, 拿: { code: 'JON', full: '约拿书' },
  弥迦书: { code: 'MIC', full: '弥迦书' }, 弥: { code: 'MIC', full: '弥迦书' },
  那鸿书: { code: 'NAM', full: '那鸿书' }, 鸿: { code: 'NAM', full: '那鸿书' },
  哈巴谷书: { code: 'HAB', full: '哈巴谷书' }, 哈: { code: 'HAB', full: '哈巴谷书' },
  西番雅书: { code: 'ZEP', full: '西番雅书' }, 番: { code: 'ZEP', full: '西番雅书' },
  哈该书: { code: 'HAG', full: '哈该书' }, 该: { code: 'HAG', full: '哈该书' },
  撒迦利亚书: { code: 'ZEC', full: '撒迦利亚书' }, 亚: { code: 'ZEC', full: '撒迦利亚书' },
  玛拉基书: { code: 'MAL', full: '玛拉基书' }, 玛: { code: 'MAL', full: '玛拉基书' },
  马太福音: { code: 'MAT', full: '马太福音' }, 太: { code: 'MAT', full: '马太福音' },
  马可福音: { code: 'MRK', full: '马可福音' }, 可: { code: 'MRK', full: '马可福音' },
  路加福音: { code: 'LUK', full: '路加福音' }, 路: { code: 'LUK', full: '路加福音' },
  约翰福音: { code: 'JHN', full: '约翰福音' }, 约: { code: 'JHN', full: '约翰福音' },
  使徒行传: { code: 'ACT', full: '使徒行传' }, 徒: { code: 'ACT', full: '使徒行传' },
  罗马书: { code: 'ROM', full: '罗马书' }, 罗: { code: 'ROM', full: '罗马书' },
  哥林多前书: { code: '1CO', full: '哥林多前书' }, 林前: { code: '1CO', full: '哥林多前书' },
  哥林多后书: { code: '2CO', full: '哥林多后书' }, 林后: { code: '2CO', full: '哥林多后书' },
  加拉太书: { code: 'GAL', full: '加拉太书' }, 加: { code: 'GAL', full: '加拉太书' },
  以弗所书: { code: 'EPH', full: '以弗所书' }, 弗: { code: 'EPH', full: '以弗所书' },
  腓立比书: { code: 'PHP', full: '腓立比书' }, 腓: { code: 'PHP', full: '腓立比书' },
  歌罗西书: { code: 'COL', full: '歌罗西书' }, 西: { code: 'COL', full: '歌罗西书' },
  帖撒罗尼迦前书: { code: '1TH', full: '帖撒罗尼迦前书' }, 帖前: { code: '1TH', full: '帖撒罗尼迦前书' },
  帖撒罗尼迦后书: { code: '2TH', full: '帖撒罗尼迦后书' }, 帖后: { code: '2TH', full: '帖撒罗尼迦后书' },
  提摩太前书: { code: '1TI', full: '提摩太前书' }, 提前: { code: '1TI', full: '提摩太前书' },
  提摩太后书: { code: '2TI', full: '提摩太后书' }, 提后: { code: '2TI', full: '提摩太后书' },
  提多书: { code: 'TIT', full: '提多书' }, 多: { code: 'TIT', full: '提多书' },
  腓利门书: { code: 'PHM', full: '腓利门书' }, 门: { code: 'PHM', full: '腓利门书' },
  希伯来书: { code: 'HEB', full: '希伯来书' }, 来: { code: 'HEB', full: '希伯来书' },
  雅各书: { code: 'JAS', full: '雅各书' }, 雅: { code: 'JAS', full: '雅各书' },
  彼得前书: { code: '1PE', full: '彼得前书' }, 彼前: { code: '1PE', full: '彼得前书' },
  彼得后书: { code: '2PE', full: '彼得后书' }, 彼后: { code: '2PE', full: '彼得后书' },
  约翰一书: { code: '1JN', full: '约翰一书' }, 约壹: { code: '1JN', full: '约翰一书' }, 约一: { code: '1JN', full: '约翰一书' },
  约翰二书: { code: '2JN', full: '约翰二书' }, 约贰: { code: '2JN', full: '约翰二书' },
  约翰三书: { code: '3JN', full: '约翰三书' }, 约叁: { code: '3JN', full: '约翰三书' },
  犹大书: { code: 'JUD', full: '犹大书' }, 犹: { code: 'JUD', full: '犹大书' },
  启示录: { code: 'REV', full: '启示录' }, 启: { code: 'REV', full: '启示录' },
};

const bookCache = new Map();
function loadBook(code) {
  if (!bookCache.has(code)) {
    const filePath = path.join(CUV_DIR, `${code}.json`);
    if (!fs.existsSync(filePath)) throw new Error(`找不到经卷文件: ${filePath}`);
    bookCache.set(code, JSON.parse(fs.readFileSync(filePath, 'utf8')).c);
  }
  return bookCache.get(code);
}

const BOOK_NAMES_SORTED = Object.keys(BOOKS).sort((a, b) => b.length - a.length);

const MERGED_VERSE_RE = /^[\s]*(?:[并並併][于於]上[节節][。.]?|[（(][见見]上[节節][）)][。.]?)[\s]*$/;

function rawVerseText(arr, v) {
  const rawVerse = arr[v - 1];
  return String(typeof rawVerse === 'string' ? rawVerse : rawVerse?.t ?? '').trim();
}

function sliceVerses(bookChapters, ch, startV, endV) {
  const arr = bookChapters[String(ch)];
  if (!Array.isArray(arr) || !arr.length) throw new Error(`章节不存在: ch=${ch}`);
  let from = Math.max(1, startV);
  const to = endV == null ? arr.length : Math.min(arr.length, endV);
  if (from > to) throw new Error(`无效节号范围: ${ch}:${startV}-${endV}`);
  while (from > 1 && MERGED_VERSE_RE.test(rawVerseText(arr, from))) {
    from -= 1;
  }
  const items = [];
  for (let v = from; v <= to; v++) {
    const txt = rawVerseText(arr, v);
    if (!txt || txt.includes('[object')) throw new Error(`无效经文: ${ch}:${v}`);
    if (MERGED_VERSE_RE.test(txt) && items.length > 0) {
      items[items.length - 1].end = v;
      continue;
    }
    items.push({ start: v, end: v, text: txt });
  }
  if (items.length > 0) {
    let next = to + 1;
    while (next <= arr.length && MERGED_VERSE_RE.test(rawVerseText(arr, next))) {
      items[items.length - 1].end = next;
      next += 1;
    }
  }
  return items.map((item) => [
    item.end > item.start ? `${item.start}-${item.end}` : item.start,
    item.text,
  ]);
}

function parseRef(raw) {
  const clean = String(raw).replace(/\s+/g, ' ').trim();
  const wholeRe = new RegExp(`^(${BOOK_NAMES_SORTED.join('|')})\\s*(\\d+)\\s*([篇章])$`);
  const wm = wholeRe.exec(clean);
  if (wm) {
    const book = BOOKS[wm[1]];
    const bookChapters = loadBook(book.code);
    const ch = Number(wm[2]);
    return { label: `${book.full} ${ch} ${wm[3]}`, segments: [{ chapter: ch, verses: sliceVerses(bookChapters, ch, 1, null) }] };
  }

  const m = new RegExp(`^(${BOOK_NAMES_SORTED.join('|')})\\s*(\\d+)\\s*[:：]\\s*(.+)$`).exec(clean);
  if (!m) throw new Error(`无法解析经文引用: ${raw}`);

  const [, bookName, chStr, verseExpr] = m;
  const book = BOOKS[bookName];
  const bookChapters = loadBook(book.code);
  const startCh = Number(chStr);
  const segments = [];

  // 支持跨章及多段（如 "1:1–2:3" 或 "7:7–17、32–35" 或 "1:1–12、2:1–3"）
  const parts = verseExpr.split(/[、,]/).map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    const cross = /^(\d+)\s*[–\-]\s*(\d+)\s*[:：]\s*(\d+)$/.exec(part);
    if (cross) {
      const vStart = Number(cross[1]);
      const endCh = Number(cross[2]);
      const vEnd = Number(cross[3]);
      if (endCh < startCh) throw new Error(`跨章范围倒置: ${raw}`);
      for (let c = startCh; c <= endCh; c++) {
        const from = c === startCh ? vStart : 1;
        const to = c === endCh ? vEnd : null;
        segments.push({ chapter: c, verses: sliceVerses(bookChapters, c, from, to) });
      }
      continue;
    }
    const chRange = /^(\d+)\s*[:：]\s*(\d+)(?:\s*[–\-]\s*(\d+))?$/.exec(part);
    if (chRange) {
      const c = Number(chRange[1]);
      const v1 = Number(chRange[2]);
      const v2 = chRange[3] ? Number(chRange[3]) : v1;
      segments.push({ chapter: c, verses: sliceVerses(bookChapters, c, v1, v2) });
      continue;
    }
    const rangeM = /^(\d+)(?:\s*[–\-]\s*(\d+))?$/.exec(part);
    if (!rangeM) throw new Error(`无法解析节段 "${part}" in "${raw}"`);
    const v1 = Number(rangeM[1]);
    const v2 = rangeM[2] ? Number(rangeM[2]) : v1;
    segments.push({ chapter: startCh, verses: sliceVerses(bookChapters, startCh, v1, v2) });
  }
  return { label: `${book.full} ${startCh}:${verseExpr.trim()}`, segments };
}

function collectRefsForDir(dirName, globalKey) {
  const dirPath = path.join(ROOT, dirName);
  const files = fs.readdirSync(dirPath).filter((f) => /^data-.*\.js$/.test(f)).sort();
  const ctx = { window: { [globalKey]: [] } };
  for (const f of files) {
    vm.runInNewContext(fs.readFileSync(path.join(dirPath, f), 'utf8'), ctx);
  }
  const lessons = ctx.window[globalKey] || [];
  const refs = new Set();
  for (const lesson of lessons) {
    const arr = Array.isArray(lesson.scriptures)
      ? lesson.scriptures
      : Array.isArray(lesson.scripture?.refs)
        ? lesson.scripture.refs
        : [];
    for (const r of arr) refs.add(String(r).trim());
    if (Array.isArray(lesson.relatedScriptures)) {
      for (const r of lesson.relatedScriptures) refs.add(String(r).trim());
    }
  }
  return { lessonCount: lessons.length, refs: [...refs].sort() };
}

const TARGETS = [
  { dir: 'WOMEN-V2', globalKey: 'WomenV2Lessons' },
  { dir: 'WOMEN-V4', globalKey: 'WomenV4Lessons' },
  { dir: 'MEN-LIFE', globalKey: 'MenLifeLessons' },
  { dir: 'MEN-PORTRAITS', globalKey: 'MenPortraitsLessons' },
];

const ONLY = new Set(process.argv.slice(2).filter(Boolean));

for (const t of TARGETS) {
  if (ONLY.size && !ONLY.has(t.dir)) continue;
  const dirPath = path.join(ROOT, t.dir);
  if (!fs.existsSync(dirPath)) {
    console.log(`跳过尚不存在的目录: ${t.dir}`);
    continue;
  }
  const { lessonCount, refs } = collectRefsForDir(t.dir, t.globalKey);
  const outRefs = {};
  for (const raw of refs) {
    const parsed = parseRef(raw);
    if (!parsed.segments.length || parsed.segments.some((s) => !s.verses.length)) {
      throw new Error(`经文解析结果为空 (${t.dir}): ${raw}`);
    }
    outRefs[raw] = parsed;
  }
  const outFile = path.join(dirPath, 'scriptures-cuv.json');
  fs.writeFileSync(outFile, JSON.stringify({ translation: '和合本', refs: outRefs }), 'utf8');
  const sizeKb = (fs.statSync(outFile).size / 1024).toFixed(1);
  console.log(`✅ ${t.dir} (${lessonCount} 课) → ${Object.keys(outRefs).length} 条经文引用 (${sizeKb} KB)`);
}

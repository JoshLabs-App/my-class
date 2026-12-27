#!/usr/bin/env node
/**
 * 章末接入核对：66 卷 1189 章，每章接入几篇音频讲道、几篇文字讲道，空章列出来。
 * 数据来自寻到章末文件（分章规则只在寻到 gen-companion-index.mjs 一处，这里只数结果，不另算）。
 *   node scripts/library/chapter-report.mjs                 # 读线上 td-media.askbible.me/companion/td/*.json
 *   node scripts/library/chapter-report.mjs --dir <目录>    # 读本地刚生成的 66 个文件（发布前核对）
 *   加 --write 写 docs/library/chapter-report.{md,json}；加 --check 有空章就退出码 1
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BOOKS = `GEN 50 创世记|EXO 40 出埃及记|LEV 27 利未记|NUM 36 民数记|DEU 34 申命记|JOS 24 约书亚记|JDG 21 士师记|RUT 4 路得记|1SA 31 撒母耳记上|2SA 24 撒母耳记下|1KI 22 列王纪上|2KI 25 列王纪下|1CH 29 历代志上|2CH 36 历代志下|EZR 10 以斯拉记|NEH 13 尼希米记|EST 10 以斯帖记|JOB 42 约伯记|PSA 150 诗篇|PRO 31 箴言|ECC 12 传道书|SNG 8 雅歌|ISA 66 以赛亚书|JER 52 耶利米书|LAM 5 耶利米哀歌|EZK 48 以西结书|DAN 12 但以理书|HOS 14 何西阿书|JOL 3 约珥书|AMO 9 阿摩司书|OBA 1 俄巴底亚书|JON 4 约拿书|MIC 7 弥迦书|NAM 3 那鸿书|HAB 3 哈巴谷书|ZEP 3 西番雅书|HAG 2 哈该书|ZEC 14 撒迦利亚书|MAL 4 玛拉基书|MAT 28 马太福音|MRK 16 马可福音|LUK 24 路加福音|JHN 21 约翰福音|ACT 28 使徒行传|ROM 16 罗马书|1CO 16 哥林多前书|2CO 13 哥林多后书|GAL 6 加拉太书|EPH 6 以弗所书|PHP 4 腓立比书|COL 4 歌罗西书|1TH 5 帖撒罗尼迦前书|2TH 3 帖撒罗尼迦后书|1TI 6 提摩太前书|2TI 4 提摩太后书|TIT 3 提多书|PHM 1 腓利门书|HEB 13 希伯来书|JAS 5 雅各书|1PE 5 彼得前书|2PE 3 彼得后书|1JN 5 约翰一书|2JN 1 约翰二书|3JN 1 约翰三书|JUD 1 犹大书|REV 22 启示录`
  .split('|').map((x) => { const [code, n, ...zh] = x.split(' '); return { code, n: Number(n), zh: zh.join(' ') }; });

export function chapterCounts(read) {
  const rows = [];
  for (const b of BOOKS) {
    const data = read(b.code) || {};
    for (let ch = 1; ch <= b.n; ch++) {
      const td = data[String(ch)];
      const audio = td?.ls?.length ? (td.total || td.ls.length) : 0;
      const text = td?.tx?.length ? (td.txTotal || td.tx.length) : 0;
      rows.push({ chapter: `${b.code}.${ch}`, audio, text, total: audio + text, filled: td?.tx?.some((x) => x.b === '邻近章节' || x.b === '同卷讲道') && !audio && !td.tx.some((x) => x.b === '主经文' || x.b === '引用本章') ? 1 : 0 });
    }
  }
  return rows;
}

async function main() {
  const args = process.argv.slice(2);
  const dirIdx = args.indexOf('--dir');
  const dir = dirIdx >= 0 ? args[dirIdx + 1] : '';
  const total = BOOKS.reduce((a, b) => a + b.n, 0);
  if (total !== 1189) throw new Error(`章数表不对：${total} != 1189`);
  const cache = new Map();
  if (dir) {
    for (const b of BOOKS) { const f = path.join(dir, `${b.code}.json`); if (fs.existsSync(f)) cache.set(b.code, JSON.parse(fs.readFileSync(f, 'utf8'))); }
  } else {
    for (const b of BOOKS) {
      const r = await fetch(`https://td-media.askbible.me/companion/td/${b.code}.json?t=${Date.now()}`, { headers: { 'User-Agent': 'Mozilla/5.0 tingdao-chapter-report' } });
      if (r.ok) cache.set(b.code, await r.json());
    }
  }
  const rows = chapterCounts((c) => cache.get(c));
  const empty = rows.filter((r) => r.total === 0).map((r) => r.chapter);
  const sum = {
    chapters: rows.length, with_audio: rows.filter((r) => r.audio > 0).length, with_text: rows.filter((r) => r.text > 0).length,
    text_only: rows.filter((r) => r.audio === 0 && r.text > 0).length, filled_from_neighbor_or_book: rows.filter((r) => r.filled).length,
    empty: empty.length, audio_sermons_listed: rows.reduce((a, r) => a + r.audio, 0), text_sermons_listed: rows.reduce((a, r) => a + r.text, 0),
  };
  console.log(JSON.stringify(sum));
  if (empty.length) console.log(`空章 ${empty.length}：${empty.slice(0, 60).join(', ')}${empty.length > 60 ? ' …' : ''}`);
  if (args.includes('--write')) {
    const out = path.join(ROOT, 'docs/library');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'chapter-report.json'), JSON.stringify({ built_at: new Date().toISOString(), summary: sum, empty, chapters: rows }, null, 1));
    const L = [`# 章末接入核对（${new Date().toISOString().slice(0, 16).replace('T', ' ')}）\n`, `1189 章中：有音频讲道 ${sum.with_audio} 章，有文字讲道 ${sum.with_text} 章（其中只靠文字讲道 ${sum.text_only} 章，借邻近章 / 同卷补齐 ${sum.filled_from_neighbor_or_book} 章），**空章 ${sum.empty} 章**。\n`, '| 卷 | 章数 | 空章 | 音频篇数 | 文字篇数 |', '|---|---:|---:|---:|---:|'];
    for (const b of BOOKS) {
      const rs = rows.filter((r) => r.chapter.startsWith(`${b.code}.`));
      const e = rs.filter((r) => r.total === 0).map((r) => r.chapter.split('.')[1]);
      L.push(`| ${b.zh} | ${b.n} | ${e.length ? e.join(',') : 0} | ${rs.reduce((a, r) => a + r.audio, 0)} | ${rs.reduce((a, r) => a + r.text, 0)} |`);
    }
    fs.writeFileSync(path.join(out, 'chapter-report.md'), `${L.join('\n')}\n`);
  }
  if (args.includes('--check') && empty.length) process.exit(1);
}
if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1] || '')) await main();

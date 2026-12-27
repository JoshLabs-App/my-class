// 经文引用解析（书卷别名来自 refs.generated.js，即语料库 bible_refs.py）
import { BOOKS } from './refs.generated.js';

const ALIAS = new Map();
for (const b of BOOKS) {
  ALIAS.set(b.zh, b.code);
  for (const a of b.abbr) ALIAS.set(a, b.code);
  for (const a of b.en) ALIAS.set(a.toLowerCase(), b.code);
  ALIAS.set(b.code.toLowerCase(), b.code);
}
const ALIAS_RE = [...ALIAS.keys()].sort((a, b) => b.length - a.length).map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const REF_RE = new RegExp(`(?<![A-Za-z0-9])(${ALIAS_RE})\\.?\\s*(\\d+)(?:\\s*[篇章])?(?:\\s*[:：]\\s*(\\d+)(?:\\s*[–\\-~～至]\\s*(\\d+))?)?`, 'gi');

export const BOOK_ZH = Object.fromEntries(BOOKS.map((b) => [b.code, b.zh]));
export const BOOK_CODES = BOOKS.map((b) => b.code);
/** 整段文字恰好是某卷书的名称或简称 → 书卷代码，否则 null（「该」「悔该」这类不能当书卷） */
export function bookByExactName(text) {
  const t = String(text || '').trim().replace(/\s+/g, ' ');
  return ALIAS.get(t) || ALIAS.get(t.toLowerCase()) || null;
}

/** 从文本里找经文引用 -> [{book, ch, v1, v2}]；只认章级以上（「约 3」「罗 8:28」「Romans 8:28-30」） */
export function parseRefs(text) {
  const out = [];
  const s = String(text || '');
  for (const m of s.matchAll(REF_RE)) {
    const code = ALIAS.get(m[1]) || ALIAS.get(m[1].toLowerCase());
    if (!code) continue;
    const ch = Number(m[2]);
    if (!(ch >= 1 && ch <= 150)) continue;
    out.push({ book: code, ch, v1: m[3] ? Number(m[3]) : null, v2: m[4] ? Number(m[4]) : m[3] ? Number(m[3]) : null });
  }
  return out;
}

export function refLabel(r) {
  return `${BOOK_ZH[r.book] || r.book} ${r.ch}${r.v1 ? `:${r.v1}${r.v2 && r.v2 !== r.v1 ? `-${r.v2}` : ''}` : ''}`;
}

/** 章标识 'ROM.8' */
export function parseChapterKey(text) {
  const m = /^([1-3A-Za-z]{3})\.(\d+)$/.exec(String(text || '').trim());
  if (m) return { book: m[1].toUpperCase(), ch: Number(m[2]) };
  const r = parseRefs(text)[0];
  return r ? { book: r.book, ch: r.ch } : null;
}

// 听到的书卷（含「帖撒罗尼迦前后书」「提多书、腓利门书」这类合卷）归到 66 卷正典，供共用圣经目录使用。纯函数，不碰界面。

import { BIBLE_CATALOG_SECTIONS } from './shared/bible-catalog/bible-catalog-data.ts';
import type { BookItem, LessonItem } from './types.ts';

const CANON = BIBLE_CATALOG_SECTIONS.flatMap((s) => s.books);

/** 一门课覆盖几卷书的合卷名 */
const COMBINED: Record<string, string[]> = {
  撒母耳记: ['1SA', '2SA'],
  列王纪: ['1KI', '2KI'],
  历代志: ['1CH', '2CH'],
  '耶利米书、耶利米哀歌': ['JER', 'LAM'],
  哥林多前后书: ['1CO', '2CO'],
  帖撒罗尼迦前后书: ['1TH', '2TH'],
  提摩太前后书: ['1TI', '2TI'],
  '提多书、腓利门书': ['TIT', 'PHM'],
  彼得前后书: ['1PE', '2PE'],
  '约翰一、二、三书': ['1JN', '2JN', '3JN'],
};

/** 书卷名对应哪几卷正典；「书名·版本」按书名算；认不出返回空 */
export function canonIdsOf(name: string): string[] {
  const base = name.split('·')[0].trim();
  if (COMBINED[base]) return COMBINED[base];
  const hit = CANON.find((b) => b.name === base);
  return hit ? [hit.id] : [];
}

/** 正典书卷 → 听到里讲它的全部书卷条目 */
export function groupByCanon(books: BookItem[]): Map<string, BookItem[]> {
  const out = new Map<string, BookItem[]>();
  for (const b of books) {
    for (const id of canonIdsOf(b.name)) {
      const list = out.get(id);
      if (list) list.push(b);
      else out.set(id, [b]);
    }
  }
  return out;
}

/**
 * 某卷正典哪些章有课 → 章号对应要打开的书卷条目。
 * 合卷的按章表把几卷书混在一起：单卷来的课只算它自己那卷，合卷来的课几卷都算。
 * 明细还没载入（索引态没有按章表）返回 null。
 */
export function chaptersWithLessons(
  canonId: string,
  items: BookItem[],
  accept: (lessonKey: string) => boolean,
  bookByKey: (key: string) => BookItem | undefined,
): Map<number, BookItem> | null {
  if (items.some((b) => !b.series.some((s) => s.lessons.length))) return null;
  const total = CANON.find((b) => b.id === canonId)?.chapters ?? 0;
  const out = new Map<number, BookItem>();
  for (const b of items) {
    for (const [ch, entries] of b.chapterView?.chapters ?? []) {
      if (ch > total || out.has(ch)) continue;
      const ok = entries.some(([lessonKey, fromKey]) => {
        const from = bookByKey(fromKey) ?? b;
        return canonIdsOf(from.name).includes(canonId) && accept(lessonKey);
      });
      if (ok) out.set(ch, b);
    }
  }
  return out;
}

/** 一卷书里有哪几位讲员、各几课，课多的在前；索引态（明细没载入）按系列合计 */
export function speakerCounts(b: BookItem, nameOf: (l: Pick<LessonItem, 'speakerName'>) => string): Array<{ speaker: string; count: number }> {
  const n = new Map<string, number>();
  const add = (name: string, c: number) => n.set(name, (n.get(name) ?? 0) + c);
  for (const s of b.series) {
    if (s.lessons.length) for (const l of s.lessons) add(nameOf(l), 1);
    else if (s.sp?.length) add(nameOf({ speakerName: s.sp[0] }), s.lessonCount || 0);
  }
  return [...n].map(([speaker, count]) => ({ speaker, count })).sort((x, y) => y.count - x.count);
}

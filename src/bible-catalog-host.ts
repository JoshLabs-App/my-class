// 书卷页「旧约 / 新约」的圣经目录：全系列共用组件（正本在 01AskBible components/shared/bible-catalog，寻到 D-392）。
// 这里只接听到的课程数据和去处；样子、书卷、分类色、文案都在 src/shared/bible-catalog，不要在本仓库改。按需加载，不进首屏包。

import { canonIdsOf, chaptersWithLessons, groupByCanon, speakerCounts } from './bible-books.ts';
import themeCss from './bible-catalog-theme.css';
import { canonicalSpeaker, spName } from './catalog.ts';
import { textChapterIndex } from './text-sermon.ts';
import { triggerHaptic } from './native-bridge.ts';
import { catalog, store, ui } from './runtime.ts';
import colorsCss from './shared/bible-catalog/bible-catalog-colors.css';
import { openBibleCatalog } from './shared/bible-catalog/bible-catalog.ts';
import type { BibleCatalogHandle, BibleCatalogOptions } from './shared/bible-catalog/bible-catalog.ts';
import catalogCss from './shared/bible-catalog/bible-catalog.css';
import { BIBLE_CATALOG_SECTIONS } from './shared/bible-catalog/bible-catalog-data.ts';
import { bibleCatalogLabels } from './shared/bible-catalog/bible-catalog-labels.ts';
import type { BookItem } from './types.ts';
import { bookHref, isFresh } from './ui-kit.ts';

let live: { host: HTMLElement; handle: BibleCatalogHandle; signature: string } | null = null;
/** 旧约 / 新约各自上次选中的书卷：听完一课返回时还停在那里 */
const selected: Record<string, string | undefined> = {};

function injectStyles(): void {
  if (document.getElementById('bible-catalog-css')) return;
  const style = document.createElement('style');
  style.id = 'bible-catalog-css';
  style.textContent = colorsCss + catalogCss + themeCss;
  document.head.append(style);
}

function lessonCount(b: BookItem, speaker: string): number {
  if (!speaker) return b.lessonCount;
  let n = 0;
  for (const s of b.series) {
    if (s.lessons.length) n += s.lessons.filter((l) => canonicalSpeaker(l.speakerName) === speaker).length;
    else if ((s.sp || []).some((x) => canonicalSpeaker(x) === speaker)) n += s.lessonCount || 0;
  }
  return n;
}

function open(book: BookItem, view: 'chapter' | 'speaker', chapter?: number, speaker = ''): void {
  ui.bookTab = view;
  ui.bookSpeaker.set(book.key, speaker);
  if (chapter) ui.chapter.set(book.slug, String(chapter));
  location.hash = bookHref(book);
}

function build(category: string, speaker: string): { options: BibleCatalogOptions; signature: string } {
  const testament = category === '旧约' ? 'old' : 'new';
  const byCanon = groupByCanon(catalog.booksIn(category, speaker || null, ui.english));
  const accept = (key: string) => {
    if (!speaker) return true;
    const l = catalog.lessonsByKey.get(key);
    return Boolean(l) && canonicalSpeaker(l!.speakerName) === speaker;
  };
  const chapters = new Map(
    [...byCanon].map(([id, items]) => [id, chaptersWithLessons(id, items, accept, (k) => catalog.booksByKey.get(k))] as const),
  );
  // 文字讲道（没有音频的讲道）：只在「全部讲员」下并入目录，没音频的书卷、没音频的章也点得进去
  const txIdx = speaker ? null : textChapterIndex();
  const txChapters = (id: string): number[] => Object.keys(txIdx?.[id] ?? {}).map(Number);
  const txCount = (id: string): number => Object.values(txIdx?.[id] ?? {}).reduce((a, n) => a + n, 0);
  const links = new Map(
    [...byCanon].map(([id, items]) => [
      id,
      // 书卷里按讲员分行（D-529）：书名只写书卷，讲员不进书名；合卷（如帖前后书）在小字注明
      items.flatMap((b) =>
        speakerCounts(b, (l) => canonicalSpeaker(l.speakerName))
          .filter((c) => !speaker || c.speaker === speaker)
          .map((c) => {
            const mine = b.series.flatMap((s) => s.lessons).filter((l) => canonicalSpeaker(l.speakerName) === c.speaker);
            const done = mine.filter((l) => store.isFinished(l.id)).length;
            const note = [
              `${c.count} 课`,
              done ? `已听完 ${done} 课` : '',
              canonIdsOf(b.name).length > 1 ? b.name : '',
              mine.some((l) => isFresh(l.day)) ? '更新中' : '',
            ].filter(Boolean).join(' · ');
            return { count: c.count, link: { label: spName(c.speaker), note, onClick: () => open(b, 'speaker', undefined, c.speaker) } };
          }),
      )
        .sort((x, y) => y.count - x.count)
        .map((x) => x.link),
    ] as const),
  );
  const sections = BIBLE_CATALOG_SECTIONS.filter((s) => s.testament === testament)
    .map((s) => ({
      ...s,
      books: s.books
        .filter((b) => byCanon.has(b.id) || txChapters(b.id).length)
        .map((b) => ({ ...b, badge: String((byCanon.get(b.id) ?? []).reduce((n, item) => n + lessonCount(item, speaker), 0) || txCount(b.id)) })),
    }))
    .filter((s) => s.books.length);

  const signature = JSON.stringify([
    category,
    speaker,
    sections.map((s) => s.books.map((b) => [b.id, b.badge, [...(chapters.get(b.id)?.keys() ?? ['?'])], txChapters(b.id), links.get(b.id)])),
  ]);
  return {
    signature,
    options: {
      sections,
      currentBookId: '',
      currentChapter: 0,
      selectedBookId: selected[category],
      layout: 'narrow',
      embedded: true,
      lockTestament: testament,
      labels: bibleCatalogLabels(),
      contentChapters: (id) => {
        const map = chapters.get(id);
        const tx = txChapters(id);
        if (!map && !tx.length) return null;
        return new Set([...(map?.keys() ?? []), ...tx]);
      },
      cardLinks: (id) => {
        const own = links.get(id) ?? [];
        const tx = txChapters(id).sort((a, b) => a - b);
        if (!tx.length) return own;
        return [...own, { label: '文字讲道', note: `${txCount(id)} 篇 · 只有摘要和原文链接`, onClick: () => { location.hash = `#/tx/${id}.${tx[0]}`; } }];
      },
      onSelect: (id) => {
        selected[category] = id;
      },
      onPick: (id, ch) => {
        const map = chapters.get(id);
        const book = map?.get(ch);
        const first = byCanon.get(id)?.[0];
        if (book) open(book, 'chapter', ch);
        else if (txChapters(id).includes(ch) && (map || !first)) location.hash = `#/tx/${id}.${ch}`;
        else if (first) open(first, 'chapter', ch);
      },
      onClosed: () => {},
      onHaptic: () => triggerHaptic(),
    },
  };
}

/** 书卷页每次重画后调用：容器是新的就挂上，还在就只更新变了的数据（不丢滚动位置） */
export function syncBibleCatalog(host: HTMLElement): void {
  injectStyles();
  const { options, signature } = build(host.dataset.category || '新约', host.dataset.speaker || '');
  if (live?.host === host) {
    if (live.signature === signature) return;
    live.signature = signature;
    live.handle.update(options);
    return;
  }
  live?.handle.destroy();
  live = { host, signature, handle: openBibleCatalog(host, options) };
}

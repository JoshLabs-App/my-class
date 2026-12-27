// 文字讲道（听到神学资源库）：没有音频的讲道，只有摘要卡 + 原文链接。
// 章末列表读寻到同一份按卷分片 companion/td/<卷>.json 的 td.tx（分章规则只在寻到 gen-companion-index.mjs 一处）；
// 摘要卡读神学资源库接口 /api/library/sermon。全部用听到现有组件，不另写样式。

import { navInline } from './pages-main.ts';
import { catalog, renderNow, ui } from './runtime.ts';
import { lessonHref } from './ui-kit.ts';
import { esc } from './transcript.ts';
import { canonIdsOf } from './bible-books.ts';
import { BIBLE_CATALOG_SECTIONS } from './shared/bible-catalog/bible-catalog-data.ts';
import { sermonTopicChips, topicsBrowse } from './topic-links.ts';
import { pathsForTopicSection } from './library-guides.ts';
import { relatedSermonsSection, topicRelatedSection } from './library-related.ts';
import { compareEntryRow, compareIndexRow, primeCompare } from './library-compare.ts';
import type { BookItem } from './types.ts';
import { ICON, card, nameCell, nameGrid, renderMarkdown, row, sectionTitle } from './ui-kit.ts';

const COMPANION_BASE = 'https://td-media.askbible.me/companion/td/';
const LIBRARY_API = 'https://tingdao-library.joshlabs.app/api/library/';

interface TextRow {
  k: string;
  t: string;
  s: string;
  d?: string;
  sm: string;
  u: string;
  b: string;
}
interface ChapterTx {
  tx?: TextRow[];
  txTotal?: number;
}
interface SermonCard {
  found: boolean;
  card?: {
    id: string;
    speaker: string;
    date: string;
    title: string;
    title_original: string;
    scripture: string;
    main_passage: string;
    thesis: string;
    outline: string[];
    key_verses: string[];
    applications: string[];
    source_url: string;
    lang: string;
  };
  topics?: Array<{ id: string; zh: string }>;
}

const bookCache = new Map<string, Record<string, ChapterTx> | 'loading' | 'fail'>();
const cardCache = new Map<string, SermonCard | 'loading' | 'fail'>();

function loadBook(code: string): Record<string, ChapterTx> | null {
  const hit = bookCache.get(code);
  if (hit && hit !== 'loading' && hit !== 'fail') return hit;
  if (hit) return null;
  bookCache.set(code, 'loading');
  void fetch(`${COMPANION_BASE}${code}.json`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j: Record<string, ChapterTx>) => {
      bookCache.set(code, j);
      renderNow();
    })
    .catch(() => bookCache.set(code, 'fail'));
  return null;
}

// 全书 66 卷哪些章有文字讲道（寻到章末同步时一起生成的小索引）：书卷目录用它给没有音频的书卷、没有音频的章也点得进去
let txIndexState: Record<string, Record<string, number>> | 'loading' | 'fail' | null = null;

export function textChapterIndex(): Record<string, Record<string, number>> | null {
  if (txIndexState && txIndexState !== 'loading' && txIndexState !== 'fail') return txIndexState;
  if (txIndexState) return null;
  txIndexState = 'loading';
  void fetch(`${COMPANION_BASE}_tx-index.json`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j: Record<string, Record<string, number>>) => {
      txIndexState = j;
      renderNow();
    })
    .catch(() => {
      txIndexState = 'fail';
    });
  return null;
}

/** 没有音频的章：列出本章文字讲道（#/tx/<卷>.<章>） */
export function pageTextChapter(arg: string): string {
  const [code, ch] = decodeURIComponent(arg.split('?')[0]).split('.');
  const canon = BIBLE_CATALOG_SECTIONS.flatMap((x) => x.books).find((b) => b.id === code);
  if (!canon || !/^\d+$/.test(ch || '')) return `<p class="empty">没有找到这一章</p>`;
  navInline(`${canon.name} ${ch} 章`);
  const data = loadBook(code);
  if (!data) return bookCache.get(code) === 'fail' ? `<p class="empty">暂时打不开，请稍后再试</p>` : `<p class="empty">正在载入…</p>`;
  const items = data[ch]?.tx;
  if (!items?.length) return `<p class="empty">这一章暂时没有收录的讲道</p>`;
  const total = data[ch].txTotal ?? items.length;
  const body = items
    .map((x) =>
      row({
        href: `#/text/${encodeURIComponent(x.k)}`,
        title: x.t,
        caption: [x.s, x.d ? x.d.slice(0, 7) : '', x.b].filter(Boolean).join(' · '),
        trail: ICON.chev,
      }),
    )
    .join('');
  return `<h1 class="nav-title-large" style="margin:4px 0">${esc(canon.name)} ${esc(ch)} 章</h1>${sectionTitle(`文字讲道 · ${total} 篇`)}<p class="meta small" style="margin:-4px 0 8px">没有音频的讲道，只有摘要和原文链接</p>${card(body)}`;
}

/** 这卷书哪些章有文字讲道 → 篇数（数据还没取到返回 null；取到后会重画） */
export function textSermonChapters(book: BookItem): Map<number, number> | null {
  const ids = canonIdsOf(book.name);
  if (ids.length !== 1) return null;
  const data = loadBook(ids[0]);
  if (!data) return null;
  const out = new Map<number, number>();
  for (const [ch, v] of Object.entries(data)) if (v.tx?.length) out.set(Number(ch), v.txTotal ?? v.tx.length);
  return out;
}

/** 书卷章页底部：本章文字讲道（没有就返回空串；数据还在取时先空，取到后重画） */
export function textSermonSection(book: BookItem, chapter: string): string {
  const ids = canonIdsOf(book.name);
  if (ids.length !== 1 || !/^\d+$/.test(chapter)) return '';
  const data = loadBook(ids[0]);
  const items = data?.[chapter]?.tx;
  if (!items?.length) return '';
  const total = data?.[chapter]?.txTotal ?? items.length;
  const body = items
    .map((x) =>
      row({
        href: `#/text/${encodeURIComponent(x.k)}`,
        title: x.t,
        caption: [x.s, x.d ? x.d.slice(0, 7) : '', x.b].filter(Boolean).join(' · '),
        trail: ICON.chev,
      }),
    )
    .join('');
  return `${sectionTitle(`文字讲道 · ${total} 篇`)}<p class="meta small" style="margin:-4px 0 8px">没有音频的讲道，只有摘要和原文链接</p>${card(body)}`;
}

function loadCard(id: string): SermonCard | null {
  const hit = cardCache.get(id);
  if (hit && hit !== 'loading' && hit !== 'fail') return hit;
  if (hit) return null;
  cardCache.set(id, 'loading');
  void fetch(`${LIBRARY_API}sermon?id=${encodeURIComponent(id)}`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j: SermonCard) => {
      cardCache.set(id, j);
      renderNow();
    })
    .catch(() => {
      cardCache.set(id, 'fail');
      renderNow();
    });
  return null;
}

export function pageTextSermon(arg: string): string {
  navInline('文字讲道');
  const id = decodeURIComponent(arg.split('?')[0]);
  const c = loadCard(id);
  if (!c) return cardCache.get(id) === 'fail' ? `<p class="empty">暂时打不开这篇文字讲道，请稍后再试</p>` : `<p class="empty">正在载入…</p>`;
  if (!c.found || !c.card) return `<p class="empty">没有找到这篇文字讲道</p>`;
  const x = c.card;
  const list = (items: string[]) => card(items.map((t) => `<p class="body-text" style="margin:6px 0">${esc(t)}</p>`).join(''));
  let html = `<h1 class="nav-title-large" style="margin:4px 0">${esc(x.title)}</h1><p class="meta" style="margin:0 0 12px">${esc([x.speaker, x.date, x.main_passage || x.scripture].filter(Boolean).join(' · '))}</p>`;
  if (x.thesis) html += sectionTitle('核心论点') + card(`<p class="body-text" style="margin:6px 0">${esc(x.thesis)}</p>`);
  else html += `<p class="meta small" style="margin:0 0 12px">摘要还在整理中，可以先阅读原文</p>`;
  if (x.outline.length) html += sectionTitle('讲道要点') + list(x.outline);
  if (x.key_verses.length) html += sectionTitle('关键经文') + list(x.key_verses);
  if (x.applications.length) html += sectionTitle('适用场景') + list(x.applications);
  if (c.topics?.length) html += sectionTitle('相关主题') + sermonTopicChips(c.topics);
  html += card(
    row({
      href: x.source_url,
      external: true,
      title: '阅读原文',
      caption: x.lang === 'en' ? '英文原文（官方网站）' : isVideoSource(x.source_url) ? '原讲道视频（英文）' : '原文',
      trail: ICON.chev,
    }),
  );
  html += relatedSermonsSection(x.id);
  const tr = isVideoSource(x.source_url) ? '中文稿是「听到」根据英文讲道翻译的，内容以原讲道为准。' : '';
  return html + `<p class="meta small" style="margin:12px 0">${tr}摘要依据讲道原文整理（生成的摘要供参考）；请以原文和圣经为准。</p>`;
}

/** 来源是视频页（YouTube）的讲道：只有译稿，没有官网逐字稿 */
function isVideoSource(u: string): boolean {
  return /youtube\.com|youtu\.be/.test(u || '');
}

// ── 神学主题库：主题列表 + 每个主题的综述页（public/library/topics/<id>.md，由 topics_build.py 生成）──
const SITE = 'https://td.askbible.me/library/topics/';
const topicMd = new Map<string, string | 'loading' | 'fail'>();

export function pageTopics(): string {
  navInline('神学主题库');
  const intro = `<p class="meta" style="margin:4px 0 12px">按主题读麦克阿瑟、派博、高路的讲道综述。摘要依据讲道原文整理（生成的摘要供参考），每条都附原文出处。</p>`;
  return intro + topicsBrowse();
}

export function pageTopic(arg: string): string {
  const id = decodeURIComponent(arg.split('?')[0]);
  navInline('主题综述');
  const hit = topicMd.get(id);
  if (!hit) {
    topicMd.set(id, 'loading');
    void fetch(`${SITE}${encodeURIComponent(id)}.md`)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => {
        topicMd.set(id, t);
        renderNow();
      })
      .catch(() => {
        topicMd.set(id, 'fail');
        renderNow();
      });
  }
  if (!hit || hit === 'loading') return `<p class="empty">正在载入…</p>`;
  if (hit === 'fail') return `<p class="empty">这个主题还没有综述页</p>`;
  primeCompare();
  return compareEntryRow(id) + pathsForTopicSection(id) + topicRelatedSection(id) + `<div class="md-body">${renderMarkdown(hit.replace(/^# .*\n/, '').replace(/^> .*\n/m, ''))}</div><p class="meta small" style="margin:12px 0">摘要依据讲道原文整理（生成的摘要供参考）；请以原文和圣经为准。</p>`;
}

// ── 搜索框接资源库：边输入边出文字讲道 / 讲道结果（接口 /api/library/suggest，模糊、简繁、中英、经文写法都容错）──
interface SuggestItem { k: string; t: string; s: string; d: string; b: string; sm: string; audio: boolean; url: string }
interface SuggestResp { total: number; items: SuggestItem[] }
const suggestCache = new Map<string, SuggestResp | 'loading' | 'fail'>();
let suggestTimer: ReturnType<typeof setTimeout> | null = null;
let suggestCtl: AbortController | null = null;

function suggestRows(r: SuggestResp): string {
  const body = r.items
    .map((x) => {
      // 有音频的讲道跳课页（课不在目录里就回落到摘要卡页），没音频的跳文字讲道页
      const m = /\/(\d+\/\d+)$/.exec(x.url || '');
      const lesson = x.audio && m ? catalog.lessonsByShort.get(m[1]) : undefined;
      return row({
        href: lesson ? lessonHref(lesson) : `#/text/${encodeURIComponent(x.k)}`,
        title: x.t,
        caption: [x.s, x.d ? x.d.slice(0, 7) : '', x.b, x.audio ? '' : '文字讲道'].filter(Boolean).join(' · '),
        trail: ICON.chev,
      });
    })
    .join('');
  return `${sectionTitle(`神学资源库 · ${r.total} 篇`)}${card(body)}`;
}

function paintSuggest(q: string): void {
  if (ui.query.trim() !== q) return;
  const el = document.getElementById('library-hits');
  const hit = suggestCache.get(q);
  if (el && hit && hit !== 'loading' && hit !== 'fail') el.innerHTML = hit.items.length ? suggestRows(hit) : '';
}

/** 搜索页：返回资源库结果的容器（缓存里有就直接带内容；没有就排队请求，取到后只更新这个容器） */
export function librarySearchSection(qRaw: string): string {
  const q = qRaw.trim();
  if (!q) return '';
  const hit = suggestCache.get(q);
  if (hit && hit !== 'loading' && hit !== 'fail') return `<div id="library-hits">${hit.items.length ? suggestRows(hit) : ''}</div>`;
  if (!hit) {
    if (suggestTimer) clearTimeout(suggestTimer);
    suggestTimer = setTimeout(() => {
      suggestCtl?.abort();
      suggestCtl = new AbortController();
      suggestCache.set(q, 'loading');
      fetch(`${LIBRARY_API}suggest?limit=10&q=${encodeURIComponent(q)}`, { signal: suggestCtl.signal })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((j: SuggestResp) => {
          if (suggestCache.size > 80) suggestCache.clear();
          suggestCache.set(q, j);
          paintSuggest(q);
        })
        .catch((e: Error) => {
          if (e.name === 'AbortError') suggestCache.delete(q);
          else suggestCache.set(q, 'fail');
        });
    }, 220);
  }
  return `<div id="library-hits"></div>`;
}

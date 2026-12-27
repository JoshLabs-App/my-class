// 听到（Tingdao）v2 三大核心 Tab 视图（听道 / 书卷 / 我的）及货架与书卷进度统计辅助

import { fullLessonTitle } from './audio-fsm.ts';
import { canonicalSpeaker, spName } from './catalog.ts';
import { absMedia } from './endpoints.ts';
import { hotCache, isAdminSession, likesCache, readingPlanFeed, renderActivitySection, renderAdminStrip, siblingApps } from './feeds.ts';
import { getNativeHost, getPackChannel } from './native-bridge.ts';
import { $navbar, APP_SEMVER, BUILD_HASH, applyFontTier, catalog, currentFontTier, currentPalette, player, pushUi, store, sync, ui, updateUi } from './runtime.ts';
import { findOffline, listOffline, readLocal } from './store.ts';
import { theologyState } from './theology-progress.ts';
import { PATHS_COUNT, PATHS_COUNT_HINT, homeWeeklySection } from './library-guides.ts';
import { homeTopicsSection, topicsBrowse } from './topic-links.ts';
import { clock, esc } from './transcript.ts';
import type { BookItem, LessonItem, SeriesItem } from './types.ts';
import {
  CATEGORIES,
  ICON,
  THEME_KEY,
  bookCover,
  bookHref,
  card,
  cover,
  hoursText,
  isBookUpdating,
  isFresh,
  lessonHref,
  monthDay,
  nameCell,
  nameGrid,
  noteCardItem,
  playBtn,
  progressLine,
  row,
  searchBtn,
  sectionTitle,
  seriesProgress,
  speakerMark,
} from './ui-kit.ts';

export function navLarge(title: string, right = ''): void {
  $navbar.className = 'navbar';
  $navbar.innerHTML = `<h1 class="nav-title-large">${esc(title)}</h1>${right}`;
}

export function navInline(title: string, right = ''): void {
  $navbar.className = 'navbar inline';
  $navbar.innerHTML = `<div class="nav-side left"><button class="back-btn" type="button" data-action="back" aria-label="返回">${ICON.back}<span>返回</span></button></div><div class="nav-title">${esc(title)}</div><div class="nav-side">${right}</div>`;
}

export const speakerRows = (list: typeof catalog.speakers): string =>
  card(
    list
      .map((s) =>
        row({
          href: `#/speaker/${s.key}`,
          title: s.fullName,
          caption: `${s.books.slice(0, 3).join('、')}${s.books.length > 3 ? ` 等 ${s.books.length} 卷` : ''} · ${s.lessonCount} 课`,
          badge: isFresh(s.latestDate) ? '新' : null,
          lead: speakerMark(s.name, 64),
          trail: ICON.chev,
          cls: 'speaker-row',
        }),
      )
      .join(''),
  );
export function speakerHref(name: string): string {
  const sp = catalog.speakers.find((s) => s.name === canonicalSpeaker(name));
  return `#/speaker/${sp ? sp.key : encodeURIComponent(canonicalSpeaker(name))}`;
}

export function lessonRow(l: LessonItem, index: number, badge: string | null = null): string {
  const finished = store.isFinished(l.id);
  const frac = store.fraction(l.id);
  const now = player.isCurrent(l) || (!finished && frac > 0);
  let lead: string;
  if (finished) lead = `<div class="lead-icon done">${ICON.check}</div>`;
  else if (now) lead = `<div class="lead-icon fill">${player.isCurrent(l) && player.isPlaying ? ICON.wave : ICON.play}</div>`;
  else lead = `<div class="lead-num">${l.seriesFlat ? l.idx : index}</div>`;
  const parts: string[] = l.day ? [l.day] : [];
  if (l.seriesFlat) parts.unshift(spName(l.speakerName));
  if (now && frac > 0 && !finished) parts.push(`听到 ${Math.floor(frac * 100)}%`);
  else {
    if (l.fileUrl) parts.push(l.pdfLabel || '讲章');
    if (l.videoUrl) parts.push('视频');
  }
  if (findOffline(l.id, player.alt)) parts.push('已下载');
  const trail = (now && frac > 0 && !finished ? progressLine(frac, 40) : '') + ICON.chev;
  return row({ href: lessonHref(l), title: l.title, caption: parts.join(' · ') || null, em: now, badge, lead, trail, disabled: !l.audioUrl });
}

// ── 系列与书卷学习统计（纯课程完成进度，零 XP/等级/奖牌）────────────────────
export function doneInSeries(s: SeriesItem): number {
  return s.lessons.filter((l) => store.isFinished(l.id)).length;
}
export function doneInBook(b: BookItem): number {
  let n = 0;
  for (const s of b.series) for (const l of s.lessons) if (store.isFinished(l.id)) n++;
  return n;
}
export function seriesLastPlayed(s: SeriesItem): number {
  let m = 0;
  for (const l of s.lessons) m = Math.max(m, store.progress(l.id)?.lastPlayed || 0);
  return m;
}
export function nextUnfinishedInSeries(s: SeriesItem): LessonItem | null {
  return s.lessons.find((l) => !store.isFinished(l.id)) || null;
}
export function activeSeriesList(): Array<{ book: BookItem; series: SeriesItem; lastAt: number }> {
  const out: Array<{ book: BookItem; series: SeriesItem; lastAt: number }> = [];
  const seen = new Set<string>();
  for (const [id] of store.history) {
    const l = catalog.lessonsById.get(id);
    if (!l || (!ui.english && l.bookCategory === '英文')) continue;
    const book = catalog.booksByKey.get(l.bookKey);
    const series = book?.series.find((s) => s.id === l.seriesId);
    if (!book || !series || seen.has(series.id)) continue;
    seen.add(series.id);
    const lastAt = seriesLastPlayed(series);
    if (lastAt > 0 && doneInSeries(series) < series.lessons.length) {
      out.push({ book, series, lastAt });
    }
  }
  return out.sort((a, b) => b.lastAt - a.lastAt);
}

// ── 专辑与主日货架辅助 ───────────────────────────────────────────────────────
export function sortedAlbums(kind: string): BookItem[] {
  const list = catalog.booksIn('专辑');
  if (kind === 'hot') {
    return list
      .map((b, i) => [b, hotCache.ofBook(b).score, i] as const)
      .sort((x, y) => y[1] - x[1] || x[2] - y[2])
      .map(([b]) => b);
  }
  if (kind === 'new') {
    return list
      .map((b, i) => [b, b.added || '', i] as const)
      .sort((x, y) => (x[1] < y[1] ? 1 : x[1] > y[1] ? -1 : x[2] - y[2]))
      .map(([b]) => b);
  }
  return list;
}

function albumCaption(b: BookItem, kind: string | null = null): string {
  if (kind === 'hot') {
    const h = hotCache.ofBook(b);
    const parts = [h.plays ? `${h.plays} 次播放` : null, h.liked ? `${h.liked} 人喜欢` : null].filter(Boolean);
    if (parts.length) return parts.join(' · ');
  }
  if (kind === 'new' && b.added) {
    const m = /^\d{4}-(\d\d)-(\d\d)/.exec(b.added);
    if (m) return `${Number(m[1])} 月 ${Number(m[2])} 日上架 · ${b.lessonCount} ${b.series[0]?.flat ? '场' : '课'}`;
  }
  const flat = Boolean(b.series[0]?.flat);
  const firstSpeaker = b.series[0]?.speakerName || b.series[0]?.lessons[0]?.speakerName || '';
  if (b.category === '笔记') return `${spName(firstSpeaker)} · ${b.lessonCount} 篇笔记`;
  const who = b.series.length === 1 && !flat ? spName(firstSpeaker) : '多位讲员';
  return `${who} · ${b.lessonCount} ${flat ? '场' : '课'}`;
}

/** 专辑 / 笔记的紧凑网格：只放名字和课数，不放大封面；多位讲员时按讲员分组加小标题。kind 为 hot / new 时说明换成播放数 / 上架日 */
export function albumGrid(books: BookItem[], kind: string | null = null, byTeacher = false): string {
  const cell = (b: BookItem) => {
    const unit = b.category === '笔记' ? '篇笔记' : b.series[0]?.flat ? '场' : '课';
    const cap = kind ? albumCaption(b, kind).split(' · ')[0] : `${b.lessonCount} ${unit}`;
    return nameCell({ href: bookHref(b), title: b.name, caption: cap });
  };
  if (!byTeacher) return nameGrid(books.map(cell));
  const groups = new Map<string, BookItem[]>();
  for (const b of books) {
    const first = b.series[0]?.speakerName || b.series[0]?.lessons[0]?.speakerName || '';
    const who = b.series.length === 1 && !b.series[0]?.flat && first ? spName(first) : '多位讲员';
    groups.set(who, [...(groups.get(who) || []), b]);
  }
  return [...groups].map(([who, list]) => sectionTitle(`${who} · ${list.length}`) + nameGrid(list.map(cell))).join('');
}

export function albumTile(b: BookItem, kind: string | null = null): string {
  const img = b.cover ? `<img class="cover-img" src="${esc(absMedia(b.cover))}" alt="" loading="lazy" decoding="async" onerror="this.remove()" />` : '';
  return `<a class="album" href="${bookHref(b)}"><div class="cover album-art" data-cat="系列" aria-hidden="true"><span>${esc(b.initial)}</span>${img}</div><strong>${esc(b.name)}</strong><span>${esc(albumCaption(b, kind))}</span></a>`;
}

export function renderSundayColumns(speaker: string | null = null): string[] {
  const rows: string[] = [];
  const years = catalog.booksIn('主日', speaker);
  if (years.length) {
    const n = years.reduce((a, b) => a + b.lessonCount, 0);
    const latest = years.map((b) => b.latestDate).filter(Boolean).sort().pop();
    rows.push(row({ href: '#/gaolu', title: '高牧师 · 主日讲道', caption: `${years.length} 个年份 · ${n} 篇${latest ? ` · 最新 ${latest}` : ''}`, lead: speakerMark('高路', 44), trail: ICON.chev }));
  }
  const hope = catalog.hopeLessons().filter((l) => !speaker || canonicalSpeaker(l.speakerName) === canonicalSpeaker(speaker));
  if (hope.length) {
    const first = hope[0];
    const total = !speaker && catalog.hopeTotalCount > hope.length ? catalog.hopeTotalCount : hope.length;
    rows.push(row({ href: '#/hope', title: '希望圣经教会 · 主日讲道', caption: `${total} 篇 · 最新 ${[first.day, first.title].filter(Boolean).join(' ')}`, lead: cover('望', 44, '主日'), trail: ICON.chev }));
  }
  return rows;
}

const JOHN_MOD = 'john-macarthur';
const RES_CLS: Record<string, string> = {
  'strong-home': 'res-family',
  men: 'res-men',
  women: 'res-women',
  'women-portraits': 'res-women',
  'women-life': 'res-women',
  [JOHN_MOD]: 'res-john',
};

export function renderReadingModulesCard(mods = catalog.readingModules): string {
  if (!mods.length) return '';
  return card(
    mods
      .map((m) =>
        row({
          href: m.href,
          title: m.title,
          caption: m.subtitle,
          lead: `<div class="res-icon ${RES_CLS[m.id] || 'res-john'}" aria-hidden="true">${esc(m.badge)}</div>`,
          trail: ICON.chev,
          cls: 'resource-row',
        }),
      )
      .join(''),
  );
}

export const renderBookReadingModules = (name: string): string => {
  const mods = name === '约翰福音' ? catalog.readingModules.filter((m) => m.id === JOHN_MOD) : [];
  return mods.length ? sectionTitle('释经读本') + renderReadingModulesCard(mods) : '';
};

export function renderMarkItem(l: LessonItem, m: { s: number; i: number; q: string }, full: boolean): string {
  const trail = full
    ? `<span class="trail-text"><button class="note-del" type="button" data-action="del-mark" data-id="${l.key}" data-v="${store.markKey(m)}">取消收藏</button></span>`
    : `<span class="trail-text mark-from">${esc(fullLessonTitle(l))}</span>`;
  return noteCardItem(l, m.s, `<mark class="mark-q">${esc(m.q)}</mark>`, trail);
}

// ── Tab 1：听道首页 ──────────────────────────────────────────────────────────
export function pageHome(): string {
  $navbar.className = 'navbar';
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  $navbar.innerHTML = `<img class="wordmark" src="/app/wordmark-${dark ? 'cream' : 'ink'}.webp?v=${BUILD_HASH}" alt="听到" decoding="async" /><div class="nav-spacer"></div>${searchBtn}`;

  let html = `<p class="tagline">信道是从听道而来，听道是从神的话语而来 · 罗 10:17</p>`;
  html += renderAdminStrip();
  html += entryPair(null);

  const verse = catalog.todayVerse();
  if (verse) {
    html += `<section class="verse"><p class="verse-label">每日一句</p><p class="verse-text">${esc(verse.text)}</p><p class="verse-ref">${esc(verse.ref)}</p></section>`;
  }
  html += readingPlanFeed.section();

  // 优先取历史收听最新一条；即使首次冷启动目录仍在拉取，也能从本机快照 0ms 直出续播大卡！
  const histEntry = store.history.find(([id]) => catalog.lessonsById.has(id));
  const resumeLesson = histEntry ? catalog.lessonsById.get(histEntry[0])! : !catalog.ready ? store.loadLastSnapshot() : null;

  if (resumeLesson) {
    const p = store.progress(resumeLesson.id);
    const curPlaying = player.isCurrent(resumeLesson) && player.isPlaying;
    const livePos = player.isCurrent(resumeLesson) && player.duration > 0 ? player.time : p?.position || 0;
    const liveDur = player.isCurrent(resumeLesson) && player.duration > 0 ? player.duration : p?.duration || 0;
    const frac = liveDur > 0 ? Math.min(Math.max(livePos / liveDur, 0), 1) : 0;
    const pct = Math.floor(frac * 100);
    const remainMin = liveDur > 0 && !p?.finished ? Math.max(1, Math.floor((liveDur - livePos) / 60)) : null;
    const statusText = p?.finished
      ? '已听完 · 可随时重温'
      : remainMin != null
        ? `已听 ${pct}% · 剩余 ${remainMin} 分钟`
        : `上次听到 ${clock(livePos)}`;
    html += `<section class="hero hero-resume" data-resume-id="${esc(resumeLesson.id)}"><div class="hero-top"><span class="hero-pill">继续上次听道</span><span class="hero-book">${esc(resumeLesson.bookName)}</span></div><h2 class="hero-title">${esc(resumeLesson.title)}</h2><p class="hero-sub">${esc([`主讲：${resumeLesson.teacherName}`, resumeLesson.day].filter(Boolean).join(' · '))}</p><div class="hero-foot"><div class="hero-prog"><div class="hero-bar"><i id="hero-prog-fill" style="width:${(frac * 100).toFixed(1)}%"></i></div><span class="hero-stat" id="hero-prog-status">${esc(statusText)}</span></div><button class="hero-cta" type="button" data-action="${player.isCurrent(resumeLesson) ? 'toggle' : 'play'}" data-id="${resumeLesson.key}">${curPlaying ? `${ICON.pause} 暂停` : `${ICON.play} 续播`}</button></div></section>`;
  } else if (catalog.ready) {
    const todayIso = new Date().toLocaleDateString('en-CA');
    const latest = catalog.latestLesson(todayIso);
    if (latest) {
      html += `<section class="hero"><p class="hero-sub">最新讲道 · ${esc(spName(latest.speakerName))}</p><h2 class="hero-title">${esc(fullLessonTitle(latest))}</h2><p class="hero-sub">${esc([latest.day, latest.edition].filter(Boolean).join(' · '))}</p><button class="btn" type="button" data-action="play" data-id="${latest.key}">${ICON.play} 开始听</button></section>`;
    }
  }

  if (!catalog.ready) return html;

  const active = activeSeriesList();
  if (active.length) {
    html += sectionTitle('我在学的系列');
    html += card(
      active
        .slice(0, 5)
        .map(({ book, series }) => {
          const nxt = nextUnfinishedInSeries(series);
          const done = doneInSeries(series);
          return row({
            href: bookHref(book),
            title: `${book.name} · ${series.teacher}`,
            caption: `已听完 ${done} / ${series.lessons.length} 课${nxt ? ` · 下一课 ${nxt.title}` : ''}`,
            lead: bookCover(book),
            trail: seriesProgress(done, series.lessons.length) + ICON.chev,
          });
        })
        .join(''),
    );
  }

  html += homeWeeklySection();
  html += homeTopicsSection();

  html += renderActivitySection();

  likesCache.loadTop();
  const topRows = (likesCache.top || []).slice(0, 5);
  if (topRows.length) {
    html += sectionTitle('大家都在听');
    html += card(
      topRows
        .map(({ lesson_id }) => {
          const l = catalog.lessonsById.get(lesson_id);
          const b = l && catalog.booksByKey.get(l.bookKey);
          if (!l || !b) return '';
          return `<div class="row-split">${row({ href: lessonHref(l), title: fullLessonTitle(l), caption: `${l.teacher} · ${likesCache.count(l.id)} 人点赞`, lead: bookCover(b) })}${playBtn(l)}</div>`;
        })
        .join(''),
    );
  }

  // 次级入口收在这里：讲员、专辑、主日讲道、听道笔记（没删，各自的页面和链接照旧）
  const moreRows = [
    catalog.speakers.length >= 2 ? row({ href: '#/speakers', title: '按讲员', caption: `${catalog.speakers.length} 位讲员`, trail: ICON.chev }) : '',
    catalog.booksIn('专辑').length ? row({ href: '#/albums', title: '专辑', caption: `${catalog.booksIn('专辑').length} 个专辑 · 最近火的、新上架`, trail: ICON.chev }) : '',
    catalog.booksIn('主日').length || catalog.hopeLessons().length ? row({ action: 'browse-more', data: 'data-v="主日"', title: '主日讲道', caption: '高牧师、希望圣经教会', trail: ICON.chev }) : '',
    catalog.booksIn('笔记').length ? row({ href: '#/sermon-notes', title: '听道笔记', caption: `${catalog.booksIn('笔记').length} 本要点笔记，配朗读`, trail: ICON.chev }) : '',
  ].filter(Boolean);
  if (moreRows.length) html += sectionTitle('更多') + card(moreRows.join(''));

  if (!resumeLesson) {
    const starters = ['创世记', '约翰福音', '罗马书']
      .map((n) => catalog.zhBooks.find((b) => b.name === n))
      .filter((b): b is BookItem => Boolean(b));
    if (starters.length) {
      html += sectionTitle('从一卷书开始');
      html += card(
        starters
          .map((b) => row({ href: bookHref(b), title: b.name, caption: `${b.series.length} 个系列 · ${b.lessonCount} 课`, lead: bookCover(b), trail: ICON.chev }))
          .join(''),
      );
    }
  }

  return html;
}

const SPEAKER_ZH_CATS = ['旧约', '新约', '主日', '专辑', '笔记'];

export const seg = (items: Array<[string, string]>, cur: string, action: string, label: string, mt = '') =>
  `<div class="segmented" role="tablist" aria-label="${label}"${mt}>${items
    .map(([v, t]) => `<button type="button" role="tab" aria-selected="${cur === v}" class="${cur === v ? 'on' : ''}" data-action="${action}" data-v="${v}">${t}</button>`)
    .join('')}</div>`;

export const favLessonRow = (l: LessonItem): string => {
  const b = catalog.booksByKey.get(l.bookKey);
  return row({ href: lessonHref(l), title: fullLessonTitle(l), caption: `${l.teacherName} · ${l.day || b?.name || l.bookName}`, lead: b ? bookCover(b, 44, true) : cover(l.bookInitial, 44, l.bookCategory), trail: ICON.chev });
};

export const histLessonRow = ([l, p]: [LessonItem, { finished?: boolean; lastPlayed?: number }]): string => {
  const b = catalog.booksByKey.get(l.bookKey);
  return row({
    href: lessonHref(l),
    title: fullLessonTitle(l),
    caption: `${l.teacherName} · ${p.finished ? '已听完' : `听到 ${Math.floor(store.fraction(l.id) * 100)}%`}`,
    lead: b ? bookCover(b) : cover(l.bookInitial, 44, l.bookCategory),
    trail: `<span class="trail-text">${p.lastPlayed ? monthDay(p.lastPlayed) : ''}</span>`,
  });
};

/** 第一层入口：按圣经 / 按主题，并排同等醒目；首页和书卷页共用。active 为当前所在（首页传 null）；showMore 时下面带一个次级「更多」 */
export function entryPair(active: 'bible' | 'topic' | 'more' | null, showMore = false): string {
  const one = (v: 'bible' | 'topic', title: string, sub: string) =>
    `<button class="entry${active === v ? ' on' : ''}" type="button" data-action="browse" data-v="${v}" aria-pressed="${active === v}"><strong>${title}</strong><span>${sub}</span></button>`;
  const more = showMore ? `<button class="text-btn entry-more${active === 'more' ? ' on' : ''}" type="button" data-action="browse" data-v="more">更多：讲员 · 专辑 · 主日 · 英文</button>` : '';
  return `<div class="entry-pair" role="group" aria-label="找讲道的方式">${one('bible', '按圣经', '66 卷书，每章的讲道')}${one('topic', '按主题', '男人 · 女人 · 婚姻 · 苦难')}</div>${more}`;
}

/** 当前书卷页在哪一层：没存过就按已存的分类和讲员推（选过讲员 / 专辑 / 主日 / 英文的老用户落在「更多」） */
function currentBrowse(): 'bible' | 'topic' | 'more' {
  if (ui.browse === 'bible' || ui.browse === 'topic' || ui.browse === 'more') return ui.browse;
  return !ui.speaker && BIBLE_CATS.includes(ui.category) ? 'bible' : 'more';
}
const BIBLE_CATS = ['旧约', '新约'];

// ── Tab 2：书卷浏览（含原专题读物入口）───────────────────────────────────────
export function pageBooks(): string {
  navLarge('书卷', searchBtn);
  const mode = currentBrowse();
  if (mode === 'topic') return entryPair('topic', true) + topicsBrowse();
  if (mode === 'bible') {
    const cat = BIBLE_CATS.includes(ui.category) ? ui.category : '新约';
    // 共用圣经目录（按需加载，app.ts 重画后挂上）
    return entryPair('bible', true) + seg(BIBLE_CATS.map((c) => [c, c]), cat, 'category', '旧约新约', ' style="margin-top:12px"') + `<div id="bible-catalog" data-category="${cat}" data-speaker=""></div>`;
  }
  const spkNames = catalog.speakers.map((s) => s.name);
  const canonUiSpeaker = ui.speaker ? canonicalSpeaker(ui.speaker) : '';
  const speaker = spkNames.includes(canonUiSpeaker) ? canonUiSpeaker : null;

  let html = entryPair('more', true) + `<div class="chips" role="group" aria-label="讲员" style="margin-top:12px"><button class="chip ${speaker ? '' : 'on'}" type="button" data-action="speaker" data-v="">全部讲员</button>${catalog.speakers
    .map((s) => `<button class="chip ${speaker === s.name ? 'on' : ''}" type="button" data-action="speaker" data-v="${esc(s.name)}">${esc(s.fullName)}</button>`)
    .join('')}</div>`;

  let category = '新约';
  if (speaker) {
    html += card(row({ href: speakerHref(speaker), title: `${spName(speaker)} 的全部课程`, caption: '讲过的书卷与全部系列', lead: speakerMark(speaker, 40), trail: ICON.chev }));

    const zhCats = SPEAKER_ZH_CATS.filter((c) => catalog.booksIn(c, speaker, false).length > 0);
    const hasZh = zhCats.length > 0;
    const hasEn = catalog.speakerHasEnglish(speaker, ui.english);
    const lang = hasZh && hasEn ? (ui.speakerLang === 'en' ? 'en' : 'zh') : hasEn && !hasZh ? 'en' : 'zh';

    if (hasZh && hasEn) html += seg([['zh', '中文'], ['en', '英文']], lang, 'speaker-lang', '语言', ' style="margin-top:12px"');

    if (lang === 'en') {
      category = '英文';
    } else {
      category = zhCats.includes(ui.category) ? ui.category : zhCats[0] || '新约';
      if (zhCats.length > 1) {
        html += hasEn
          ? `<div class="chips sub-chips" role="tablist" aria-label="中文分类">${zhCats
              .map((c) => `<button class="chip ${c === category ? 'on' : ''}" type="button" role="tab" aria-selected="${c === category}" data-action="category" data-v="${c}">${c}</button>`)
              .join('')}</div>`
          : seg(zhCats.map((c) => [c, c]), category, 'category', '分类', ' style="margin-top:12px"');
      }
    }
  } else {
    const catList = (ui.english ? [...CATEGORIES, '英文'] : CATEGORIES).filter((c) => !BIBLE_CATS.includes(c));
    category = catList.includes(ui.category) ? ui.category : catList[0] || '专辑';
    html += seg(catList.map((c) => [c, c]), category, 'category', '分类');
  }

  if (category === '英文' && !catalog.englishLoaded) {
    void catalog.ensureEnglish();
    return html + `<p class="empty">${esc(catalog.englishError || '正在下载英文课程表…')}</p>`;
  }
  const books = catalog.booksIn(category, speaker, ui.english);
  if ((category === '专辑' || category === '笔记') && books.length) {
    return html + albumGrid(books, null, !speaker);
  }
  if (category === '主日') {
    const rows = renderSundayColumns(speaker);
    return html + (rows.length ? card(rows.join('')) : `<p class="empty">这一类暂时没有内容</p>`);
  }
  if (!books.length) return html + `<p class="empty">这一类暂时没有内容</p>`;

  if (category === '旧约' || category === '新约') {
    // 共用圣经目录（按需加载，app.ts 重画后挂上）
    return html + `<div id="bible-catalog" data-category="${category}" data-speaker="${esc(speaker || '')}"></div>`;
  }

  html += card(
    books
      .map((b) => {
        const ss = b.series.filter((s) => !speaker || s.lessons.some((l) => canonicalSpeaker(l.speakerName) === canonicalSpeaker(speaker)));
        const count = speaker ? ss.reduce((a, s) => a + s.lessons.length, 0) : b.lessonCount;
        const base = ss.length > 1 ? ss.map((s) => `${s.shortTeacher} ${s.lessons.length}`).join(' · ') : `${count} 课`;
        const done = doneInBook(b);
        const caption = !done ? base : `已听完 ${done} / ${count} 课 · ${base}`;
        const trail = (done > 0 && count > 0 ? seriesProgress(done, count) : '') + ICON.chev;
        return row({ href: bookHref(b), title: b.name, caption, badge: isBookUpdating(b) ? '更新中' : null, lead: bookCover(b), trail });
      })
      .join(''),
  );
  return html;
}

// ── Tab 3：课外（建立坚固的家、真正男人的探索等课外专题课程与读本）────────
export function pageExtra(): string {
  navLarge('课外', searchBtn);
  const mk = (id: string, title: string, subtitle: string, badge: string, href: string, chapterCount: number) => ({
    id,
    title,
    subtitle,
    badge,
    href,
    chapterCount,
  });
  const portSub = (n: number, g: string) => `旧约到新约 ${n} 位圣经${g} · 人物特点、圣经解读与讲道直听`;
  const theologyMod = mk('theology', '系统课程', '45 门课 · 起步、旧约、新约、信仰、服事、传福音 6 条学习路线', '课程', '#/theology', 45);
  const libraryMod = mk('library', '神学主题库', '男人、女人、婚姻、苦难、福音、称义、末世等主题 · 讲道综述与原文出处', '主题', '#/topics', 79);
  const pathsMod = mk('paths', '学习路径', PATHS_COUNT_HINT, '路径', '#/paths', PATHS_COUNT);
  // 主题库放第一张：它是横跨讲道、男女课程的入口，比各门课程更常被直接找；系统课程紧随其后
  const mods = [libraryMod, pathsMod, theologyMod, ...catalog.readingModules
    .filter((m) => m.id !== JOHN_MOD)
    .flatMap((m) =>
      m.id === 'women'
        ? [
            mk('women-portraits', '圣经女性人物志', portSub(18, '女性'), '人物', '/WOMEN-V2/', 18),
            mk('women-life', '做神喜悦的女人、妻子与母亲', '姊妹生活小组 20 课 · 角色定位、夫妻亲密与养育儿女', '姊妹', '/WOMEN-V4/', 20),
          ]
        : m.id === 'men'
          ? [
              m,
              mk('men-portraits', '圣经男性人物志', portSub(14, '男性'), '人物', '/MEN-PORTRAITS/', 14),
              mk('men-life', '做合神心意的男人、丈夫与父亲', '弟兄生活小组 16 课 · 身份与隐秘战场、舍己丈夫与在场父亲', '弟兄', '/MEN-LIFE/', 16),
            ]
          : [m],
    )];
  return mods.length ? renderReadingModulesCard(mods) : '<p class="empty">这一类暂时没有内容</p>';
}

// ── Tab 4：我的（账号 + 收听统计 + 我的内容 + 设置 + 账号管理 + 关于 + 同系列推荐，D-360）──
export function pageStudy(): string {
  navLarge('我的');
  const s = store.s;
  const stat = (val: string | number, label: string) => `<div class="stat"><b>${esc(val)}</b><span>${label}</span></div>`;
  const toggleBtn = (on: boolean, action: string, label: string) =>
    `<button class="switch ${on ? 'on' : ''}" type="button" role="switch" aria-checked="${on}" aria-label="${label}" data-action="${action}"></button>`;

  // 账号放最上面（D-360）：已登录显示邮箱与同步状态，点一下立即同步；未登录是登录入口
  const hm = (t: number) => new Date(t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  const acctUser = sync.user;
  let html = acctUser
    ? card(
        row({
          action: 'sync',
          title: acctUser.email || '已登录听友账号',
          // 管理员在这一行就看得到身份（D-363）：神学图标不出来时，先看这里是不是「管理员」
          caption: (isAdminSession() ? '管理员 · ' : '') + (sync.syncing ? '正在同步…' : sync.lastSync ? `已同步 · ${hm(sync.lastSync)}` : '点一下立即同步'),
          lead: `<div class="lead-icon">${ICON.check}</div>`,
        }),
      ) + (sync.error ? `<p class="status-line err">${esc(sync.error)}</p>` : '')
    : card(row({ action: 'login', title: '登录同步', caption: '用邮箱登录，多设备同步进度与笔记', lead: `<div class="lead-icon">${ICON.userPlus}</div>`, trail: ICON.chev }));

  // 账号卡和统计格之间留一点空（D-360）
  html = `<div style="margin-bottom:12px">${html}</div>`;
  html += `<div class="stats">${stat(store.finishedCount, '已听完课')}${stat(activeSeriesList().length, '在学系列')}${stat(hoursText(store.totalListenedSeconds), '累计收听')}</div>`;

  // 神学学习进度（D-314）：上次学到的课 + 学完课数，点进神学页接着学；对所有人，但只在学过时才露一行（入口在课外页，D-545）
  const theo = theologyState();
  if (theo.last || theo.done.length) {
    html += sectionTitle('神学课程');
    html += card(
      (theo.last
        ? row({
            href: `#/theology/lesson/${theo.last.key}`,
            title: theo.last.title,
            caption: [theo.last.course, store.fraction(`sx-${theo.last.key}`) > 0 ? `讲解听到 ${Math.floor(store.fraction(`sx-${theo.last.key}`) * 100)}%` : '接着学'].filter(Boolean).join(' · '),
            lead: `<div class="lead-icon">${ICON.play}</div>`,
            trail: ICON.chev,
          })
        : '') + row({ href: '#/theology', title: '学习路线', caption: '6 条路线 · 45 门课', lead: `<div class="lead-icon">${ICON.check}</div>`, trail: `<span class="trail-text">学完 ${theo.done.length} 课</span>${ICON.chev}` }),
    );
  }

  // 我的内容（D-360）：笔记 / 收藏 / 离线下载 / 收听记录合成一张卡，只显示条数，点进去看全部
  const countTrail = (n: number | string) => `<span class="trail-text">${esc(n)}</span>${ICON.chev}`;
  const markCount = store.marks.filter((m) => catalog.lessonsById.has(m.lessonId)).length;
  const dlCount = listOffline().length;
  html += card(
    row({ href: '#/history', title: '收听记录', lead: `<div class="lead-icon">${ICON.clock}</div>`, trail: countTrail(store.history.length) }) +
      row({ href: '#/favorites', title: '收藏的课与金句', lead: `<div class="lead-icon">${ICON.heart}</div>`, trail: countTrail(store.favorites.length + markCount) }) +
      row({ href: '#/notes', title: '我的笔记', lead: `<div class="lead-icon">${ICON.pencil}</div>`, trail: countTrail(store.notes.length) }) +
      row({ href: '#/downloads', title: '离线下载', lead: `<div class="lead-icon">${ICON.download}</div>`, trail: countTrail(dlCount) }),
  );

  const themeMode = readLocal(THEME_KEY, 'system');
  let reminderHtml = '';
  if (pushUi.state === 'need-install') reminderHtml = row({ title: '每日提醒', caption: '先把「听到」添加到主屏幕，才能开启通知' });
  else if (pushUi.state === 'denied') reminderHtml = row({ title: '每日提醒', caption: '通知权限已关闭，可在系统设置中开启' });
  else if (pushUi.state !== 'unsupported') {
    reminderHtml = row({
      title: '每日提醒',
      caption: pushUi.error || (pushUi.busy ? '处理中…' : '每天晚上 8 点提醒你继续听道'),
      trail: toggleBtn(pushUi.state === 'on', 'reminders', '每日提醒'),
    });
  }

  const swRow = (title: string, caption: string, on: boolean, action: string) => row({ title, caption, trail: toggleBtn(on, action, title) });
  applyFontTier();
  const ft = currentFontTier();
  html += sectionTitle('设置', getNativeHost()?.packStore ? '<button type="button" data-action="toggle-pack-channel" style="opacity:0;width:44px;height:22px" aria-label="切换预览通道"></button>' : '');
  html += seg([['sm', '小'], ['md', '标准'], ['lg', '大'], ['xl', '特大']], ft, 'font-tier', '字号大小', ' style="margin-bottom:10px"');
  html += seg([['parchment', '暖纸'], ['rose', '樱粉']], currentPalette(), 'palette', '主题配色', ' style="margin-bottom:10px"');
  html += card(
    swRow('自动连播下一课', '本课结束后自动播放同系列下一课', s.autoNext, 'auto-next') +
      swRow('英文讲道', catalog.englishLoading ? '正在下载英文课程表…' : catalog.englishError || 'John MacArthur 英文原声（开启后见「书卷 → 英文」）', ui.english, 'english') +
      reminderHtml +
      row({ action: 'theme', title: '外观', trail: `<span class="trail-text">${({ system: '跟随系统', light: '浅色', dark: '深色' } as Record<string, string>)[themeMode] || '跟随系统'}</span>${ICON.chev}` }),
  );

  // 账号管理（登录后才有）；「连接 AI（MCP）」只给管理员，标红（D-360），听众看不到
  const u = sync.user;
  if (u) {
    const nickName = u.nick || s.displayName || '未设置';
    html += sectionTitle('账号');
    html += card(
      row({ action: 'rename', title: '公开名字', caption: '听友动态与文字修订署名', trail: `<span class="trail-text">${esc(nickName)}</span>${ICON.chev}` }) +
        (isAdminSession() ? row({ action: 'ai-connect', title: '连接 AI（MCP）', caption: '密钥、配置与提案 · 只有管理员看得到', badge: '管理员', cls: 'admin-only', trail: ICON.chev }) : '') +
        row({ action: 'sign-out', title: '退出登录' }) +
        row({ action: 'delete-account', title: '删除账号与云端数据', cls: 'danger' }),
    );
  }

  html += sectionTitle('关于');
  html += card(
    row({ href: '/about', title: '关于听到 · 下载手机 App', lead: `<div class="lead-icon">${ICON.doc}</div>`, trail: ICON.chev }) +
      row({
        action: 'check-update',
        title: '检查更新',
        caption: updateUi.busy
          ? '正在检查更新…'
          : `v${APP_SEMVER} · ${BUILD_HASH.slice(0, 7)}${getNativeHost()?.packStore && getPackChannel() === 'preview' ? ' · preview' : ''}${updateUi.lastAt ? ' · 上次 ' + hm(updateUi.lastAt) : ''}`,
        trail: ICON.chev,
      }),
  );
  html += siblingApps.section();
  return html;
}

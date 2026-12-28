// 听到（Tingdao）v2 子路由详情页：书卷详情、讲员、单课、收藏、笔记、历史、专辑、主日专栏、小组讨论与搜索

import { fullLessonTitle } from './audio-fsm.ts';
import { speakerCounts } from './bible-books.ts';
import { canonicalSpeaker, spName } from './catalog.ts';
import { absMedia } from './endpoints.ts';
import { hotCache, likeLabel, loadMarkdownDoc, topicClicksCache } from './feeds.ts';
import {
  albumGrid,
  doneInBook,
  doneInSeries,
  favLessonRow,
  histLessonRow,
  lessonRow,
  navInline,
  nextUnfinishedInSeries,
  renderBookReadingModules,
  renderMarkItem,
  seg,
  seriesLastPlayed,
  sortedAlbums,
  speakerHref,
} from './pages-main.ts';
import { catalog, offlineUi, player, scheduleRender, store, sync, ui } from './runtime.ts';
import { altSwitchHtml, tscript } from './sheets-and-player.ts';
import { findOffline, fmtBytes, offlineKey } from './store.ts';
import { clock, esc, renderSourceNote } from './transcript.ts';
import type { BookItem, LessonItem, SeriesItem } from './types.ts';
import {
  ICON,
  bookCover,
  bookHref,
  card,
  cover,
  extRow,
  isBookUpdating,
  isFresh,
  lessonHref,
  monthDay,
  noteCardItem,
  playBtn,
  progressLine,
  renderMarkdown,
  row,
  searchBtn,
  sectionTitle,
  shareBtnHtml,
  videoRowHtml,
  speakerMark,
} from './ui-kit.ts';
import { chapterTopicsSection, lessonTopicsSection, searchTopicsSection, topicList } from './topic-links.ts';
import { pathHtml, pathsIndexHtml } from './library-guides.ts';
import { lessonRelatedSection } from './library-related.ts';
import { pageCompare } from './library-compare.ts';
import { chapterVoicesSection, pageVoices } from './library-voices.ts';
import { librarySearchSection, pageTextChapter, pageTextSermon, pageTopic, pageTopics, textSermonChapters, textSermonSection } from './text-sermon.ts';

function renderBookChapters(book: BookItem): string {
  const cv = book.chapterView;
  if (!cv) return '';
  const cells: Array<{ v: string; label: string; count: number }> = [];
  if (cv.intro.length) cells.push({ v: 'intro', label: '概论', count: cv.intro.length });
  for (const [ch, items] of cv.chapters) cells.push({ v: String(ch), label: String(ch), count: items.length });
  // 没有音频、只有文字讲道的章也要能点进去（章末接入，空章补齐）
  const textOnly = textSermonChapters(book);
  if (textOnly) {
    const have = new Set(cv.chapters.map(([n]) => n));
    for (const [ch, n] of textOnly) if (!have.has(ch)) cells.push({ v: String(ch), label: String(ch), count: n });
    const intro = cells.filter((c) => c.v === 'intro');
    const nums = cells.filter((c) => c.v !== 'intro').sort((a, b) => Number(a.v) - Number(b.v));
    cells.length = 0;
    cells.push(...intro, ...nums);
  }
  if (!cells.length) return '';

  const want = ui.chapter.get(book.slug);
  const cur = cells.find((c) => c.v === want) || cells[0];
  let html = `<div class="chap-grid" role="group" aria-label="章节">${cells
    .map(
      (c) =>
        `<button type="button" class="chap ${c.v === cur.v ? 'on' : ''}${c.v === 'intro' ? ' wide' : ''}" data-action="chapter" data-v="${esc(book.slug)}|${c.v}" aria-pressed="${c.v === cur.v}"><span class="chap-n">${esc(c.label)}</span><span class="chap-c">${c.count}</span></button>`,
    )
    .join('')}</div>`;

  const resolved: Array<{ lesson: LessonItem; fromBook: BookItem; badge: string | null }> = [];
  if (cur.v === 'intro') {
    for (const lk of cv.intro) {
      const l = catalog.lessonsByKey.get(lk);
      if (l) resolved.push({ lesson: l, fromBook: book, badge: null });
    }
  } else {
    const found = cv.chapters.find(([n]) => String(n) === cur.v)?.[1] || [];
    for (const [lk, fromBkKey, badge] of found) {
      const l = catalog.lessonsByKey.get(lk);
      const fb = catalog.booksByKey.get(fromBkKey) || book;
      if (l) resolved.push({ lesson: l, fromBook: fb, badge: badge || null });
    }
  }

  html += sectionTitle(cur.v === 'intro' ? `概论 / 绪论 · ${resolved.length} 课` : resolved.length ? `第 ${cur.v} 章 · ${resolved.length} 课` : `第 ${cur.v} 章`);
  if (cur.v === 'intro') html += `<p class="meta small" style="margin:-4px 0 8px">这些课按整卷或专题讲解，放在概论中</p>`;

  const groups = new Map<string, typeof resolved>();
  for (const x of resolved) {
    const gk = x.lesson.seriesId || `${x.fromBook.slug}|${x.lesson.teacherName}`;
    if (!groups.has(gk)) groups.set(gk, []);
    groups.get(gk)!.push(x);
  }
  let body = '';
  for (const xs of groups.values()) {
    const first = xs[0];
    const title = `${first.lesson.seriesTeacher}${first.fromBook.key === book.key ? '' : ` · ${first.fromBook.name}`}`;
    body += `<div class="chap-group">${esc(title)}</div>`;
    body += xs.map((x) => lessonRow(x.lesson, x.lesson.idx, x.badge)).join('');
  }
  return html + card(body) + (/^\d+$/.test(cur.v) ? chapterVoicesSection(book.name, cur.v) + chapterTopicsSection(book.name, cur.v) : '') + textSermonSection(book, cur.v);
}

function renderBookBySpeaker(book: BookItem): string {
  const counts = speakerCounts(book, (l) => canonicalSpeaker(l.speakerName));
  const want = ui.bookSpeaker.get(book.key) || '';
  const only = counts.length > 1 && counts.some((c) => c.speaker === want) ? want : '';
  const chip = (v: string, label: string) =>
    `<button class="chip ${v === only ? 'on' : ''}" type="button" aria-pressed="${v === only}" data-action="book-speaker" data-v="${esc(`${book.key}|${v}`)}">${esc(label)}</button>`;
  const scripture = book.category === '新约' || book.category === '旧约';
  const chips = scripture && counts.length > 1
    ? `<div class="chips sub-chips" role="group" aria-label="讲员">${chip('', '全部讲员')}${counts.map((c) => chip(c.speaker, `${spName(c.speaker)} ${c.count}`)).join('')}</div>`
    : '';
  const series = book.series
    .filter((s) => !only || s.lessons.some((l) => canonicalSpeaker(l.speakerName) === only))
    .sort((a, b) => seriesLastPlayed(b) - seriesLastPlayed(a));
  return chips + renderSeriesList(book, series);
}

function renderSeriesList(book: BookItem, series: SeriesItem[]): string {
  if (series.length === 1) {
    const s = series[0];
    const done = doneInSeries(s);
    const started = seriesLastPlayed(s) > 0;
    const nxt = nextUnfinishedInSeries(s);
    let html = '';
    if (done > 0 || started) {
      html += `<div class="progress-block"><div class="between"><span>已听完 ${done} / ${s.lessons.length} 课</span>${nxt ? `<span>下一课 ${esc(nxt.title)}</span>` : ''}</div>${progressLine(done / Math.max(s.lessons.length, 1))}</div>`;
    }
    if (nxt) {
      html += `<button class="btn" type="button" style="margin-top:14px" data-action="play" data-id="${nxt.key}">${ICON.play} ${esc(started ? `接着听 ${nxt.title}` : `从 ${nxt.title} 开始`)}</button>`;
    }
    html += sectionTitle('全部课程') + card(s.lessons.map((l, i) => lessonRow(l, i + 1)).join(''));
    return html;
  }

  let html = '';
  for (const s of series) {
    const done = doneInSeries(s);
    const started = seriesLastPlayed(s) > 0;
    const nxt = nextUnfinishedInSeries(s);
    const nextIdx = nxt ? s.lessons.indexOf(nxt) : 0;
    const all = ui.expanded.has(s.id);
    const indexed = s.lessons.map((l, i) => [l, i] as const);
    const shown = all ? indexed : indexed.slice(nextIdx, nextIdx + 2);
    html += `<div class="series-head">${speakerMark(s.teacher, 52)}<div><h2>${esc(s.teacher.endsWith(`·${book.name}`) ? s.teacher : `${s.teacher} · ${book.name}`)}</h2><p class="meta small">${esc(started ? `已听完 ${done} / ${s.lessons.length} 课${nxt ? ` · 下一课 ${nxt.title}` : ''}` : `${s.lessons.length} 课 · 未开始`)}</p></div></div>`;
    const footer = !all && s.lessons.length > shown.length ? `<button class="more-row" type="button" data-action="expand" data-v="${esc(s.id)}"><span>全部 ${s.lessons.length} 课</span>${ICON.chev}</button>` : '';
    html += card(shown.map(([l, i]) => lessonRow(l, i + 1)).join('') + footer);
  }
  return html;
}

export function pageBook(arg: string): string {
  const book = catalog.bookByArg(arg);
  if (!book) return pageNotFound();
  navInline(book.name, shareBtnHtml);

  const firstAudioLesson = book.series.flatMap((s) => s.lessons).find((l) => l.audioUrl);
  if (firstAudioLesson) player.prewarm(firstAudioLesson);

  const single = book.series.length === 1 ? book.series[0] : null;
  const meta = single
    ? `<p class="meta">${esc(`${single.teacher} · ${book.category === '系列' ? '专辑' : book.category}${isBookUpdating(book) ? ' · 每周更新' : ''}`)}</p><p class="meta small">${esc([book.earliestDate ? `${book.earliestDate} 起` : null, `共 ${book.lessonCount} ${single.flat ? '场' : '课'}`].filter(Boolean).join(' · '))}</p>`
    : `<p class="meta">${book.series.length} 个系列 · ${book.lessonCount} 课</p>`;

  let html = `<div class="book-head">${book.cover ? bookCover(book, 112) : cover(book.initial, 88, book.category)}<div><h1>${esc(book.name)}</h1>${meta}</div></div>`;
  if (book.desc) html += `<p class="album-desc">${esc(book.desc)}</p>`;
  html += renderBookReadingModules(book.name);

  const scripture = book.category === '新约' || book.category === '旧约';
  const chapHtml = scripture ? renderBookChapters(book) : '';
  if (!chapHtml) return html + renderBookBySpeaker(book);

  const tab = ui.bookTab === 'speaker' ? 'speaker' : 'chapter';
  html += seg([['chapter', '按章'], ['speaker', '按讲员']], tab, 'book-tab', '浏览方式', ' style="margin-top:16px"');
  return html + (tab === 'chapter' ? chapHtml : renderBookBySpeaker(book));
}

export function pageSpeaker(arg: string): string {
  const sp = catalog.speakerByArg(arg);
  if (!sp) return pageNotFound();
  if (ui.english && catalog.speakerHasEnglish(sp.name, true) && !catalog.englishLoaded) {
    void catalog.ensureEnglish();
  }
  const full = sp.fullName.endsWith('牧师') || !sp.isPastor ? sp.fullName : `${sp.fullName}牧师`;
  navInline(full, shareBtnHtml);

  let html = `<div class="book-head">${speakerMark(sp.name, 132)}<div><h1>${esc(full)}</h1>${sp.info ? `<p class="meta">${esc(sp.info)}</p>` : ''}<p class="meta small">${esc([`${sp.books.length} 卷`, `${sp.lessonCount} 课`, sp.latestDate ? `最新 ${sp.latestDate}` : null].filter(Boolean).join(' · '))}</p></div></div>`;

  const spSeries: Array<{ book: BookItem; series: SeriesItem; lessons: LessonItem[] }> = [];
  for (const cat of ['新约', '旧约', '专辑', '主日', '笔记', ...(ui.english ? ['英文'] : [])]) {
    for (const b of catalog.booksIn(cat, sp.name, ui.english)) {
      for (const s of b.series) {
        const ls = s.lessons.filter((l) => canonicalSpeaker(l.speakerName) === sp.name);
        if (ls.length) spSeries.push({ book: b, series: s, lessons: ls });
      }
    }
  }

  const allLessons = spSeries.flatMap((x) => x.lessons);
  const firstSpLesson = allLessons.find((l) => l.audioUrl);
  if (firstSpLesson) player.prewarm(firstSpLesson);
  const recent = allLessons
    .filter((l) => l.day)
    .sort((a, b) => ((a.day || '') < (b.day || '') ? 1 : -1))
    .slice(0, 3);
  if (recent.length && allLessons.length > 3) {
    html += sectionTitle('最近讲道');
    html += card(
      recent
        .map((l) => {
          const b = catalog.booksByKey.get(l.bookKey)!;
          return `<div class="row-split">${row({ href: lessonHref(l), title: l.title, caption: [b.name, l.day].filter(Boolean).join(' · '), badge: isFresh(l.day) ? '新' : null, lead: bookCover(b) })}${playBtn(l)}</div>`;
        })
        .join(''),
    );
  }

  const withGuide = allLessons.filter((l) => l.guide).sort((a, b) => ((a.day || '') < (b.day || '') ? 1 : -1));
  if (withGuide.length) {
    html += sectionTitle('讲道后小组讨论');
    html += card(
      withGuide
        .map((l) => row({ href: `#/guide/${l.key}`, title: fullLessonTitle(l), caption: [l.guide?.caption, l.day].filter(Boolean).join(' · '), lead: `<div class="lead-icon">${ICON.doc}</div>`, trail: ICON.chev }))
        .join(''),
    );
  }

  const openByDefault = spSeries.length <= 3;
  const byCat = new Map<string, typeof spSeries>();
  for (const item of spSeries) {
    const c = item.book.category === '系列' ? '专辑' : item.book.category;
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c)!.push(item);
  }
  for (const [cat, list] of byCat) {
    const total = list.reduce((a, x) => a + x.lessons.length, 0);
    html += sectionTitle(`${cat} · ${total} 课`);
    let body = '';
    for (const { book, series, lessons } of list) {
      const sub = series.flat ? '' : series.teacher.replace(sp.name, '').replace(/^牧师/, '').replace(/^[·・\s]+/, '');
      const title = sub ? `${book.name} · ${sub}` : book.name;
      const done = lessons.filter((l) => store.isFinished(l.id)).length;
      const caption = [[...new Set(lessons.map((l) => l.edition))].join(' / '), `${lessons.length} 课`, done ? `已听完 ${done}` : null].filter(Boolean).join(' · ');
      const k = `sp:${series.id}`;
      const expanded = openByDefault || ui.expanded.has(k);
      if (openByDefault) body += `<div class="chap-group">${esc(title)} · ${lessons.length} 课</div>`;
      else body += row({ action: 'sp-series', data: `data-v="${esc(k)}" aria-expanded="${expanded}"`, title, caption, lead: bookCover(book), trail: `<span class="sp-chev${expanded ? ' open' : ''}">${ICON.chev}</span>` });
      if (expanded) body += lessons.map((l, i) => lessonRow(l, i + 1)).join('');
    }
    html += card(body);
  }
  return html;
}

export function pageLesson(key: string): string {
  const l = catalog.lessonByAnyKey(key);
  if (!l) return pageNotFound();
  const book = catalog.booksByKey.get(l.bookKey);
  if (!book) return pageNotFound();
  const p = store.progress(l.id);
  const notes = store.notesFor(l.id);
  const fav = store.isFavorite(l.id);
  const liked = sync.likes.has(l.id);

  navInline(
    book.name,
    `<button class="icon-btn like-btn ${liked ? 'filled' : ''}" type="button" data-action="like" data-id="${l.key}" aria-label="点赞" aria-pressed="${liked}">${ICON.thumb}<span class="like-count">${likeLabel(l.id) === '点赞' ? '' : likeLabel(l.id)}</span></button><button class="icon-btn ${fav ? 'filled' : ''}" type="button" data-action="fav" data-id="${l.key}" aria-label="${fav ? '取消收藏' : '收藏'}" aria-pressed="${fav}">${ICON.heart}</button>${shareBtnHtml}`,
  );

  let btnLabel = '播放';
  if (player.isCurrent(l)) btnLabel = player.isPlaying ? '正在播放 · 打开播放页' : '已暂停 · 打开播放页';
  else if (p?.finished) btnLabel = '再听一遍';
  else if (p && p.position > 5) btnLabel = `接着听 · 从 ${clock(p.position)}`;

  player.prewarm(l, true);

  let html = l.cover ? `<img class="lesson-wide" src="${esc(absMedia(l.cover))}" alt="" decoding="async" onerror="this.remove()" />` : '';
  html += `<h1 class="lesson-title">${esc(fullLessonTitle(l))}</h1>`;
  html += `<p class="meta">${esc([l.day, p && p.duration > 0 ? `${Math.floor(p.duration / 60)} 分钟` : null, p?.finished ? '已听完' : null].filter(Boolean).join(' · '))}</p>`;
  html += altSwitchHtml(l);
  html += `<button class="btn" type="button" style="margin-top:16px" data-action="open-lesson" data-id="${l.key}" ${l.audioUrl ? '' : 'disabled'}>${ICON.play} ${esc(btnLabel)}</button>`;
  if (l.audioUrl) {
    const dlK = offlineKey(l.id, player.alt);
    const dlPct = offlineUi.active.get(dlK);
    const dlEntry = findOffline(l.id, player.alt);
    const dlVal = dlPct != null ? `cancel|${dlK}` : dlEntry ? `rm|${dlK}` : 'add';
    const dlIcon = dlPct != null ? ICON.spinner : dlEntry ? ICON.downloadDone : ICON.download;
    const dlText = dlPct != null ? `正在下载 ${dlPct > 0 ? `${dlPct}%` : '…'} · 取消` : dlEntry ? `已离线下载 (${fmtBytes(dlEntry.bytes)}) · 移除` : '下载本课（离线听）';
    html += `<button class="btn ghost" type="button" style="margin-top:8px" data-action="dl" data-id="${l.key}" data-v="${esc(dlVal)}">${dlIcon} ${esc(dlText)}</button>`;
  }

  tscript.probe(l, scheduleRender);
  const hasTscript = tscript.has(l);
  if (l.fileUrl || l.videoUrl || notes.length || hasTscript || l.guide) {
    html += sectionTitle('本课资料');
    let rows = '';
    if (l.guide) rows += row({ href: `#/guide/${l.key}`, title: l.guide.title, caption: l.guide.caption, lead: `<div class="lead-icon">${ICON.doc}</div>`, trail: ICON.chev });
    if (hasTscript) rows += row({ action: 'open-transcript', data: `data-id="${l.key}"`, title: '文字版', caption: '本课内容的文字整理，可边听边读', lead: `<div class="lead-icon">${ICON.doc}</div>`, trail: ICON.chev });
    if (l.fileUrl) {
      let name = l.fileUrl.split('/').pop() || '讲章.pdf';
      try {
        name = decodeURIComponent(name);
      } catch {}
      rows += extRow(l.fileUrl, ICON.doc, `${l.pdfLabel || '讲章'} PDF`, name);
    }
    if (l.videoUrl) rows += videoRowHtml(l, ui.videoKey, ui.videoPinned, true);
    if (notes.length) rows += row({ href: '#/notes', title: '我的笔记', caption: `${notes.length} 条`, lead: `<div class="lead-icon">${ICON.pencil}</div>`, trail: ICON.chev });
    html += card(rows);
  }

  const nxt = catalog.nextLessonInSeries(l);
  if (nxt) {
    html += sectionTitle('下一课');
    html += card(row({ href: lessonHref(nxt), title: fullLessonTitle(nxt), caption: nxt.day || null, lead: `<div class="lead-num">${l.idx + 1}</div>`, trail: ICON.chev }));
  }
  html += lessonTopicsSection(l.source?.orig?.u, l.short);
  html += lessonRelatedSection(l.source?.orig?.u, l.short);
  html += `<p class="lesson-kicker" style="margin-top:20px"><a class="kicker-link" href="${speakerHref(l.speakerName)}">${esc(l.seriesTeacher)}</a>${esc(` · ${book.name} · 第 ${l.idx} / ${l.seriesCount} 课`)}</p>`;
  html += renderSourceNote(l);
  return html;
}

export function pageFavorites(): string {
  navInline('收藏');
  const items = store.favorites.map((f) => catalog.lessonsById.get(f.lessonId)).filter((x): x is LessonItem => Boolean(x));
  const markGroups = new Map<string, Array<{ s: number; i: number; q: string; at: number }>>();
  for (const m of store.marks) {
    if (!catalog.lessonsById.has(m.lessonId)) continue;
    if (!markGroups.has(m.lessonId)) markGroups.set(m.lessonId, []);
    markGroups.get(m.lessonId)!.push(m);
  }
  if (!items.length && !markGroups.size) {
    return `<p class="empty">在课程页或播放页点收藏；在文字版里双击或长按一句，可收藏高亮那一句</p>`;
  }
  let html = [...markGroups.entries()]
    .map(([lid, ms]) => {
      const l = catalog.lessonsById.get(lid)!;
      return sectionTitle(`${fullLessonTitle(l)} · ${l.teacherName}`) + card([...ms].sort((a, b) => a.s - b.s || a.i - b.i).map((m) => renderMarkItem(l, m, true)).join(''));
    })
    .join('');
  if (items.length) {
    html += (markGroups.size ? sectionTitle('收藏的课') : '') + card(items.map(favLessonRow).join(''));
  }
  return html;
}

export function pageNotes(): string {
  navInline('我的笔记');
  if (!store.notes.length) return `<p class="empty">听课时点播放页的「记一句」，自动记下当前时间点</p>`;
  const byLesson = new Map<string, typeof store.notes>();
  for (const n of store.notes) {
    if (!byLesson.has(n.lessonId)) byLesson.set(n.lessonId, []);
    byLesson.get(n.lessonId)!.push(n);
  }
  return [...byLesson.entries()]
    .map(([lid, ns]) => {
      const l = catalog.lessonsById.get(lid);
      return (
        sectionTitle(l ? `${fullLessonTitle(l)} · ${l.teacherName}` : '已归档课程') +
        card(
          ns
            .sort((a, b) => a.time - b.time)
            .map((n) => noteCardItem(l, n.time, esc(n.text), `<span class="trail-text">${monthDay(n.created)}<button class="note-del" type="button" data-action="del-note" data-v="${n.id}">删除</button></span>`))
            .join(''),
        )
      );
    })
    .join('');
}

export function pageHistory(): string {
  navInline('收听记录');
  const list = store.history
    .map(([id, p]) => [catalog.lessonsById.get(id), p] as const)
    .filter((x): x is [LessonItem, (typeof x)[1]] => Boolean(x[0]));
  if (!list.length) return `<p class="empty">还没有收听记录</p>`;
  return card(list.map(histLessonRow).join(''));
}

export function pageAlbums(): string {
  navInline('专辑', searchBtn);
  hotCache.load();
  const tabs: Array<[string, string]> = [['hot', '最近火的'], ['new', '新上架'], ['all', '全部']];
  const tab = tabs.some(([v]) => v === ui.albumTab) ? ui.albumTab : 'all';
  return seg(tabs, tab, 'albums-tab', '排序') + albumGrid(sortedAlbums(tab), tab === 'all' ? null : tab);
}

export function pageGaolu(): string {
  navInline('高牧师 · 主日讲道', shareBtnHtml);
  const years = catalog.booksIn('主日').sort((a, b) => (a.name < b.name ? 1 : -1));
  return (
    `<p class="meta" style="margin:4px 0 12px">高路牧师（橡城华人希望教会）的主日讲道，按年份从新到旧。</p>` +
    card(
      years
        .map((b) => {
          const done = doneInBook(b);
          const caption = [done ? `已听完 ${done}` : null, `${b.lessonCount} 课`, b.latestDate ? `最新 ${b.latestDate}` : null].filter(Boolean).join(' · ');
          return row({ href: bookHref(b), title: `${b.name} 年`, caption, badge: isBookUpdating(b) ? '更新中' : null, lead: bookCover(b), trail: ICON.chev });
        })
        .join(''),
    )
  );
}

export function pageHope(): string {
  navInline('希望圣经教会', shareBtnHtml);
  const list = catalog.hopeLessons();
  return (
    `<p class="meta" style="margin:4px 0 12px">Hope Bible Church（加拿大安大略省 Oakville）主日讲道的中文配音，按讲道日期从新到旧排列。</p>` +
    card(
      list
        .map((l) => {
          let h = `<div class="row-split">${row({ href: lessonHref(l), title: l.title, caption: [l.day, l.speakerName, l.bookName].filter(Boolean).join(' · '), badge: isFresh(l.day) ? '新' : null, lead: speakerMark(l.speakerName, 44) })}${playBtn(l)}</div>`;
          if (l.guide) h += row({ href: `#/guide/${l.key}`, title: l.guide.title, caption: l.guide.caption, lead: `<div class="lead-icon">${ICON.doc}</div>`, trail: ICON.chev });
          return h;
        })
        .join(''),
    )
  );
}

export function pageGuide(key: string): string {
  const l = catalog.lessonByAnyKey(key);
  if (!l?.guide) return pageNotFound();
  navInline(l.guide.title, shareBtnHtml);
  const txt = loadMarkdownDoc(l.guide.md);
  let html =
    `<p class="meta">讲道：${esc(fullLessonTitle(l))} · ${esc(l.speakerName)}</p>` +
    `<div class="guide-actions"><button class="btn" type="button" data-action="play" data-id="${l.key}">${ICON.play} 播放讲道音频</button><a class="btn ghost" href="${lessonHref(l)}">打开播放页</a><button class="btn ghost" type="button" data-action="copy-guide-link" data-id="${l.key}">复制链接</button></div>`;
  if (txt === 'loading') html += `<p class="meta">正在取资料…</p>`;
  else if (!txt) html += `<p class="meta">资料暂时打不开，请稍后再试</p>`;
  else html += `<article class="note-body">${renderMarkdown(txt)}</article>`;
  html += `<div style="margin-top:16px">${card(row({ href: lessonHref(l), title: '回到讲道', caption: fullLessonTitle(l), lead: `<div class="lead-icon">${ICON.play}</div>`, trail: ICON.chev }))}</div>`;
  return html;
}

export function renderSearchResults(q: string): string {
  if (!q.trim()) {
    topicClicksCache.load();
    const sortedTopics = catalog.topics
      .map((t, i) => [t, i] as const)
      .sort((a, b) => (topicClicksCache.map.get(b[0][0]) || 0) - (topicClicksCache.map.get(a[0][0]) || 0) || a[1] - b[1])
      .map(([t]) => t);
    return (
      searchTopicsSection('') +
      sectionTitle('热门主题') +
      `<div class="chips" style="flex-wrap:wrap;overflow:visible">${sortedTopics
        .map(([w, c]) => `<button class="chip outline" type="button" data-action="topic" data-v="${esc(w)}">${esc(w)} · ${c}</button>`)
        .join('')}</div>`
    );
  }

  const { books, lessons } = catalog.search(q, ui.english);
  let html = '';
  if (!books.length && !lessons.length) html = `<p class="empty">没有找到与「${esc(q)}」相关的课程</p>`;
  if (books.length) {
    html += sectionTitle(`书卷 / 专辑 · ${books.length}`);
    html += card(books.slice(0, 12).map((b) => row({ href: bookHref(b), title: b.name, caption: `${b.lessonCount} 课`, lead: bookCover(b), trail: ICON.chev })).join(''));
  }
  if (lessons.length) {
    const spkOptions = [...new Set(lessons.map((l) => spName(l.speakerName)))];
    const edOptions = [...new Set(lessons.map((l) => l.edition))];
    const filtered = lessons.filter(
      (l) => (!ui.searchSpeaker || spName(l.speakerName) === ui.searchSpeaker) && (!ui.searchEdition || l.edition === ui.searchEdition),
    );
    if (spkOptions.length > 1 || edOptions.length > 1) {
      html += `<div class="search-filters">
        <label>讲员<select data-filter="speaker"><option value="">全部讲员</option>${spkOptions.map((s) => `<option value="${esc(s)}"${ui.searchSpeaker === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
        <label>版本<select data-filter="edition"><option value="">全部版本</option>${edOptions.map((d) => `<option value="${esc(d)}"${ui.searchEdition === d ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
      </div>`;
    }
    html += sectionTitle(`课程 · ${filtered.length}`);
    const shown = filtered.slice(0, ui.searchLimit);
    const more = filtered.length > shown.length ? `<button class="more-row" type="button" data-action="search-more"><span>继续加载（还有 ${filtered.length - shown.length} 课）</span>${ICON.chev}</button>` : '';
    html += card(
      shown
        .map((l) => {
          const b = catalog.booksByKey.get(l.bookKey)!;
          return `<div class="row-split">${row({ href: lessonHref(l), title: fullLessonTitle(l), caption: [spName(l.speakerName), l.edition, l.day].filter(Boolean).join(' · '), lead: bookCover(b) })}${playBtn(l)}</div>`;
        })
        .join('') + more,
    );
  }
  return searchTopicsSection(q) + html + librarySearchSection(q);
}

export function pageSearch(): string {
  navInline('搜索');
  topicList();
  if (ui.english && !catalog.englishLoaded) void catalog.ensureEnglish();
  return `<label class="search-field">${ICON.search}<input id="search-input" type="search" enterkeyhint="search" placeholder="搜索书卷、讲员、经文主题、日期" autocomplete="off" value="${esc(ui.query)}" /><button class="clear-btn" type="button" data-action="clear-search" aria-label="清除" ${ui.query ? '' : 'hidden'}>${ICON.close}</button></label><div id="search-results">${renderSearchResults(ui.query)}</div>`;
}

export function pagePaths(): string {
  navInline('主题精选路径');
  return pathsIndexHtml();
}
export function pagePath(arg: string): string {
  navInline('主题精选路径');
  return pathHtml(arg);
}

export { pageTextChapter, pageTextSermon, pageTopic, pageTopics, pageVoices, pageCompare };

export function pageNotFound(): string {
  navInline('');
  return `<p class="empty">找不到这一页，可能课程目录已更新</p>`;
}

// 听到（Tingdao）v2 纯视觉原子、图标常量、存储键与 Markdown 渲染器（零状态、零反向依赖）

import { avatarSlugFor } from './catalog.ts';
import { absMedia } from './endpoints.ts';
import { shareViaNative } from './native-bridge.ts';
import { clock, copyToClipboard, esc } from './transcript.ts';
import type { BookItem, LessonItem } from './types.ts';

export const SPEAKER_KEY = 'tingdao-books-speaker-v1';
export const SPEAKER_LANG_KEY = 'tingdao-books-speaker-lang-v1';
export const CATEGORY_KEY = 'tingdao-books-category-v1';
export const BROWSE_KEY = 'tingdao-books-browse-v1';
export const BOOKTAB_KEY = 'tingdao-book-tab-v1';
export const THEME_KEY = 'tingdao-theme-v1';
export const PALETTE_KEY = 'tingdao-palette-v1';
export const FONT_KEY = 'tingdao-font-size-v1';
export const ENGLISH_KEY = 'tingdao-english-v1';

export const CATEGORIES = ['旧约', '新约', '主日', '专辑'];

export const ROOTS: Record<string, string> = { '': 'home', books: 'books', extra: 'extra', study: 'study' };

export const ICON: Record<string, string> = {
  chev: '<svg class="chev" viewBox="0 0 14 14"><path d="M5.2 2.8 9.4 7l-4.2 4.2"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M14.5 5.5 8 12l6.5 6.5"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M6.5 9.5 12 15l5.5-5.5"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.3"/><path d="m15.6 15.6 4.4 4.4"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M12 3.5v11M8 7.5l4-4 4 4M5 13v5.5q0 2.5 2.5 2.5h9q2.5 0 2.5-2.5V13"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20S4 15 4 9.3a4.6 4.6 0 0 1 8-3 4.6 4.6 0 0 1 8 3C20 15 12 20 12 20z"/></svg>',
  thumb: '<svg viewBox="0 0 24 24"><path d="M7 11v9H4.5q-1.5 0-1.5-1.5v-6Q3 11 4.5 11H7zm0 0 4-6.2q1-1.2 2.5.4v4.3h4.5q2 0 1.7 2l-1 6.5q-.3 2-2.2 2H7"/></svg>',
  pencil: '<svg viewBox="0 0 24 24"><path d="m16 4 4 4L8 20H4v-4z"/></svg>',
  pencilLine: '<svg viewBox="0 0 24 24"><path d="M12 20h8M15.5 4l4.5 4.5L8.5 20H4v-4.5z"/></svg>',
  doc: '<svg viewBox="0 0 24 24"><path d="M14 3.5H7q-2 0-2 2v13q0 2 2 2h10q2 0 2-2v-10zM14 3.5v5h5M9 13h6M9 17h4"/></svg>',
  video: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="12.5" height="12" rx="2.5"/><path d="m15.5 10 5-3v10l-5-3"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8.5 5.6q0-1.4 1.2-.8l9.2 6q1.1.7 0 1.4l-9.2 6q-1.2.6-1.2-.8z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><rect x="6.2" y="5" width="4.2" height="14" rx="2"/><rect x="13.6" y="5" width="4.2" height="14" rx="2"/></svg>',
  spinner: '<svg class="td-spin" viewBox="0 0 24 24"><path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5h-2.2A6.3 6.3 0 1 1 12 5.7z"/></svg>',
  wave: '<svg viewBox="0 0 24 24"><rect x="4.5" y="9" width="3" height="8" rx="1.5"/><rect x="10.5" y="5" width="3" height="14" rx="1.5"/><rect x="16.5" y="10.5" width="3" height="6.5" rx="1.5"/></svg>',
  nextEnd: '<svg viewBox="0 0 24 24"><path d="M5.5 6.2 15 12l-9.5 5.8z" fill="currentColor" stroke="none"/><path d="M18.2 6v12"/></svg>',
  autoNext: '<svg viewBox="0 0 24 24"><path d="M4 7.5h12a4 4 0 0 1 0 8H6.5M9.5 12.5l-3 3 3 3"/></svg>',
  flag: '<svg viewBox="0 0 24 24"><path d="M5 21V4m0 1q4-1.5 8 0t6 0v9q-2 1.5-6 0t-8 0"/></svg>',
  userPlus: '<svg viewBox="0 0 24 24"><circle cx="9.5" cy="8" r="3.5"/><path d="M3.5 19.5a6.2 6.2 0 0 1 12 0M19 8.5v6M16 11.5h6"/></svg>',
  back15: '<svg viewBox="0 0 32 32"><path d="M9.2 9.8A9.8 9.8 0 1 0 16 6.2h-2"/><path d="M15.2 2.8v6.8L10.4 6.2z" fill="currentColor" stroke="none"/><text x="16" y="19.8" text-anchor="middle">15</text></svg>',
  fwd15: '<svg viewBox="0 0 32 32"><path d="M22.8 9.8A9.8 9.8 0 1 1 16 6.2h2"/><path d="M16.8 2.8v6.8l4.8-3.4z" fill="currentColor" stroke="none"/><text x="16" y="19.8" text-anchor="middle">15</text></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 17.5v1.5q0 1.5 1.5 1.5h11q1.5 0 1.5-1.5v-1.5"/></svg>',
  downloadDone: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.5 2.5 4.8-5"/></svg>',
};

export const REPORT_KINDS: Array<[string, string]> = [
  ['repeat', '重复'],
  ['split', '断句'],
  ['translate', '翻译错'],
  ['misread', '念错'],
  ['other', '其他'],
];

export const searchBtn = `<a class="icon-btn" href="#/search" aria-label="搜索">${ICON.search}</a>`;
export const shareBtnHtml = `<button class="icon-btn" type="button" data-action="share" aria-label="分享">${ICON.share}</button>`;
export const extRow = (href: string, icon: string, title: string, caption: string, extra = '') =>
  `<a class="row" href="${esc(href)}" target="_blank" rel="noopener"${extra}><div class="lead-icon">${icon}</div><div class="row-main"><div class="row-title"><span>${esc(title)}</span></div><div class="row-caption">${esc(caption)}</div></div>${ICON.chev}</a>`;

export function ytId(url?: string): string {
  if (!url) return '';
  const m = url.replace(/。/g, '.').match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?.*?v=|live\/|embed\/|shorts\/))([\w-]{11})/);
  return m ? m[1] : '';
}

export function videoRowHtml(l: LessonItem, openKey: string, pinned: boolean, allowPin: boolean): string {
  if (!l.videoUrl) return '';
  const id = ytId(l.videoUrl);
  if (!id) return extRow(l.videoUrl, ICON.video, '视频', '观看视频', ' data-pause-audio');
  const open = openKey === l.key;
  const start = l.startSec ? `&start=${Math.floor(l.startSec)}` : '';
  return (
    `<button class="row" type="button" data-action="toggle-video" data-id="${l.key}" aria-expanded="${open}"><div class="lead-icon">${ICON.video}</div><div class="row-main"><div class="row-title"><span>视频</span></div><div class="row-caption">${open ? '点击收起视频窗口' : '点击展开视频窗口直接播放'}</div></div>${ICON.chev}</button>` +
    (open
      ? `<div class="video-box${pinned && allowPin ? ' pinned' : ''}"><div class="video-bar"><span>视频播放</span><div class="video-acts">${allowPin ? `<button type="button" data-action="pin-video">${pinned ? '取消置顶' : '置顶'}</button>` : ''}<a href="${esc(l.videoUrl.replace(/。/g, '.'))}" target="_blank" rel="noopener" data-pause-audio>YouTube</a><button type="button" data-action="close-video">收起</button></div></div><div class="video-frame"><iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0${start}" title="${esc(l.title)}" allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture" allowfullscreen loading="lazy"></iframe></div></div>`
      : '')
  );
}

// ── 防闪烁 DOM 替换（保留已解码的同地址 <img> 节点，根治 iOS 主屏 PWA 重绘闪动）──
export function setHtmlKeepImages(el: HTMLElement, html: string): void {
  const keep = new Map<string, HTMLImageElement[]>();
  for (const img of el.querySelectorAll('img')) {
    if (!img.complete || !img.naturalWidth) continue;
    const k = img.getAttribute('src') || '';
    if (!k) continue;
    if (!keep.has(k)) keep.set(k, []);
    keep.get(k)!.push(img);
  }
  el.innerHTML = html;
  if (!keep.size) return;
  for (const img of el.querySelectorAll('img')) {
    const old = keep.get(img.getAttribute('src') || '')?.shift();
    if (!old) continue;
    for (const a of [...old.attributes]) if (!img.hasAttribute(a.name)) old.removeAttribute(a.name);
    for (const a of [...img.attributes]) if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
    img.replaceWith(old);
  }
}

export const isFresh = (day?: string | null): boolean => Boolean(day && Date.now() - new Date(day).getTime() < 21 * 86_400_000);
export const isBookUpdating = (b: BookItem): boolean => isFresh(b.latestDate);
export const monthDay = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
};
export const hoursText = (sec: number): string =>
  sec >= 3600 ? `${(sec / 3600).toFixed(1)} 小时` : `${Math.max(0, Math.floor(sec / 60))} 分钟`;

export const dayMs = (d: string): number => new Date(`${d}T12:00:00`).getTime();
export const dayAgo = (at: number): string => {
  const d = Math.round((new Date().setHours(12, 0, 0, 0) - new Date(at).setHours(12, 0, 0, 0)) / 86_400_000);
  return d <= 0 ? '今天' : d === 1 ? '昨天' : `${d} 天前`;
};
export function timeAgo(ms: number): string {
  const m = Math.max(0, (Date.now() - ms) / 60_000);
  if (m < 1) return '刚刚';
  if (m < 60) return `${Math.floor(m)} 分钟前`;
  if (dayAgo(ms) === '今天') return `${Math.floor(m / 60)} 小时前`;
  return dayAgo(ms);
}

export function cover(char: string, size: number, category: string, title: string | null = null): string {
  const big = size >= 160;
  const year = char.length === 4 && /^\d{4}$/.test(char);
  const lines = year ? [char.slice(0, 2), char.slice(2)] : [char];
  const fs = size * (big ? 0.42 : 0.5) * ([...lines[0]].length > 1 ? 0.72 : 1);
  const glyph = lines
    .map((line, i) => {
      const dx = lines.length > 1 ? (i === 0 ? -size * 0.07 : size * 0.07) : 0;
      const mt = i === 0 ? 0 : big ? -fs * 0.18 : -size * 0.15;
      return `<span style="font-size:${fs}px;transform:translateX(${dx}px);margin-top:${mt}px">${esc(line)}</span>`;
    })
    .join('');
  const chars = lines.length > 1 ? `<span class="cover-lines">${glyph}</span>` : glyph;
  const style = `width:${size}px;height:${size}px;border-radius:${size * 0.21}px`;
  const inner =
    big && title
      ? `<div class="cover-stack" style="gap:${size * 0.04}px">${chars}<i class="cover-rule" style="width:${size * 0.16}px"></i><span class="cover-name" style="font-size:${size * 0.07}px">${esc(title)}</span></div>`
      : chars;
  return `<div class="cover" data-cat="${esc(category)}" style="${style}" aria-hidden="true">${inner}</div>`;
}

export function bookCover(b: BookItem, size = 44, forceSunday = false): string {
  if (!b.cover) return cover(forceSunday && b.category === '主日' ? '主' : b.initial, size, b.category);
  return `<div class="cover" data-cat="${esc(b.category)}" style="width:${size}px;height:${size}px;border-radius:${size * 0.21}px" aria-hidden="true"><span style="font-size:${size * 0.5}px">${esc(b.initial)}</span><img class="cover-img" src="${esc(absMedia(b.cover))}" alt="" loading="lazy" decoding="async" onerror="this.remove()" /></div>`;
}

export function speakerMark(teacher: string, size = 40): string {
  const slug = avatarSlugFor(teacher);
  const img = slug ? `<img src="${esc(absMedia(slug))}" alt="" decoding="async" onerror="this.remove()" />` : '';
  return `<div class="speaker-mark" style="width:${size}px;height:${size}px;font-size:${size * 0.5}px" aria-hidden="true">${esc([...teacher][0] || '')}${img}</div>`;
}

export const progressLine = (v: number, width: number | null = null): string =>
  `<div class="progress"${width ? ` style="width:${width}px"` : ''}><i style="width:${Math.min(Math.max(v, 0), 1) * 100}%"></i></div>`;

export const seriesProgress = (done: number, total: number): string =>
  total <= 8
    ? `<div class="dots">${Array.from({ length: total }, (_, i) => `<i class="${i < done ? 'on' : ''}"></i>`).join('')}</div>`
    : progressLine(total ? done / total : 0, 56);

export function row(opts: {
  href?: string | null;
  action?: string | null;
  data?: string;
  title: string;
  caption?: string | null;
  em?: boolean;
  badge?: string | null;
  lead?: string;
  trail?: string;
  cls?: string;
  disabled?: boolean;
  /** 外部链接：新窗口打开（神学课出处原始链接） */
  external?: boolean;
}): string {
  const body = `${opts.lead || ''}<div class="row-main"><div class="row-title"><span>${esc(opts.title)}</span>${opts.badge ? `<span class="badge">${esc(opts.badge)}</span>` : ''}</div>${opts.caption ? `<div class="row-caption">${esc(opts.caption)}</div>` : ''}</div>${opts.trail || ''}`;
  const c = `row ${opts.em ? 'em' : ''} ${opts.cls || ''}`;
  if (opts.href && !opts.disabled) return `<a class="${c}" href="${opts.href}"${opts.external ? ' target="_blank" rel="noopener"' : ''}>${body}</a>`;
  if (opts.action) return `<button class="${c}" type="button" data-action="${opts.action}" ${opts.data || ''} ${opts.disabled ? 'disabled' : ''}>${body}</button>`;
  return `<div class="${c}">${body}</div>`;
}

export const card = (inner: string): string => `<div class="card">${inner}</div>`;
export const sectionTitle = (t: string): string => `<h2 class="section-title">${esc(t)}</h2>`;
export const bookHref = (b: BookItem): string => `#/book/${b.key}`;
export const lessonHref = (l: LessonItem): string => `#/lesson/${l.key}`;
export const playBtn = (l: LessonItem): string => `<button class="row-play" type="button" data-action="play" data-id="${l.key}" aria-label="播放">${ICON.play}</button>`;
export const noteCardItem = (l: LessonItem | undefined, time: number, bodyHtml: string, trail: string): string =>
  `<div class="note-item"><div class="note-top">${l ? `<button class="note-time" type="button" data-action="play-at" data-id="${l.key}" data-t="${time}">${ICON.play} ${clock(time)}</button>` : `<span class="note-time">${clock(time)}</span>`}${trail}</div><p class="note-text">${bodyHtml}</p></div>`;

export function renderMarkdown(md: string): string {
  const inline = (t: string) =>
    esc(t)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  let html = '';
  let para: string[] = [];
  const lists: Array<[number, 'ul' | 'ol']> = [];
  const flush = () => {
    if (para.length) html += `<p>${para.map(inline).join('<br>')}</p>`;
    para = [];
  };
  const close = (to = -1) => {
    while (lists.length && lists[lists.length - 1][0] > to) html += `</li></${lists.pop()![1]}>`;
  };
  for (const raw of md.split('\n')) {
    const line = raw.replace(/\s+$/, '');
    const li = line.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
    if (li) {
      flush();
      const ind = li[1].length;
      const tag: 'ul' | 'ol' = /\d/.test(li[2]) ? 'ol' : 'ul';
      close(ind);
      const top = lists[lists.length - 1];
      if (top && top[0] === ind) html += '</li>';
      else {
        lists.push([ind, tag]);
        html += `<${tag}>`;
      }
      html += `<li>${inline(li[3])}`;
      continue;
    }
    if (!line.trim()) {
      flush();
      close();
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h || line === '---') {
      flush();
      close();
      html += h ? `<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>` : '<hr>';
      continue;
    }
    if (lists.length) {
      html += ` ${inline(line.trim())}`;
      continue;
    }
    para.push(line);
  }
  flush();
  close();
  return html;
}

export async function shareGenericUrl(title: string, url: string, toast: (m: string) => void): Promise<void> {
  if (shareViaNative(`${title}\n${url}`)) {
    toast('已调起分享或复制');
    return;
  }
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, url });
      return;
    } catch (e: unknown) {
      if ((e as Error)?.name === 'AbortError') return;
    }
  }
  if (await copyToClipboard(url)) toast('链接已复制');
}

/** 名称网格：和圣经目录的章数格（.chap）同一套格子，格里放名字 + 小字说明。专辑、神学主题库共用，一屏多项、一点就进。 */
export const nameCell = (o: { href: string; title: string; caption?: string | null; cls?: string }): string =>
  `<a class="chap name${o.cls ? ` ${o.cls}` : ''}" href="${esc(o.href)}"><span class="chap-n">${esc(o.title)}</span>${o.caption ? `<span class="chap-c">${esc(o.caption)}</span>` : ''}</a>`;
export const nameGrid = (cells: string[]): string => `<div class="chap-grid names">${cells.join('')}</div>`;

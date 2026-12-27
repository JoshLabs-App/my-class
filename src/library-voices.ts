// 按经文查「各讲员怎么讲」：读 public/library/voices/<卷>.json（scripts/library/export_voices.py 生成的静态文件，每章每位讲员最多 10 篇，带节范围）。
// 章级：书卷章页给一块三位讲员各一条的入口；整页 #/voices/<卷>.<章>[.<节>] 并排（竖排）列出，选一节只留讲到这一节的讲道。
// 全部用现有组件（row / card / sectionTitle），一句话摘要 = 摘要卡核心论点第一句，点进去是文字讲道页或课页。

import { canonIdsOf } from './bible-books.ts';
import { BIBLE_CATALOG_SECTIONS } from './shared/bible-catalog/bible-catalog-data.ts';
import { navInline } from './pages-main.ts';
import { catalog, renderNow } from './runtime.ts';
import { esc } from './transcript.ts';
import { ICON, card, lessonHref, row, sectionTitle } from './ui-kit.ts';

const BASE = 'https://td.askbible.me/library/voices/';

interface Voice {
  i: string;
  t: string;
  d: string;
  l: string;
  b: string;
  /** 本章里讲到的节范围；第二个数 0 = 到本章末 */
  v: [number, number];
  k: 0 | 1;
  /** 有音频时的课短码（系列/课） */
  a?: string;
}
type SpeakerKey = 'mac' | 'piper' | 'gaolu';
type ChapterVoices = Partial<Record<SpeakerKey, Voice[]>>;
type BookVoices = Record<string, ChapterVoices>;

const SPEAKERS: Array<[SpeakerKey, string]> = [
  ['mac', '麦克阿瑟'],
  ['piper', '派博'],
  ['gaolu', '高路'],
];
const SHOW = 5;

const cache = new Map<string, BookVoices | 'loading' | 'fail'>();

function loadVoices(code: string): BookVoices | null {
  const hit = cache.get(code);
  if (hit && hit !== 'loading' && hit !== 'fail') return hit;
  if (hit) return null;
  cache.set(code, 'loading');
  void fetch(`${BASE}${code}.json`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j: BookVoices) => {
      cache.set(code, j);
      renderNow();
    })
    .catch(() => {
      cache.set(code, 'fail');
      renderNow();
    });
  return null;
}

const covers = (x: Voice, verse: number): boolean => verse >= x.v[0] && (x.v[1] === 0 || verse <= x.v[1]);
const spanOf = (x: Voice): number => (x.v[1] === 0 ? 999 : x.v[1] - x.v[0] + 1);

function voiceRow(x: Voice): string {
  const lesson = x.a ? catalog.lessonsByShort.get(x.a) : undefined;
  return row({
    href: lesson ? lessonHref(lesson) : `#/text/${encodeURIComponent(x.i)}`,
    title: x.t,
    caption: `${x.b}${x.d ? ` · ${x.d}` : ''}：${x.l}`,
    cls: 'wrap',
    trail: ICON.chev,
  });
}

/** 取 n 篇：按排名走，但尽量让起始节不重复（免得一章 5 篇全是同一节） */
function diverse(list: Voice[], n: number): Voice[] {
  const out: Voice[] = [];
  const seen = new Set<number>();
  for (const x of list) if (out.length < n && !seen.has(x.v[0])) (out.push(x), seen.add(x.v[0]));
  for (const x of list) if (out.length < n && !out.includes(x)) out.push(x);
  return out;
}

/** 书卷章页里的入口块：每位讲员一条（取讲得最完整的一篇），点标题进整页并排、按节查看。没数据就不显示 */
export function chapterVoicesSection(bookName: string, chapter: string): string {
  const ids = canonIdsOf(bookName);
  if (ids.length !== 1 || !/^\d+$/.test(chapter)) return '';
  const data = loadVoices(ids[0]);
  const ch = data?.[chapter];
  if (!ch) return '';
  const body = SPEAKERS.map(([k, name]) => {
    const list = ch[k];
    if (!list?.length) return '';
    const pick = [...list.filter((x) => x.k === 0)].sort((a, b) => spanOf(b) - spanOf(a))[0] || list[0];
    return `<div class="chap-group">${esc(name)}</div>${voiceRow(pick)}`;
  }).join('');
  if (!body) return '';
  return `<h2 class="section-title between"><span>各讲员怎么讲这一章</span><a class="text-btn" href="#/voices/${ids[0]}.${chapter}">并排 / 按节</a></h2>${card(body)}`;
}

/** 整页：#/voices/ROM.8 或 #/voices/ROM.8.28 */
export function pageVoices(arg: string): string {
  const [code, chRaw, vRaw] = decodeURIComponent(arg.split('?')[0]).split('.');
  const canon = BIBLE_CATALOG_SECTIONS.flatMap((x) => x.books).find((b) => b.id === code);
  if (!canon || !/^\d+$/.test(chRaw || '')) {
    navInline('各讲员怎么讲');
    return `<p class="empty">没有找到这一章</p>`;
  }
  const verse = /^\d+$/.test(vRaw || '') ? Number(vRaw) : 0;
  const title = `${canon.name} ${chRaw}${verse ? `:${verse}` : ' 章'}`;
  navInline('各讲员怎么讲');
  const data = loadVoices(code);
  if (!data) return cache.get(code) === 'fail' ? `<p class="empty">暂时打不开，请稍后再试</p>` : `<p class="empty">正在载入…</p>`;
  const ch = data[chRaw];
  let html = `<h1 class="nav-title-large" style="margin:4px 0">${esc(title)}</h1><p class="meta small" style="margin:0 0 12px">麦克阿瑟、派博、高路怎么讲这${verse ? '一节' : '一章'}。每条是讲道摘要的一句话，点进去看完整摘要和出处，请以原文和圣经为准。</p>`;
  if (!ch) return html + `<p class="empty">资料库里还没有讲到这一章的讲道</p><div class="card">${row({ href: `#/tx/${code}.${chRaw}`, title: '看这一章的文字讲道', trail: ICON.chev })}</div>`;
  // 节选择：1..本章数据里出现的最大节；选中后只留讲到这一节的讲道
  let maxV = 1;
  for (const [k] of SPEAKERS) for (const x of ch[k] || []) maxV = Math.max(maxV, x.v[0], x.v[1]);
  const opts = [`<option value="">全章</option>`, ...Array.from({ length: maxV }, (_, n) => `<option value="${n + 1}"${verse === n + 1 ? ' selected' : ''}>第 ${n + 1} 节</option>`)].join('');
  html += `<div class="search-filters"><label>按节查看<select data-filter="voice-verse" data-ref="${esc(`${code}.${chRaw}`)}">${opts}</select></label></div>`;
  let shown = 0;
  for (const [k, name] of SPEAKERS) {
    const all = (ch[k] || []).filter((x) => !verse || covers(x, verse));
    const list = (verse ? all.slice(0, SHOW) : diverse(all, SHOW)).sort((a, b) => a.v[0] - b.v[0]);
    if (!list.length) {
      html += sectionTitle(name) + `<p class="meta small" style="margin:0 0 8px">${verse ? '没有收录专门讲这一节的讲道' : '没有收录讲这一章的讲道'}</p>`;
      continue;
    }
    shown += list.length;
    html += sectionTitle(`${name} · ${all.length > SHOW ? `${SHOW}/${all.length}` : all.length} 篇`) + card(list.map(voiceRow).join(''));
  }
  if (verse && !shown) html += `<p class="meta small" style="margin:12px 0">这一节没有专门的讲道，可以看全章，或读前后几节所在的讲道。</p>`;
  return html;
}

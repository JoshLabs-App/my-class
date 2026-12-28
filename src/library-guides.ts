// 本周导读（首页）与学习路径（课外页 / 主题页入口）。
// 数据是 Claude 一次生成好的静态文件：public/library/weekly.json（52 周，按日期轮换，循环）、public/library/paths.json（15 条路径：神学主线 + 14 条主题路径，每条 6-14 步）。
// scripts/library/curate_build.py 生成；挑选时已剔除争议议题的讲道，所以对所有人公开。不做推送。
// 全部用现有组件：row / card / sectionTitle。

import { canonIdsOf } from './bible-books.ts';
import { catalog, renderNow } from './runtime.ts';
import { esc } from './transcript.ts';
import { topicGraph } from './library-related.ts';
import { ICON, bookHref, card, lessonHref, row, sectionTitle } from './ui-kit.ts';

const BASE = 'https://td.askbible.me/library/';

interface GItem { i: string; t: string; s: string; d: string; l: string; a?: string; n?: string }
interface Week { start: string; kind: 'topic' | 'book'; id: string; name: string; intro: string; items: GItem[] }
interface GPath { id: string; title: string; sub: string; summary: string; topics: string[]; steps: GItem[] }

function fetchOnce<T>(name: string): () => T | null {
  let v: T | 'loading' | 'fail' | null = null;
  return () => {
    if (v && v !== 'loading' && v !== 'fail') return v;
    if (v) return null;
    v = 'loading';
    void fetch(`${BASE}${name}.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: T) => {
        v = j;
        renderNow();
      })
      .catch(() => {
        v = 'fail';
      });
    return null;
  };
}
const weekly = fetchOnce<{ start: string; weeks: Week[] }>('weekly');
const pathsData = fetchOnce<{ paths: GPath[] }>('paths');

/** 按日期轮换：从 start（周一）起每 7 天换一期，52 期用完从头再来；还没到 start 就先显示第一期 */
export function weekIndex(start: string, n: number, now = new Date()): number {
  // 用 UTC 日历天数相减，夏令时切换不会差一天
  const [y, m, d] = start.split('-').map(Number);
  const days = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(y, m - 1, d)) / 86_400_000);
  return days < 0 ? 0 : Math.floor(days / 7) % n;
}

const meta = (x: GItem): string => [x.s, x.d].filter(Boolean).join(' · ');
// 导读标题是内容题（如「诗篇第一篇」），实际课名可能是「诗篇 · 第 2 课」且带片头跳过秒数；
// 行内明示实际课名，点进去标题对得上（巡检 P1）。
const actualTitle = (x: GItem): string => {
  const l = x.a ? catalog.lessonsByShort.get(x.a) : undefined;
  return l ? ` · ${l.bookName} ${l.title}` : '';
};

function itemHref(x: GItem): string {
  const lesson = x.a ? catalog.lessonsByShort.get(x.a) : undefined;
  return lesson ? lessonHref(lesson) : `#/text/${encodeURIComponent(x.i)}`;
}

function bookLinkFor(name: string): string | null {
  for (const b of catalog.booksByKey.values()) {
    if ((b.category === '新约' || b.category === '旧约') && canonIdsOf(b.name).length === 1 && b.name === name) return bookHref(b);
  }
  return null;
}

/** 首页「本周导读」：一个主题或一卷书 + 3 篇讲道 + 一句导读 */
export function homeWeeklySection(): string {
  const d = weekly();
  if (!d?.weeks.length) return '';
  const w = d.weeks[weekIndex(d.start, d.weeks.length)];
  const link = w.kind === 'topic' ? `#/topic/${esc(w.id)}` : bookLinkFor(w.name);
  const head = `<h2 class="section-title between"><span>本周导读 · ${esc(w.name)}</span>${link ? `<a class="text-btn" href="${link}">${w.kind === 'topic' ? '看主题' : '看这卷书'}</a>` : ''}</h2>`;
  const body = w.items.map((x) => row({ href: itemHref(x), title: x.t, caption: `${meta(x)}${actualTitle(x)}：${x.l}`, cls: 'wrap', trail: ICON.chev })).join('');
  return `${head}<p class="body-text" style="margin:0 0 8px">${esc(w.intro)}</p>${card(body)}`;
}

/** 课外页入口卡（和「神学主题库」同一种模块行）的数量说明 */
export const PATHS_COUNT_HINT = '15 条路径 · 神学主线、称义、圣灵、祷告、婚姻、末世等 · 按创造、救赎、教会、末世的先后排';
export const PATHS_COUNT = 15;

/** 主题页顶部：这个主题挂了哪几条学习路径 */
export function pathsForTopicSection(topicId: string): string {
  const d = pathsData();
  const hit = d?.paths.filter((p) => p.topics.includes(topicId)) || [];
  if (!hit.length) return '';
  return sectionTitle('主题精选路径') + card(hit.map((p) => row({ href: `#/path/${esc(p.id)}`, title: p.title, caption: `${p.steps.length} 步 · ${p.sub}`, trail: ICON.chev })).join(''));
}

const pathRow = (p: GPath): string => row({ href: `#/path/${esc(p.id)}`, title: p.title, caption: `${p.steps.length} 步 · ${p.summary}`, trail: ICON.chev });

/** 学习路径总表：神学主线单列在最前，其余 14 条按主题的神学先后（创造 → 堕落 → 救赎 → 教会 → 末世）分组排；排序数据没取到就照原顺序 */
export function pathsIndexHtml(): string {
  const d = pathsData();
  if (!d) return `<p class="empty">正在载入…</p>`;
  const intro = `<p class="meta" style="margin:4px 0 12px">按主题由浅入深排好的讲道路径，每一步一句话说明读什么、为什么。讲道来自麦克阿瑟、派博、高路，摘要依据讲道原文整理（生成的摘要供参考），请以原文和圣经为准。</p>`;
  const g = topicGraph();
  const main = d.paths.find((p) => p.id === 'mainline');
  const rest = d.paths.filter((p) => p.id !== 'mainline');
  if (!g) return intro + card(d.paths.map(pathRow).join(''));
  let html = intro;
  if (main) html += sectionTitle('先读这一条') + card(pathRow(main));
  const rank = new Map(g.paths.order.map((id, n) => [id, n]));
  const sorted = [...rest].sort((a, b) => (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99));
  let last = -1;
  let buf: GPath[] = [];
  const flush = () => {
    if (buf.length) html += sectionTitle(last >= 0 ? g.stages[last]?.name || '其他' : '其他') + card(buf.map(pathRow).join(''));
    buf = [];
  };
  for (const p of sorted) {
    const st = g.paths.stage[p.id] ?? -1;
    if (st !== last) (flush(), (last = st));
    buf.push(p);
  }
  flush();
  return html;
}

/** 读完这条，接着读神学顺序里的下一条（神学主线、没有排序数据时不显示） */
function nextPathSection(id: string, all: GPath[]): string {
  const g = topicGraph();
  const nx = g && all.find((x) => x.id === g.paths.next[id]);
  if (!g || !nx) return '';
  return sectionTitle('读完接着读') + card(row({ href: `#/path/${esc(nx.id)}`, title: nx.title, caption: `${g.stages[g.paths.stage[nx.id]]?.name || ''} · ${nx.steps.length} 步`, trail: ICON.chev }));
}

export function pathHtml(arg: string): string {
  const d = pathsData();
  if (!d) return `<p class="empty">正在载入…</p>`;
  const p = d.paths.find((x) => x.id === decodeURIComponent(arg.split('?')[0]));
  if (!p) return `<p class="empty">没有找到这条学习路径</p>`;
  const steps = p.steps
    .map((x, n) => row({ href: itemHref(x), title: x.t, caption: `${x.n || x.l}（${meta(x)}${actualTitle(x)}）`, cls: 'wrap', lead: `<div class="lead-num">${n + 1}</div>`, trail: ICON.chev }))
    .join('');
  const topic = p.topics[0];
  return (
    `<h1 class="nav-title-large" style="margin:4px 0">${esc(p.title)}</h1><p class="meta" style="margin:0 0 4px">${esc(p.summary)}</p>` +
    sectionTitle(`${p.steps.length} 步 · ${p.id === 'mainline' ? '按先后顺序' : '由浅入深'}`) +
    card(steps) +
    card(row({ href: `#/topic/${esc(topic)}`, title: '看主题综述', caption: '这个主题的讲道综述与出处', trail: ICON.chev })) +
    nextPathSection(p.id, d.paths) +
    `<p class="meta small" style="margin:12px 0">每一步点进去是这篇讲道的摘要或课页，请以原文和圣经为准。</p>`
  );
}

export const primeGuides = (): void => {
  weekly();
  pathsData();
};

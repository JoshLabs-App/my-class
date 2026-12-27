// 讲道之间的关联（静态数据，scripts/library/relations_build.py 生成，页面只取需要的那一小片，不拖慢页面）：
//  · 每篇讲道底部「相关讲道」3-5 篇，含「同一段经文，其他讲员怎么讲」，已去掉同讲员同系列的重复：public/library/related/<NNN>.json（按 id 哈希分 128 片）
//  · 主题页「相关主题」「神学脉络」：public/library/topic-graph.json（79 个主题的共现与神学先后顺序）
// 争议议题的讲道只给管理员看（条目带 c=1，沿用 theology-gate 的开关）。全部用现有组件 row / card / sectionTitle / chip。

import { catalog, renderNow } from './runtime.ts';
import { contestedVisible } from './theology-gate.ts';
import { esc } from './transcript.ts';
import { lessonSermonId, topicChip, topicList, topicOpen } from './topic-links.ts';
import type { TopicInfo } from './topic-links.ts';
import { ICON, card, lessonHref, row, sectionTitle } from './ui-kit.ts';

const BASE = 'https://td.askbible.me/library/';
const SHARDS = 128;
const SPEAKER: Record<string, string> = { mac: '麦克阿瑟', piper: '派博', gaolu: '高路' };

interface Rel {
  i: string;
  t: string;
  s: string;
  d?: string;
  /** 为什么相关 */
  w: string;
  /** 1 = 同一段经文、其他讲员 */
  g?: 1;
  /** 有音频时的课短码 */
  a?: string;
  /** 1 = 争议议题的讲道，只给管理员 */
  c?: 1;
}
type Shard = Record<string, Rel[]>;

/** FNV-1a 32 位（和 relations_build.py 同一个算法），决定一篇讲道在哪一片 */
export function shardOf(id: string): number {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(id)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % SHARDS;
}

const shards = new Map<number, Shard | 'loading' | 'fail'>();

function loadShard(n: number): Shard | null {
  const hit = shards.get(n);
  if (hit && hit !== 'loading' && hit !== 'fail') return hit;
  if (hit) return null;
  shards.set(n, 'loading');
  void fetch(`${BASE}related/${String(n).padStart(3, '0')}.json`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j: Shard) => {
      shards.set(n, j);
      renderNow();
    })
    .catch(() => shards.set(n, 'fail'));
  return null;
}

function relRow(x: Rel): string {
  const lesson = x.a ? catalog.lessonsByShort.get(x.a) : undefined;
  return row({
    href: lesson ? lessonHref(lesson) : `#/text/${encodeURIComponent(x.i)}`,
    title: x.t,
    caption: [SPEAKER[x.s] || x.s, x.d, x.w].filter(Boolean).join(' · '),
    cls: 'wrap',
    trail: ICON.chev,
  });
}

/** 讲道页底部：同一段经文其他讲员怎么讲 + 相关讲道。数据还没取到、或这篇没有相关讲道时返回空串 */
export function relatedSermonsSection(sermonId: string): string {
  if (!sermonId) return '';
  const list = loadShard(shardOf(sermonId))?.[sermonId];
  if (!list?.length) return '';
  const shown = list.filter((x) => !x.c || contestedVisible());
  const same = shown.filter((x) => x.g);
  const rest = shown.filter((x) => !x.g);
  let html = '';
  if (same.length) html += sectionTitle('同一段经文，其他讲员怎么讲') + card(same.map(relRow).join(''));
  if (rest.length) html += sectionTitle('相关讲道') + card(rest.map(relRow).join(''));
  return html;
}

/** 课页（有音频的讲道）：先认出这一课对应资源库里的哪一篇讲道（原讲道网址，或接口按课程短号查映射），认不出就不显示 */
export function lessonRelatedSection(origUrl?: string | null, short?: string | null): string {
  const id = lessonSermonId(short, origUrl);
  return id ? relatedSermonsSection(id) : '';
}

// ── 主题脉络 ──
export interface TopicGraph {
  stages: Array<{ id: string; name: string; topics: string[] }>;
  rel: Record<string, Array<[string, number]>>;
  paths: { order: string[]; stage: Record<string, number>; next: Record<string, string> };
}
let graph: TopicGraph | 'loading' | 'fail' | null = null;

export function topicGraph(): TopicGraph | null {
  if (graph && graph !== 'loading' && graph !== 'fail') return graph;
  if (graph) return null;
  graph = 'loading';
  void fetch(`${BASE}topic-graph.json`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j: TopicGraph) => {
      graph = j;
      renderNow();
    })
    .catch(() => {
      graph = 'fail';
    });
  return null;
}

/** 主题页：常一起讲到的主题 + 上一站 / 下一站（按创造、堕落、救赎、教会、末世的先后）。数据没到先不显示 */
export function topicRelatedSection(id: string): string {
  const g = topicGraph();
  const list = topicList();
  if (!g || !list) return '';
  const by = new Map(list.map((t) => [t.id, t]));
  const rel = (g.rel[id] || [])
    .map(([b, n]) => [by.get(b), n] as const)
    .filter((x): x is readonly [TopicInfo, number] => Boolean(x[0] && topicOpen(x[0])))
    .slice(0, 6);
  const flat = g.stages.flatMap((s) => s.topics.map((t) => [t, s.name] as const));
  const at = flat.findIndex(([t]) => t === id);
  const open = (i: number) => {
    const t = by.get(flat[i]?.[0] || '');
    return t && topicOpen(t) ? t : null;
  };
  let prev: TopicInfo | null = null;
  let next: TopicInfo | null = null;
  for (let i = at - 1; i >= 0 && !prev; i--) prev = open(i);
  for (let i = at + 1; i < flat.length && !next; i++) next = open(i);
  let html = '';
  if (rel.length) {
    html += sectionTitle('相关主题');
    html += `<div class="chips" style="flex-wrap:wrap;overflow:visible;margin:0 0 4px">${rel.map(([t, n]) => topicChip(t, `${n} 篇同讲`)).join('')}</div>`;
    html += `<p class="meta small" style="margin:0 0 12px">数字是同时讲到这两个主题的讲道篇数，常一起讲的排在前面。</p>`;
  }
  if (at >= 0 && (prev || next)) {
    const step = (t: TopicInfo, label: string) => row({ href: `#/topic/${esc(t.id)}`, title: t.zh, caption: `${label} · ${flat.find(([x]) => x === t.id)?.[1] || ''}`, trail: ICON.chev });
    html += sectionTitle('神学脉络') + card((prev ? step(prev, '上一站') : '') + (next ? step(next, '下一站') : ''));
  }
  return html;
}

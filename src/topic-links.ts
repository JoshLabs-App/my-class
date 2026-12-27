// 神学主题库的入口共用件：主题表（含每个主题的讲道篇数）只取一次，首页 / 搜索 / 讲道页 / 章页 / 主题库页都读这一份。
// 争议主题（contested）沿用 theology-gate 的现有开关：不是管理员的，推荐位和新入口里不出现、标签不可点；主题库页本身保持原样（D-545）。
// 只做入口和排序，不改分类与文案；样式全部用现有 .chip / .chips / row。

import { renderNow } from './runtime.ts';
import { contestedVisible } from './theology-gate.ts';
import { esc } from './transcript.ts';
import { ICON, card, nameCell, nameGrid, row, sectionTitle } from './ui-kit.ts';

const SITE = 'https://td.askbible.me/library/topics/';
const COUNT_API = 'https://td.askbible.me/api/library/topics';

export interface TopicInfo {
  id: string;
  zh: string;
  group: string;
  contested: boolean;
  note: string;
  /** 这个主题下的讲道篇数（接口没取到时为 0） */
  sermons: number;
}

let all: TopicInfo[] | null = null;
let state: 'idle' | 'loading' | 'fail' = 'idle';

/** 主题表；还没取到返回 null（并发起请求，取到后重画）。篇数取不到时照常给表，只是没有篇数 */
export function topicList(): TopicInfo[] | null {
  if (all) return all;
  if (state === 'idle') {
    state = 'loading';
    const counts = fetch(COUNT_API)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { topics?: Array<{ id: string; sermons: number }> } | null) => new Map((j?.topics || []).map((t) => [t.id, t.sermons])))
      .catch(() => new Map<string, number>());
    void Promise.all([
      fetch(`${SITE}index.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))),
      counts,
    ])
      .then(([idx, n]: [{ topics: Array<Omit<TopicInfo, 'sermons'>> }, Map<string, number>]) => {
        all = idx.topics.map((t) => ({ ...t, sermons: n.get(t.id) || 0 }));
        renderNow();
      })
      .catch(() => {
        state = 'fail';
        renderNow();
      });
  }
  return null;
}

export const topicsFailed = (): boolean => state === 'fail';

/** 这个主题此刻能不能在入口里露出：争议主题只给管理员 */
export const topicOpen = (t: TopicInfo): boolean => !t.contested || contestedVisible();

/** 按讲道篇数从多到少（同篇数按原顺序）；争议主题按开关过滤 */
export function topicsByHeat(): TopicInfo[] {
  return (topicList() || []).filter(topicOpen).sort((a, b) => b.sermons - a.sermons);
}

export const topicCount = (t: TopicInfo): string => (t.sermons ? `${t.sermons} 篇` : '');

/** 主题标签（芯片）：可点，进 #/topic/<id>；争议主题对管理员标红 */
export function topicChip(t: Pick<TopicInfo, 'id' | 'zh' | 'contested'>, count = ''): string {
  return `<a class="chip outline${t.contested ? ' admin-only' : ''}" href="#/topic/${esc(t.id)}">${esc(t.zh)}${count ? ` · ${esc(count)}` : ''}</a>`;
}

/** 一排主题标签（横向滑动，同首页其他芯片行） */
export function topicChipRow(list: TopicInfo[], withCount = true): string {
  return `<div class="chips">${list.map((t) => topicChip(t, withCount ? topicCount(t) : '')).join('')}</div>`;
}

/** 男人、女人：主题和对应课程放在一起，是「按主题」里置顶的一组 */
const GENDER_GROUPS: Array<{ title: string; topic: string; courses: Array<[string, string]> }> = [
  { title: '男人', topic: 'manhood', courses: [['真正男人的探索', '/MEN/'], ['男人生活课', '/MEN-LIFE/'], ['男性人物志', '/MEN-PORTRAITS/']] },
  { title: '女人', topic: 'womanhood', courses: [['女性人物志', '/WOMEN-V2/'], ['女人生活课', '/WOMEN-V4/']] },
];

function genderSection(list: TopicInfo[]): string {
  const by = new Map(list.map((t) => [t.id, t]));
  return GENDER_GROUPS.map((g) => {
    const t = by.get(g.topic);
    const cells = [
      ...(t && topicOpen(t) ? [nameCell({ href: `#/topic/${t.id}`, title: '讲道综述', caption: topicCount(t) || null })] : []),
      ...g.courses.map(([title, href]) => nameCell({ href, title, caption: '课程' })),
    ];
    return sectionTitle(g.title) + nameGrid(cells);
  }).join('');
}

/** 「按主题」整块：男人 / 女人置顶，其后最多人讲的一排，再是按分类排的全部主题（紧凑网格）。书卷页和主题库页共用 */
export function topicsBrowse(): string {
  const list = topicList();
  if (!list) return topicsFailed() ? `<p class="empty">暂时打不开主题库，请稍后再试</p>` : `<p class="empty">正在载入…</p>`;
  const groups = new Map<string, TopicInfo[]>();
  for (const t of list) groups.set(t.group, [...(groups.get(t.group) || []), t]);
  const heat = (l: TopicInfo[]) => l.reduce((n, t) => n + t.sermons, 0);
  const ordered = [...groups.entries()].map(([g, l]) => [g, [...l].sort((a, b) => b.sermons - a.sermons)] as const).sort((a, b) => heat(b[1]) - heat(a[1]));
  const total = heat(list);
  let html = genderSection(list);
  const hot = topicsByHeat().slice(0, 8);
  if (hot[0]?.sermons) html += sectionTitle('讲得最多') + topicChipRow(hot);
  if (total) html += `<p class="meta small" style="margin:16px 0 -6px">全部 ${list.length} 个主题 · ${ordered.length} 个分类 · 按讲道篇数从多到少排</p>`;
  for (const [g, l] of ordered) {
    html += sectionTitle(g);
    html += nameGrid(l.map((t) => nameCell({ href: `#/topic/${t.id}`, title: t.zh, caption: [t.contested ? '争议' : '', t.sermons ? `${t.sermons} 篇` : ''].filter(Boolean).join(' · ') || null, cls: t.contested ? 'contested' : '' })));
  }
  return html;
}

/** 首页：男人、女人置顶的热门神学主题一排 + 全部主题入口（数据没到之前不占位） */
export function homeTopicsSection(): string {
  const open = topicsByHeat();
  const pinned = ['manhood', 'womanhood'].map((id) => open.find((t) => t.id === id)).filter((t): t is TopicInfo => Boolean(t));
  const hot = [...pinned, ...open.filter((t) => !pinned.includes(t))].slice(0, 10);
  if (!hot.length) return '';
  return `<h2 class="section-title between"><span>神学主题</span><button class="section-more" type="button" data-action="browse" data-v="topic">全部主题</button></h2>${topicChipRow(hot)}`;
}

/** 搜索：空搜索时给热门神学主题；有关键词时列出名称或简介命中的主题 */
export function searchTopicsSection(q: string): string {
  const key = q.trim().toLowerCase();
  if (!key) {
    const hot = topicsByHeat().slice(0, 12);
    if (!hot.length) return '';
    return `<h2 class="section-title between"><span>神学主题库</span><a class="text-btn" href="#/topics">全部主题</a></h2><div class="chips" style="flex-wrap:wrap;overflow:visible">${hot.map((t) => topicChip(t, topicCount(t))).join('')}</div>`;
  }
  const hit = topicsByHeat().filter((t) => t.zh.toLowerCase().includes(key) || t.note.toLowerCase().includes(key)).slice(0, 4);
  if (!hit.length) return '';
  return sectionTitle('神学主题') + card(hit.map((t) => row({ href: `#/topic/${t.id}`, title: t.zh, caption: [topicCount(t) && `${topicCount(t)}讲道`, t.note].filter(Boolean).join(' · ') || null, trail: ICON.chev })).join(''));
}

/** 讲道页底部的主题标签：只给 id + 中文名；对照主题表补上争议标记，没取到表就按不争议处理但不可点的情形由调用方决定 */
export function sermonTopicChips(tags: Array<{ id: string; zh: string }>): string {
  const byId = new Map((topicList() || []).map((t) => [t.id, t]));
  const items = tags.map((t) => ({ ...t, contested: byId.get(t.id)?.contested ?? true }));
  return `<div class="chips" style="flex-wrap:wrap;overflow:visible;margin:0 0 12px">${items
    .map((t) => (!t.contested || contestedVisible() ? topicChip(t) : `<span class="chip">${esc(t.zh)}</span>`))
    .join('')}</div>`;
}

/** 本章常谈的主题：取这章讲道摘要里出现最多的主题（接口 suggest 的 tp 字段是主题中文名），对照主题表给链接 */
const chapterTopics = new Map<string, string[] | 'loading'>();
export function chapterTopicsSection(bookName: string, chapter: string): string {
  const list = topicList();
  const key = `${bookName} ${chapter}`;
  const hit = chapterTopics.get(key);
  if (!list) return '';
  if (!hit) {
    chapterTopics.set(key, 'loading');
    void fetch(`https://td.askbible.me/api/library/suggest?limit=20&q=${encodeURIComponent(key)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { items?: Array<{ tp?: string[] }> }) => {
        const n = new Map<string, number>();
        for (const it of j.items || []) for (const z of it.tp || []) n.set(z, (n.get(z) || 0) + 1);
        chapterTopics.set(key, [...n.entries()].sort((a, b) => b[1] - a[1]).map(([z]) => z));
        renderNow();
      })
      .catch(() => chapterTopics.set(key, []));
    return '';
  }
  if (hit === 'loading') return '';
  const byZh = new Map(list.map((t) => [t.zh, t]));
  const picks = hit.map((z) => byZh.get(z)).filter((t): t is TopicInfo => Boolean(t && topicOpen(t))).slice(0, 6);
  if (!picks.length) return '';
  return `${sectionTitle('本章常谈的主题')}${topicChipRow(picks, false)}`;
}

/**
 * 课页对应资源库里的哪一篇讲道：
 *  · 课里带原讲道网址的（麦克阿瑟 / 派博，约 115 课）直接从网址认；
 *  · 其余课问接口 /api/library/lesson?short=<课程短号>（服务端按标题、日期、主经文等多个信号对好的映射表，把握低的不挂）。
 * 还没问回来、或对不上都返回 ''（页面不显示这一块）。接口的回答顺便带上主题标签，存进 lessonTags，省一次请求。
 */
const shortIds = new Map<string, string | 'loading' | 'none'>();
const lessonTags = new Map<string, Array<{ id: string; zh: string }> | 'loading'>();
export function lessonSermonId(short?: string | null, origUrl?: string | null): string {
  const u = origUrl || '';
  const g = /gty\.org\/sermons\/(\d+-\d+)/.exec(u);
  const d = /desiringgod\.org\/messages\/([^/?#]+)/.exec(u);
  if (g) return `mac:${g[1]}`;
  if (d) return `piper:${d[1]}`;
  if (!short) return '';
  const hit = shortIds.get(short);
  if (hit === undefined) {
    shortIds.set(short, 'loading');
    void fetch(`https://td.askbible.me/api/library/lesson?short=${encodeURIComponent(short)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { found?: boolean; id?: string; topics?: Array<{ id: string; zh: string }> }) => {
        if (j.found && j.id) {
          shortIds.set(short, j.id);
          lessonTags.set(j.id, j.topics || []);
        } else shortIds.set(short, 'none');
        renderNow();
      })
      .catch(() => shortIds.set(short, 'none'));
    return '';
  }
  return hit === 'loading' || hit === 'none' ? '' : hit;
}

/** 课程页（有音频的讲道）底部的相关主题：对上资源库里的摘要卡才显示（见 lessonSermonId），对不上就不显示 */
export function lessonTopicsSection(origUrl?: string | null, short?: string | null): string {
  const k = lessonSermonId(short, origUrl);
  if (!k) return '';
  const hit = lessonTags.get(k);
  if (!hit) {
    lessonTags.set(k, 'loading');
    void fetch(`https://td.askbible.me/api/library/sermon?id=${encodeURIComponent(k)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { topics?: Array<{ id: string; zh: string }> }) => {
        lessonTags.set(k, j.topics || []);
        renderNow();
      })
      .catch(() => lessonTags.set(k, []));
    return '';
  }
  if (hit === 'loading' || !hit.length) return '';
  return sectionTitle('相关主题') + sermonTopicChips(hit);
}

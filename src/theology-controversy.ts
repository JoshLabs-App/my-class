// 神学争议区（D-362，跟 00神学课网站「资料库 · 争议区」同一份数据）：讲到教会内部看法不一的题目的课，按题目列出。
// 数据单一来源在 00神学课 src/data/controversy.ts，构建时导出 https://sx.askbible.me/data/v1/controversy.json；听到不存副本。
// 立场：主张 = 讲员明确为某一看法辩护；倾向 = 介绍几种看法后表明倾向；介绍 = 只平列各家，不选边。课本身照常可学。
// 00神学课还没发布这份数据（或取不到）时，争议区和课上的标记都不显示，其他照常。

import { renderNow } from './runtime.ts';
import { contestedVisible } from './theology-gate.ts';
import { THEOLOGY_ORIGIN as SX } from './theology-progress.ts';
import { esc } from './transcript.ts';
import { ICON, card, row, sectionTitle } from './ui-kit.ts';

export type ControversyStance = '主张' | '倾向' | '介绍';
interface ControversyItem {
  num: number;
  course: string;
  lessons: number[];
  stance: ControversyStance;
  note: string;
}
interface ControversyTopic {
  id: string;
  title: string;
  desc: string;
  items: ControversyItem[];
}

let topics: ControversyTopic[] | null = null;
let state: 'idle' | 'loading' | 'ok' | 'error' = 'idle';

/** 管理员通行码由 theology.ts 取（00神学课凭登录令牌发，服务端认它才给 controversy.json）；还没拿到就返回 null */
let keyOf: () => string | null = () => null;
export function setControversyKey(fn: () => string | null): void {
  keyOf = fn;
}

/** 取一次争议区数据（只给管理员，且要带通行码）；取到了重画 */
export function ensureControversy(): void {
  if (!contestedVisible()) {
    topics = null;
    state = 'idle';
    return;
  }
  const k = keyOf();
  if (!k || state !== 'idle') return;
  state = 'loading';
  fetch(`${SX}data/v1/controversy.json?k=${encodeURIComponent(k)}`, { mode: 'cors' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then(
      (d: { topics?: ControversyTopic[] }) => {
        topics = Array.isArray(d.topics) ? d.topics : [];
        state = 'ok';
        renderNow();
      },
      () => {
        state = 'error';
      },
    );
}

/** 某门课某一课所在的争议题目（可能不止一个） */
export function controversyFor(num: number, n: number): Array<{ topic: ControversyTopic; item: ControversyItem }> {
  if (!topics || !contestedVisible()) return [];
  const out: Array<{ topic: ControversyTopic; item: ControversyItem }> = [];
  for (const topic of topics) for (const item of topic.items) if (item.num === num && item.lessons.includes(n)) out.push({ topic, item });
  return out;
}

function counts(): { courses: number; lessons: number } {
  const keys = new Set<string>();
  const courses = new Set<number>();
  for (const t of topics || [])
    for (const it of t.items) {
      courses.add(it.num);
      for (const n of it.lessons) keys.add(`${it.num}-${n}`);
    }
  return { courses: courses.size, lessons: keys.size };
}

/** 神学首页底部的入口行；没数据时不显示 */
export function controversyEntry(): string {
  ensureControversy();
  if (!contestedVisible() || !topics?.length) return '';
  const c = counts();
  return (
    `<h2 class="section-title admin-only">争议区（仅管理员可见）</h2>` +
    card(row({ href: '#/theology/controversy', cls: 'admin-only', title: '有争议的题目', caption: `${topics.length} 个题目 · ${c.courses} 门课 ${c.lessons} 课 · 课程照常可学`, lead: `<div class="lead-icon">${ICON.doc}</div>`, trail: ICON.chev }))
  );
}

/** 课页顶部提示：这一课讲到了哪些有争议的题目、讲员的立场 */
export function controversyNote(num: number, n: number): string {
  const hits = controversyFor(num, n);
  if (!hits.length) return '';
  const lines = hits.map(({ topic, item }) => `「${topic.title}」（讲员${item.stance}）：${item.note}`);
  return `<a class="album-desc admin-only" href="#/theology/controversy" style="display:block;margin:10px 0 12px">争议区（仅管理员可见） · 这一课讲到教会内部看法不一的题目。${esc(lines.join(' '))}</a>`;
}

/** #/theology/controversy：按题目列出课程，点进那一门课的第一处 */
export function pageControversy(lessonHash: (num: number, n: number) => string | null): string {
  ensureControversy();
  if (!contestedVisible()) return `<p class="empty">没有找到这个页面</p>`;
  if (state === 'error') return `<p class="empty">争议区暂时打不开，请检查网络后再试</p>`;
  if (!topics) return `<p class="empty">正在打开争议区…</p>`;
  if (!topics.length) return `<p class="empty">还没有整理争议题目</p>`;
  const c = counts();
  let html = `<p class="meta admin-only" style="margin:4px 2px 8px">仅管理员可见：别人看不到这一页，服务端也不给数据。</p><p class="album-desc" style="margin:4px 0 12px">${esc(
    `下面这些课讲到教会内部看法不一的题目，共 ${c.courses} 门课 ${c.lessons} 课。课程照常可学，这里只标出讲员的立场：主张 = 明确为某一看法辩护；倾向 = 介绍几种看法后表明倾向；介绍 = 只平列各家。`,
  )}</p>`;
  for (const t of topics) {
    html += sectionTitle(t.title);
    if (t.desc) html += `<p class="meta" style="margin:0 2px 8px">${esc(t.desc)}</p>`;
    html += card(
      t.items
        .map((it) => {
          const href = lessonHash(it.num, it.lessons[0]);
          return row({
            href: href || `#/theology/course/${it.num}`,
            title: `${it.course} · 第 ${it.lessons.join('、')} 课`,
            badge: it.stance,
            caption: it.note,
            cls: 'wrap admin-only',
            trail: ICON.chev,
          });
        })
        .join(''),
    );
  }
  return html;
}

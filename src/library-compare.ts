// 争议议题「各方立场对照」（仅管理员，沿用 theology-gate：非管理员进来等同没有这一页）。
// 数据 public/library/compare.json（scripts/library/compare_build.py：各讲员立场摘要 + 出处记录 + 拆成 2-3 个具体问题的一句话对照）。
// 只并排列出各讲员各自的讲法与依据，不归纳共同点、不裁决（资源库回答规则第 5 条）；开头固定一句、末尾固定提醒，文案写死在这里。
// 全部用现有组件：row / card / sectionTitle。

import { navInline } from './pages-main.ts';
import { renderNow } from './runtime.ts';
import { contestedVisible } from './theology-gate.ts';
import { esc } from './transcript.ts';
import { ICON, card, row, sectionTitle } from './ui-kit.ts';

const URL_ = 'https://td.askbible.me/library/compare.json';

interface Ev { ref: string; id: string; t: string; d: string; q: string }
interface SpeakerView { key: string; name: string; summary: string; n: number; ev: Ev[] }
interface Dim { q: string; pos: Array<{ speaker: string; text: string; ev: string[] }> }
interface CompareTopic { id: string; zh: string; group: string; note: string; question: string; dims: Dim[]; speakers: SpeakerView[] }

let data: CompareTopic[] | 'loading' | 'fail' | null = null;
function load(): CompareTopic[] | null {
  if (Array.isArray(data)) return data;
  if (data) return null;
  data = 'loading';
  void fetch(URL_)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j: { topics: CompareTopic[] }) => {
      data = j.topics;
      renderNow();
    })
    .catch(() => {
      data = 'fail';
      renderNow();
    });
  return null;
}

/** 这个主题有没有对照页（用于主题页 / 主题库给管理员放入口；数据没到时先不放） */
export const hasCompare = (id: string): boolean => Array.isArray(data) && data.some((t) => t.id === id);
export function primeCompare(): void {
  if (contestedVisible()) load();
}

const FIXED_OPEN = '这是基督徒之间有不同看法的议题，不属于福音核心（因信称义、基督的救赎等不能含糊），各人持守自己所在教会与牧者的立场。';
const FIXED_CLOSE = '本页只并排列出三位讲员各自的讲法和出处，不判断谁对谁错，也不是圣经唯一的立场；摘要依据讲道原文整理（生成的摘要供参考），请以原文和圣经为准，并与所在教会的牧者一同查考。某位讲员在某一问题下没有出现，只表示本页收录的记录里没有涉及，不代表他没有讲过。';

const evLink = (e: Ev): string => `#/text/${encodeURIComponent(e.id)}`;

/** 主题页 / 主题库给管理员的入口行（红色，同其他争议入口） */
export function compareEntryRow(id: string): string {
  if (!contestedVisible() || !hasCompare(id)) return '';
  return card(row({ href: `#/compare/${esc(id)}`, title: '各讲员立场对照', caption: '并排看三位讲员的讲法与依据（仅管理员可见）', cls: 'admin-only', trail: ICON.chev }));
}
export function compareIndexRow(): string {
  if (!contestedVisible()) return '';
  return sectionTitle('争议议题') + card(row({ href: '#/compare', title: '各方立场对照', caption: '24 个争议议题，并排列出各讲员的立场（仅管理员可见）', cls: 'admin-only', trail: ICON.chev }));
}

export function pageCompare(arg: string): string {
  navInline('立场对照');
  if (!contestedVisible()) return `<p class="empty">找不到这一页，可能课程目录已更新</p>`;
  const list = load();
  if (!list) return data === 'fail' ? `<p class="empty">暂时打不开，请稍后再试</p>` : `<p class="empty">正在载入…</p>`;
  const id = decodeURIComponent(arg.split('?')[0]);
  if (!id) {
    const groups = new Map<string, CompareTopic[]>();
    for (const t of list) groups.set(t.group, [...(groups.get(t.group) || []), t]);
    let html = `<p class="meta" style="margin:4px 0 12px">${esc(FIXED_OPEN)}</p><p class="meta small" style="margin:-4px 0 12px">选一个议题，并排看麦克阿瑟、派博、高路各自怎么讲、依据在哪。</p>`;
    for (const [g, l] of groups) html += sectionTitle(g) + card(l.map((t) => row({ href: `#/compare/${esc(t.id)}`, title: t.zh, caption: t.note || t.question, cls: 'admin-only', trail: ICON.chev })).join(''));
    return html;
  }
  const t = list.find((x) => x.id === id);
  if (!t) return `<p class="empty">这个议题还没有对照页</p>`;
  const names = new Map(t.speakers.map((s) => [s.key, s]));
  let html = `<h1 class="nav-title-large" style="margin:4px 0">${esc(t.zh)}</h1><p class="meta" style="margin:0 0 8px">${esc(FIXED_OPEN)}</p><p class="body-text" style="margin:0 0 4px">${esc(t.question)}</p>`;
  for (const d of t.dims) {
    html += sectionTitle(d.q);
    html += card(
      d.pos
        .map((p) => {
          const s = names.get(p.speaker);
          const e = s?.ev.find((x) => x.ref === p.ev[0]);
          return row({ href: e ? evLink(e) : null, title: s?.name || p.speaker, caption: p.text, cls: 'wrap', trail: e ? ICON.chev : '' });
        })
        .join(''),
    );
  }
  for (const s of t.speakers) {
    html += sectionTitle(`${s.name}的立场与依据`);
    html += card(`<p class="body-text" style="margin:6px 0">${esc(s.summary)}</p>`);
    html += `<p class="meta small" style="margin:8px 0 4px">依据（点进去看这篇讲道的摘要和原文链接）</p>`;
    html += card(s.ev.map((e) => row({ href: evLink(e), title: e.t, caption: `${e.d ? `${e.d} · ` : ''}${e.q}`, cls: 'wrap', trail: ICON.chev })).join(''));
  }
  return html + `<p class="meta small" style="margin:12px 0">${esc(FIXED_CLOSE)}</p>`;
}

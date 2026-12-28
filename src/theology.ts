// 神学页（底栏中间「神学」，D-314）：学习路线 → 课程 → 课页（要点 / 讲稿 / 闪卡 / 自测 / 讨论 + 讲解音频）。
// 数据单一来源在 00神学课：构建时导出 https://sx.askbible.me/data/v1/（index.json + lesson/<key>.json），
// 讲稿笔记读 /catalog/cNN/LN.md，讲解音频读 /audio/*（R2）。本模块只取数和渲染，全部用听到现有组件，不另写样式。
// 讲解音频交给全局播放器（单实例迷你条），切页不断播。按需懒加载，不进主包。

import { navInline, navLarge, seg } from './pages-main.ts';
import { catalog, nav, player, renderNow, store, sync } from './runtime.ts';
import { readLocal, writeLocal } from './store.ts';
import { isAdminSession } from './feeds.ts';
import { controversyEntry, controversyFor, controversyNote, ensureControversy, pageControversy, setControversyKey } from './theology-controversy.ts';
import { THEOLOGY_ORIGIN as SX, isTheologyDone, setTheologyLast, setTheologyQuiz, theologyState, toggleTheologyDone } from './theology-progress.ts';
import { esc } from './transcript.ts';
import type { LessonItem } from './types.ts';
import { ICON, card, cover, progressLine, renderMarkdown, row, sectionTitle } from './ui-kit.ts';
import { topicsBrowse } from './topic-links.ts';
import { PATHS_COUNT_HINT } from './library-guides.ts';

interface IndexLesson {
  n: number;
  key: string;
  title: string;
  minutes: number;
  /** 有没有讲解音频（00神学课导出；旧数据没有这个字段时不显示「只有讲稿」） */
  lecture?: boolean;
}
interface IndexCourse {
  num: number;
  cat: string;
  title: string;
  en: string;
  speaker: string;
  lessons: IndexLesson[];
  /** 外部课程（第三千禧年）的出处：机构、讲员、原课名、原始链接 */
  source?: SourceInfo;
  /** 只有英文原稿、没有中文（不配音） */
  noZh?: boolean;
}
interface SourceInfo {
  org: string;
  speaker: string;
  original: string;
  url: string;
}
interface IndexRoute {
  id: string;
  name: string;
  desc: string;
  courses: number[];
}
interface TheologyIndex {
  schemaVersion: number;
  routes: IndexRoute[];
  courses: IndexCourse[];
}
interface LessonData {
  key: string;
  courseNum: number;
  n: number;
  title: string;
  subtitle: string;
  oneLiner: string;
  minutes: number;
  scriptureRef: string;
  speakerNote: string;
  keyPoints: Array<{ title: string; body: string; quote: string; refs: string[] }>;
  scripture: Array<{ id: string; label: string; text: string; note: string }>;
  sections: Array<{ heading: string; paragraphs: string[]; bullets: string[]; callout: { title: string; body: string } | null; table: { headers: string[]; rows: string[][] } | null }>;
  notes: string | null;
  terms: Array<{ term: string; english: string; def: string; example: string }>;
  quizzes: Array<{ q: string; options: string[]; answer: number; why: string }>;
  discussion: string[];
  lecture: string | null;
  /** 两分钟语音导读清单（00神学课导出，2026-12-16 起有；旧数据没有） */
  guide?: string | null;
  audio?: { url: string; durationSec: number; title: string } | null;
  sourceNote: string;
  source?: SourceInfo;
  noZh?: boolean;
}
interface Track {
  url: string;
  dur: number;
}

const INDEX_CACHE_KEY = 'tingdao-theology-index-v1';
const TAB_KEY = 'tingdao-theology-tab-v1';
const ROUTE_KEY = 'tingdao-theology-route-v1';
/** 神学首页路线标签用的短名；路线新增或改名时按全名第一段兜底 */
const ROUTE_SHORT: Record<string, string> = { start: '起步', ot: '旧约', nt: '新约', think: '信仰', serve: '服事', share: '传福音' };
/** 第三千禧年只给管理员（2026-12-13 JOSHUA）：路线 id、课 key 前缀、00神学课上要凭通行码才能取的路径 */
const ADMIN_ROUTE = 'thirdmill';
const PASS_KEY = 'tingdao-theology-tm-pass-v1';
const isAdminCourse = (c: { cat: string }): boolean => c.cat === ADMIN_ROUTE;
const isAdminKey = (key: string): boolean => key.startsWith('tm-');
/** 第三千禧年先不上（2026-12-15 JOSHUA「第三的先不上」）：管理员也不显示；要恢复改成 false（D-362） */
const TM_PAUSED = true;
const tmShown = (): boolean => !TM_PAUSED && isAdmin();
const isAdminPath = (p: string): boolean => /^(data\/v1\/tm|catalog\/tm|audio\/thirdmill)\//.test(p.replace(/^\.?\//, ''));

let index: TheologyIndex | null = readLocal<TheologyIndex | null>(INDEX_CACHE_KEY, null);
let indexState: 'idle' | 'loading' | 'ok' | 'error' = 'idle';
const lessons = new Map<string, LessonData | 'loading' | 'error'>();
const notes = new Map<string, string | 'loading' | 'error'>();
const tracks = new Map<string, Track | null | 'loading'>();
const guides = new Map<string, Track | null | 'loading'>();
const flipped = new Set<string>();
let tab = readLocal<string>(TAB_KEY, 'points');
let tmPass = readLocal<{ pass: string; exp: number; uid: string } | null>(PASS_KEY, null);
let tmPassState: 'idle' | 'loading' | 'ok' | 'none' = 'idle';
type AdminIndex = Pick<TheologyIndex, 'routes' | 'courses'>;
let tmIndex: AdminIndex | null = null;
let tmIndexState: 'idle' | 'loading' | 'ok' | 'error' = 'idle';
let viewCache: { pub: TheologyIndex | null; tm: AdminIndex | null; admin: boolean; view: TheologyIndex | null } | null = null;
let routeSel = readLocal<string>(ROUTE_KEY, '');
setControversyKey(() => (tmPass && tmPass.uid === (sync.user?.id || '') ? tmPass.pass : null));

async function getJson<T>(url: string): Promise<T> {
  let last: unknown;
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(url, { mode: 'cors' });
      if (r.ok) return (await r.json()) as T;
      last = new Error(`HTTP ${r.status}`);
      if (r.status < 500) break;
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** 00神学课上的地址：管理员专用路径带通行码 ?k= */
function sxUrl(path: string): string {
  const clean = path.replace(/^\.?\//, '');
  const url = new URL(clean, SX).href;
  return isAdminPath(clean) && tmPass ? `${url}${url.includes('?') ? '&' : '?'}k=${tmPass.pass}` : url;
}

function isAdmin(): boolean {
  return Boolean(sync.user) && isAdminSession();
}

/** 管理员才去要通行码（00神学课凭登录令牌问听到后端是不是管理员），再取第三千禧年目录 */
function ensureAdminTm(): void {
  const uid = sync.user?.id || '';
  if (!uid && tmPass) {
    tmPass = null;
    tmIndex = null;
    tmIndexState = 'idle';
    writeLocal(PASS_KEY, null);
  }
  // 管理员都要通行码（争议区数据 controversy.json 也凭它取，D-545）；第三千禧年目录另按 tmShown() 才取
  if (!isAdmin()) return;
  const fresh = tmPass && tmPass.uid === uid && tmPass.exp - Date.now() > 7 * 86_400_000;
  if (!fresh && tmPassState === 'idle') {
    const token = sync.session?.token;
    if (!token) return;
    tmPassState = 'loading';
    fetch(`${SX}api/tm-pass`, { method: 'POST', mode: 'cors', headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (j: { pass?: string; exp?: number } | null) => {
          if (j?.pass) {
            tmPass = { pass: j.pass, exp: Number(j.exp) || 0, uid };
            writeLocal(PASS_KEY, tmPass);
            tmPassState = 'ok';
            tmIndexState = 'idle';
          } else tmPassState = 'none';
          renderNow();
        },
        () => {
          tmPassState = 'none';
        },
      );
    return;
  }
  if (!tmShown() || !tmPass || tmIndexState !== 'idle') return;
  tmIndexState = 'loading';
  getJson<TheologyIndex>(sxUrl('data/v1/tm/index.json')).then(
    (d) => {
      tmIndex = { routes: d.routes || [], courses: d.courses || [] };
      tmIndexState = 'ok';
      renderNow();
    },
    () => {
      tmIndexState = 'error';
    },
  );
}

/** 页面用的目录：别人只看公开路线；管理员另加第三千禧年（00神学课没升级前它还在公开目录里，照样只给管理员） */
function view(): TheologyIndex | null {
  const admin = tmShown();
  if (viewCache && viewCache.pub === index && viewCache.tm === tmIndex && viewCache.admin === admin) return viewCache.view;
  let v: TheologyIndex | null = null;
  if (index) {
    const routes = index.routes.filter((r) => r.id !== ADMIN_ROUTE);
    const courses = index.courses.filter((c) => !isAdminCourse(c));
    if (admin) {
      const extra = tmIndex || { routes: index.routes.filter((r) => r.id === ADMIN_ROUTE), courses: index.courses.filter(isAdminCourse) };
      routes.push(...extra.routes);
      courses.push(...extra.courses);
    }
    v = { schemaVersion: index.schemaVersion, routes, courses };
  }
  viewCache = { pub: index, tm: tmIndex, admin, view: v };
  return v;
}

function ensureIndex(): void {
  ensureAdminTm();
  if (indexState === 'loading' || indexState === 'ok') return;
  indexState = 'loading';
  getJson<TheologyIndex>(`${SX}data/v1/index.json`).then(
    (d) => {
      indexState = 'ok';
      const changed = JSON.stringify(d.courses) !== JSON.stringify(index?.courses) || JSON.stringify(d.routes) !== JSON.stringify(index?.routes);
      index = d;
      writeLocal(INDEX_CACHE_KEY, { schemaVersion: d.schemaVersion, routes: d.routes, courses: d.courses });
      if (changed) renderNow();
    },
    () => {
      indexState = 'error';
      if (!index) renderNow();
    },
  );
}

function ensureLesson(key: string): LessonData | 'loading' | 'error' {
  const got = lessons.get(key);
  if (got && got !== 'error') return got;
  lessons.set(key, 'loading');
  const pub = `${SX}data/v1/lesson/${key}.json`;
  const load = isAdminKey(key) && tmPass ? getJson<LessonData>(sxUrl(`data/v1/tm/lesson/${key}.json`)).catch(() => getJson<LessonData>(pub)) : getJson<LessonData>(pub);
  load.then(
    (d) => {
      lessons.set(key, d);
      ensureTrack(d);
      ensureGuide(d);
      renderNow();
    },
    () => {
      lessons.set(key, 'error');
      renderNow();
    },
  );
  return 'loading';
}

/** 讲解音频：新课读 R2 上的讲解清单（有才显示「听讲解」），旧三门直接用导读音频 */
function ensureTrack(d: LessonData): Track | null | 'loading' {
  if (tracks.has(d.key)) return tracks.get(d.key)!;
  if (d.audio?.url) {
    const t = { url: new URL(d.audio.url, SX).href, dur: d.audio.durationSec };
    tracks.set(d.key, t);
    return t;
  }
  if (!d.lecture) {
    tracks.set(d.key, null);
    return null;
  }
  tracks.set(d.key, 'loading');
  getJson<{ tracks: Record<string, { url: string; durationSec: number }> }>(sxUrl(d.lecture)).then(
    (m) => {
      const t = Object.values(m.tracks || {})[0];
      tracks.set(d.key, t?.url ? { url: sxUrl(t.url), dur: Number(t.durationSec) || 0 } : null);
      renderNow();
    },
    () => {
      tracks.set(d.key, null);
      renderNow();
    },
  );
  return 'loading';
}

/** 两分钟语音导读：00神学课 audio/studio/<key>/manifest.json 里的 guide.mp3 */
function ensureGuide(d: LessonData): Track | null | 'loading' {
  if (guides.has(d.key)) return guides.get(d.key)!;
  if (!d.guide) {
    guides.set(d.key, null);
    return null;
  }
  guides.set(d.key, 'loading');
  getJson<{ tracks: Record<string, { url: string; durationSec: number }> }>(sxUrl(d.guide)).then(
    (m) => {
      const t = Object.values(m.tracks || {})[0];
      guides.set(d.key, t?.url ? { url: sxUrl(t.url), dur: Number(t.durationSec) || 0 } : null);
      renderNow();
    },
    () => {
      guides.set(d.key, null);
      renderNow();
    },
  );
  return 'loading';
}

function ensureNotes(path: string): string | 'loading' | 'error' {
  const got = notes.get(path);
  if (got && got !== 'error') return got;
  notes.set(path, 'loading');
  fetch(sxUrl(path), { mode: 'cors' })
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
    .then(
      (t) => {
        notes.set(path, t);
        renderNow();
      },
      () => {
        notes.set(path, 'error');
        renderNow();
      },
    );
  return 'loading';
}

const courseByNum = (num: number): IndexCourse | undefined => view()?.courses.find((c) => c.num === num);
const lessonHash = (key: string): string => `#/theology/lesson/${key}`;
const doneIn = (c: IndexCourse): number => c.lessons.filter((l) => isTheologyDone(l.key)).length;
const courseInitial = (c: IndexCourse): string => [...c.title][0] || '神';
const routeOf = (num: number): IndexRoute | undefined => view()?.routes.find((r) => r.courses.includes(num));
const courseOfLesson = (key: string): IndexCourse | undefined => view()?.courses.find((c) => c.lessons.some((l) => l.key === key));
const routeCourses = (r: IndexRoute): IndexCourse[] => r.courses.map(courseByNum).filter((c): c is IndexCourse => Boolean(c));
/** 整门课都没有讲解音频（只读讲稿）：需要导出数据带 lecture 字段，缺字段时不下结论 */
const scriptOnly = (c: IndexCourse): boolean => c.lessons.length > 0 && c.lessons.every((l) => l.lecture === false);
const routeLabel = (r: IndexRoute): string => esc(ROUTE_SHORT[r.id] || r.name.split(/[：:]/)[0]);
/** 标签里的路线名：管理员专用的标红 */
const routeTab = (r: IndexRoute): string => (r.id === ADMIN_ROUTE ? `<span class="admin-only">${routeLabel(r)}</span>` : routeLabel(r));
const ADMIN_NOTE = `<p class="album-desc admin-only" style="margin:10px 0 12px">仅管理员可见：第三千禧年只对你开放，其他人看不到也打不开。</p>`;

/** 讲解音频在全局播放器里的身份：id 固定 sx-<key>，收听进度、收听记录照常按它记 */
function lectureItem(d: LessonData, t: Track, guide = false): LessonItem {
  const c = courseByNum(d.courseNum);
  const id = guide ? `sx-${d.key}~guide` : `sx-${d.key}`;
  return {
    id,
    key: id,
    bookKey: `sx-c${d.courseNum}`,
    bookName: c?.title || '神学',
    bookCategory: '专题',
    bookInitial: c ? courseInitial(c) : '神',
    idx: d.n,
    seriesId: `sx-c${d.courseNum}`,
    seriesTeacher: c?.speaker || '',
    seriesCount: c?.lessons.length || 1,
    seriesFlat: false,
    title: `第 ${d.n} 课 ${d.title}${guide ? '（导读）' : ''}`,
    edition: guide ? '导读' : '讲解',
    teacher: c?.speaker || '',
    teacherName: c?.speaker || '',
    speakerName: c?.speaker || '',
    audioUrl: t.url,
    audioDur: t.dur,
  };
}

/** 出处：每门课、每节课都显示（机构、讲员、原课名、原始链接），原始链接新窗口打开 */
function sourceCard(s: SourceInfo | undefined): string {
  if (!s) return '';
  return (
    sectionTitle('出处') +
    card(
      row({ title: s.org, caption: '出处' }) +
        (s.speaker ? row({ title: s.speaker, caption: '讲员' }) : '') +
        (s.original ? row({ title: s.original, caption: '原课名' }) : '') +
        (s.url ? row({ href: s.url, external: true, title: '原始链接', caption: s.url, trail: ICON.chev }) : ''),
    )
  );
}

// ── 页面 ─────────────────────────────────────────────────────────────

function loadingOr(msg: string): string {
  return indexState === 'error' ? `<p class="empty">神学课程暂时打不开，请检查网络后再试</p>` : `<p class="empty">${msg}</p>`;
}

/** 继续学习：沿用听道首页「继续上次听道」的大卡样式，整张卡点进上次那一课 */
function continueHero(): string {
  const last = theologyState().last;
  if (!last || (isAdminKey(last.key) && !tmShown())) return '';
  const c = courseOfLesson(last.key);
  const r = c ? routeOf(c.num) : undefined;
  const total = c?.lessons.length || 0;
  const done = c ? doneIn(c) : 0;
  const frac = store.fraction(`sx-${last.key}`);
  const stat = [total ? `学完 ${done}/${total} 课` : null, frac > 0 ? `讲解听到 ${Math.floor(frac * 100)}%` : null].filter(Boolean).join(' · ');
  return (
    `<a class="hero hero-resume" href="${lessonHash(last.key)}" style="display:block;margin-bottom:14px">` +
    `<div class="hero-top"><span class="hero-pill">继续学习</span><span class="hero-book">${esc(r?.name || '')}</span></div>` +
    `<h2 class="hero-title">${esc(last.course || last.title)}</h2>` +
    (last.course ? `<p class="hero-sub">${esc(last.title)}</p>` : '') +
    `<div class="hero-foot"><div class="hero-prog"><div class="hero-bar"><i style="width:${total ? ((done / total) * 100).toFixed(1) : 0}%"></i></div><span class="hero-stat">${esc(stat)}</span></div><span class="hero-cta">${ICON.play} 继续</span></div>` +
    `</a>`
  );
}

function courseRow(c: IndexCourse, i: number): string {
  const done = doneIn(c);
  const all = done >= c.lessons.length;
  return row({
    href: `#/theology/course/${c.num}`,
    title: c.title,
    caption: [c.speaker, `${c.lessons.length} 课`, done && !all ? `学完 ${done}` : null].filter(Boolean).join(' · '),
    badge: isAdminCourse(c) ? '管理员' : c.noZh ? '暂无中文' : scriptOnly(c) ? '只有讲稿' : null,
    cls: isAdminCourse(c) ? 'admin-only' : '',
    lead: all ? `<div class="lead-icon done">${ICON.check}</div>` : `<div class="lead-num">${i + 1}</div>`,
    trail: (done && !all ? progressLine(done / c.lessons.length, 40) : '') + ICON.chev,
  });
}

/** 一条路线：一句说明（门数、学完几课）+ 课程直列。神学课在听到里没有视频，不显示视频时长（D-321） */
function routeBody(r: IndexRoute): string {
  const cs = routeCourses(r);
  const total = cs.reduce((a, c) => a + c.lessons.length, 0);
  const done = cs.reduce((a, c) => a + doneIn(c), 0);
  const meta = [r.id === ADMIN_ROUTE ? '仅管理员可见' : null, r.desc, `${cs.length} 门课`, done ? `学完 ${done}/${total} 课` : null].filter(Boolean).join(' · ');
  return `<p class="meta${r.id === ADMIN_ROUTE ? ' admin-only' : ''}" style="margin:0 2px 10px">${esc(meta)}</p>` + card(cs.map(courseRow).join(''));
}

/** 当前选中的路线：上次点的标签 → 上次学到的课所在路线 → 第一条 */
function selectedRoute(routes: IndexRoute[]): IndexRoute {
  const picked = routes.find((r) => r.id === routeSel);
  if (picked) return picked;
  const last = theologyState().last;
  const c = last ? courseOfLesson(last.key) : undefined;
  return (c && routes.find((r) => r.courses.includes(c.num))) || routes[0];
}

function pageHomeTheology(): string {
  navInline('神学课程');
  let html = continueHero();
  const v = view();
  if (!v) return html + loadingOr('正在加载学习路线…');
  if (!v.routes.length) return html + `<p class="empty">还没有学习路线</p>`;
  const r = selectedRoute(v.routes);
  html += sectionTitle('系统课程');
  html += seg(
    v.routes.map((x): [string, string] => [x.id, routeTab(x)]),
    r.id,
    'theo-route',
    '学习路线',
  );
  html += routeBody(r);
  html += controversyEntry();
  // 主题讲道（2026-12-28 三页分工自书卷/课外迁入）：79 主题库 + 主题精选路径（原「学习路径」改名，与系统课学习路线区分）
  html += sectionTitle('主题讲道');
  html += card(row({ href: '#/paths', title: '主题精选路径', caption: PATHS_COUNT_HINT, lead: `<div class="lead-icon">${ICON.doc}</div>`, trail: ICON.chev }));
  html += topicsBrowse();
  return html;
}

function pageRoute(id: string): string {
  const r = view()?.routes.find((x) => x.id === id);
  navInline(r?.name || '学习路线');
  if (!index) return loadingOr('正在加载学习路线…');
  if (!r) return `<p class="empty">没有找到这条路线</p>`;
  return `<div style="height:4px"></div>` + routeBody(r);
}

function pageCourse(num: number): string {
  const c = courseByNum(num);
  navInline(c?.title || '课程');
  if (!index) return loadingOr('正在打开课程…');
  if (!c) return `<p class="empty">没有找到这门课</p>`;
  ensureControversy();
  const adminOnly = isAdminCourse(c);
  const route = routeOf(num);
  let html = `<div class="book-head">${cover(courseInitial(c), 88, '专题')}<div><h1>${esc(c.title)}</h1><p class="meta">${esc(c.en)}</p><p class="meta small">${esc(
    [c.speaker, `${c.lessons.length} 课`, route?.name].filter(Boolean).join(' · '),
  )}</p></div></div>`;
  if (adminOnly) html += ADMIN_NOTE;
  if (c.noZh) html += `<p class="album-desc" style="margin:10px 0 12px">暂无中文：第三千禧年中文站还没有这门课，这里只有官方英文讲稿，没有配音。</p>`;
  html += sectionTitle('课程');
  html += card(
    c.lessons
      .map((l) => {
        const done = isTheologyDone(l.key);
        const frac = store.fraction(`sx-${l.key}`);
        const playing = player.current?.id === `sx-${l.key}`;
        return row({
          href: lessonHash(l.key),
          title: l.title,
          badge: c.noZh ? '暂无中文' : controversyFor(c.num, l.n).length ? '争议' : null,
          cls: !c.noZh && controversyFor(c.num, l.n).length ? 'contested' : '',
          caption: [frac > 0 && !done ? `讲解听到 ${Math.floor(frac * 100)}%` : null].filter(Boolean).join(' · ') || null,
          lead: done
            ? `<div class="lead-icon done">${ICON.check}</div>`
            : playing
              ? `<div class="lead-icon fill">${player.isPlaying ? ICON.wave : ICON.play}</div>`
              : `<div class="lead-num">${l.n}</div>`,
          em: playing,
          trail: ICON.chev,
        });
      })
      .join(''),
  );
  html += sourceCard(c.source);
  return html;
}

const TABS: Array<[string, string]> = [
  ['points', '要点'],
  ['notes', '讲稿'],
  ['cards', '闪卡'],
  ['quiz', '自测'],
  ['talk', '讨论'],
];

function sectionsMd(d: LessonData): string {
  return d.sections
    .map((s) => {
      let md = `## ${s.heading}\n\n${s.paragraphs.join('\n\n')}\n\n`;
      if (s.bullets.length) md += s.bullets.map((b) => `- ${b}`).join('\n') + '\n\n';
      if (s.callout) md += `**${s.callout.title}**\n\n${s.callout.body}\n\n`;
      if (s.table) md += s.table.rows.map((r) => `- ${r.join(' · ')}`).join('\n') + '\n\n';
      return md;
    })
    .join('');
}

function tabBody(d: LessonData): string {
  const empty = (t: string) => `<p class="empty">${t}</p>`;
  switch (tab) {
    case 'notes': {
      if (!d.notes) return d.sections.length ? `<article class="note-body">${renderMarkdown(sectionsMd(d))}</article>` : empty('这一课没有讲稿');
      const t = ensureNotes(d.notes);
      if (t === 'loading') return empty('正在打开讲稿…');
      if (t === 'error') return empty('讲稿暂时打不开，请稍后再试');
      return `<article class="note-body">${renderMarkdown(t)}</article>`;
    }
    case 'cards':
      if (!d.terms.length) return empty('这一课没有闪卡');
      return (
        `<p class="meta" style="margin:0 0 8px">点一下卡片看解释</p>` +
        card(
          d.terms
            .map((t, i) => {
              const id = `${d.key}:${i}`;
              const open = flipped.has(id);
              return row({
                action: 'theo-flip',
                data: `data-id="${esc(id)}"`,
                title: t.term,
                caption: open ? [t.def, t.example].filter(Boolean).join(' ') : t.english || '点一下看解释',
                lead: `<div class="lead-num">${i + 1}</div>`,
                em: open,
                cls: 'wrap',
              });
            })
            .join(''),
        )
      );
    case 'quiz': {
      if (!d.quizzes.length) return empty('这一课没有自测题');
      const ans = theologyState().quiz;
      return d.quizzes
        .map((q, qi) => {
          const qid = `${d.key}:${qi}`;
          const picked = ans[qid];
          const answered = typeof picked === 'number';
          const opts = q.options
            .map((o, oi) => {
              const right = oi === q.answer;
              const lead = answered && right ? `<div class="lead-icon done">${ICON.check}</div>` : `<div class="lead-num">${String.fromCharCode(65 + oi)}</div>`;
              const caption = answered && oi === picked ? (right ? '答对了' : '选错了') : null;
              return row({ action: answered ? null : 'theo-quiz', data: `data-id="${esc(qid)}" data-v="${oi}"`, title: o, caption, lead, em: answered && right, cls: 'wrap' });
            })
            .join('');
          const why = answered && q.why ? `<p class="meta small" style="margin:8px 2px 0">${esc(q.why)}</p>` : '';
          return `<h2 class="section-title">${qi + 1}. ${esc(q.q)}</h2>${card(opts)}${why}`;
        })
        .join('');
    }
    case 'talk':
      return d.discussion.length ? `<article class="note-body">${renderMarkdown(d.discussion.map((q, i) => `${i + 1}. ${q}`).join('\n'))}</article>` : empty('这一课没有讨论题');
    default: {
      if (!d.keyPoints.length) {
        if (d.sections.length) return `<article class="note-body">${renderMarkdown(sectionsMd(d))}</article>`;
        tab = 'notes';
        return tabBody(d);
      }
      const verses = new Map(d.scripture.map((s) => [s.id, s]));
      const md = d.keyPoints
        .map((k, i) => {
          let s = `### ${i + 1}. ${k.title}\n\n${k.body}\n\n`;
          if (k.quote) s += `**讲员原话**：${k.quote}\n\n`;
          for (const r of k.refs) {
            const v = verses.get(r);
            if (v) s += `**${v.label}**　${v.text}\n\n`;
          }
          return s;
        })
        .join('');
      return `<article class="note-body">${renderMarkdown(md)}</article>`;
    }
  }
}

function lectureButton(d: LessonData): string {
  const t = ensureTrack(d);
  if (t === null) {
    const g = guideButton(d);
    return g ? `<div class="guide-actions">${g}</div>` : '';
  }
  if (t === 'loading') return `<div class="guide-actions"><button class="btn" type="button" disabled>${ICON.spinner} 正在准备讲解…</button></div>`;
  const id = `sx-${d.key}`;
  const cur = player.current?.id === id;
  const frac = store.fraction(id);
  const label = cur && player.isPlaying ? '暂停讲解' : frac > 0 && !store.isFinished(id) ? `接着听讲解（${Math.floor(frac * 100)}%）` : `听讲解${t.dur ? ` · ${Math.round(t.dur / 60)} 分钟` : ''}`;
  return `<div class="guide-actions"><button class="btn" type="button" data-action="theo-play" data-id="${esc(d.key)}">${cur && player.isPlaying ? ICON.pause : ICON.play} ${esc(label)}</button>${guideButton(d)}</div>`;
}

/** 听导读：两分钟导读，和讲解并排；没有导读不显示 */
function guideButton(d: LessonData): string {
  const g = ensureGuide(d);
  if (!g || g === 'loading') return '';
  const id = `sx-${d.key}~guide`;
  const cur = player.current?.id === id;
  const label = cur && player.isPlaying ? '暂停导读' : `听导读${g.dur ? ` · ${Math.max(1, Math.round(g.dur / 60))} 分钟` : ''}`;
  return `<button class="btn ghost" type="button" data-action="theo-guide" data-id="${esc(d.key)}">${cur && player.isPlaying ? ICON.pause : ICON.play} ${esc(label)}</button>`;
}

function pageLessonTheology(key: string): string {
  if (isAdminKey(key) && !tmShown()) {
    navInline('神学');
    return `<p class="empty">没有找到这一课</p>`;
  }
  const d = ensureLesson(key);
  if (!index) ensureIndex();
  if (d === 'loading' || d === 'error') {
    navInline('神学');
    return `<p class="empty">${d === 'loading' ? '正在打开这一课…' : '这一课暂时打不开，请稍后再试'}</p>`;
  }
  const c = courseByNum(d.courseNum);
  navInline(c ? c.title : '神学');
  const done = isTheologyDone(key);
  if (theologyState().last?.key !== key) {
    setTheologyLast({ key, title: `第 ${d.n} 课 ${d.title}`, course: c?.title || '', at: Date.now() });
    sync.scheduleSync(store);
  }
  let html = `<div class="book-head"><div><h1>${esc(d.title)}</h1><p class="meta small">${esc([`第 ${d.n} 课`, c?.speaker].filter(Boolean).join(' · '))}</p></div></div>`;
  if (d.oneLiner) html += `<p class="album-desc" style="margin:10px 0 12px">${esc(d.oneLiner)}</p>`;
  if (isAdminKey(key)) html += ADMIN_NOTE;
  ensureControversy();
  html += controversyNote(d.courseNum, d.n);
  if (d.noZh) html += `<p class="album-desc" style="margin:10px 0 12px">暂无中文：这一课只有官方英文讲稿，没有配音。</p>`;
  html += lectureButton(d);
  html += seg(TABS, tab, 'theo-tab', '学习内容', ' style="margin-bottom:14px"');
  html += tabBody(d);
  if (d.scriptureRef) html += `<p class="meta small" style="margin:16px 2px 0">经文：${esc(d.scriptureRef)}</p>`;
  if (d.source) html += sourceCard(d.source);
  else if (d.sourceNote) html += `<p class="meta small" style="margin:6px 2px 0">${esc(d.sourceNote)}</p>`;
  const next = c?.lessons.find((l) => l.n === d.n + 1);
  html +=
    `<div class="card" style="margin-top:16px">` +
    row({ action: 'theo-done', data: `data-id="${esc(key)}"`, title: done ? '已学完这一课' : '标记学完', lead: `<div class="lead-icon${done ? ' done' : ''}">${ICON.check}</div>` }) +
    (next ? row({ href: lessonHash(next.key), title: `下一课：${next.title}`, trail: ICON.chev }) : '') +
    (c ? row({ href: `#/theology/course/${c.num}`, title: '本门课全部课程', caption: `${c.lessons.length} 课`, trail: ICON.chev }) : '') +
    `</div>`;
  return html;
}

/** 神学页总入口：#/theology、#/theology/route/<id>、#/theology/course/<num>、#/theology/lesson/<key> */
export function pageTheology(arg: string): string {
  ensureIndex();
  nav.tab = 'extra';
  const [kind, id = ''] = arg.split('/');
  const sub = decodeURIComponent(id);
  if (kind === 'route') return pageRoute(sub);
  if (kind === 'course') return pageCourse(Number(sub));
  if (kind === 'lesson') return pageLessonTheology(sub);
  if (kind === 'controversy') {
    navInline('争议区');
    if (!isAdmin()) return `<p class="empty">没有找到这个页面</p>`;
    return pageControversy((num, n) => {
      const l = courseByNum(num)?.lessons.find((x) => x.n === n);
      return l ? lessonHash(l.key) : null;
    });
  }
  return pageHomeTheology();
}

let bound = false;
export function bindTheologyActions(): void {
  if (bound || typeof document === 'undefined') return;
  bound = true;
  document.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement | null)?.closest?.('[data-action^="theo-"]') as HTMLElement | null;
    if (!el || (el as HTMLButtonElement).disabled) return;
    const id = el.dataset.id || '';
    switch (el.dataset.action) {
      case 'theo-route':
        routeSel = el.dataset.v || '';
        writeLocal(ROUTE_KEY, routeSel);
        renderNow();
        return;
      case 'theo-tab':
        tab = el.dataset.v || 'points';
        writeLocal(TAB_KEY, tab);
        renderNow();
        return;
      case 'theo-flip':
        if (flipped.has(id)) flipped.delete(id);
        else flipped.add(id);
        renderNow();
        return;
      case 'theo-quiz': {
        setTheologyQuiz(id, Number(el.dataset.v));
        sync.scheduleSync(store);
        renderNow();
        return;
      }
      case 'theo-done': {
        toggleTheologyDone(id);
        sync.scheduleSync(store);
        renderNow();
        return;
      }
      case 'theo-play':
      case 'theo-guide': {
        const d = lessons.get(id);
        const isGuide = el.dataset.action === 'theo-guide';
        const t = (isGuide ? guides : tracks).get(id);
        if (!d || typeof d === 'string' || !t || t === 'loading') return;
        const item = lectureItem(d, t, isGuide);
        catalog.registerExternalLesson(item);
        if (player.isCurrent(item)) {
          if (player.isPlaying) player.pause();
          else player.resume();
        } else player.play(item);
        renderNow();
        return;
      }
    }
  });
}

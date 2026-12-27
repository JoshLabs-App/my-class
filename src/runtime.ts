// 听到（Tingdao）v2 前端核心运行时单例与单向渲染钩子插座（零视图耦合、零反向 import）

import { AudioEngine } from './audio-fsm.ts';
import { CatalogStore } from './catalog.ts';
import { syncNativeTheme } from './native-bridge.ts';
import { StudyStore, readLocal } from './store.ts';
import { SyncClient } from './sync.ts';
import { THEME_META_COLORS } from './theme-palette.ts';
import { BOOKTAB_KEY, BROWSE_KEY, CATEGORY_KEY, ENGLISH_KEY, FONT_KEY, PALETTE_KEY, ROOTS, SPEAKER_KEY, SPEAKER_LANG_KEY } from './ui-kit.ts';

export const APP_SEMVER = '2.0.8';
export const BUILD_HASH = '__SHARE_V__';

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T | null =>
  typeof document !== 'undefined' ? document.querySelector<T>(sel) : null;
export const $view = $('#view')!;
export const $navbar = $('#navbar')!;
export const $mini = $('#mini')!;
export const $player = $('#player')!;
export const $sheet = $('#sheet')!;
export const $transcript = $('#transcript')!;
export const $toast = $('#toast')!;
export const $audio = $('#audio') as HTMLAudioElement;

export const catalog = new CatalogStore();
export const store = new StudyStore();
export const sync = new SyncClient();
export const player = typeof document !== 'undefined' ? new AudioEngine($audio, catalog, store) : (null as unknown as AudioEngine);

export const ui = {
  english: readLocal(ENGLISH_KEY, true),
  speaker: readLocal(SPEAKER_KEY, ''),
  speakerLang: readLocal(SPEAKER_LANG_KEY, 'zh') === 'en' ? 'en' : 'zh',
  /** 书卷页第一层：bible 按圣经 / topic 按主题 / more 更多（讲员、专辑、主日、英文）；空 = 按已存的分类和讲员推 */
  browse: readLocal(BROWSE_KEY, ''),
  category: readLocal(CATEGORY_KEY, '新约').replace('专题', '专辑'),
  bookTab: readLocal(BOOKTAB_KEY, 'chapter'),
  albumTab: 'all',
  chapter: new Map<string, string>(),
  /** 书卷 key → 「按讲员」里只看哪一位 */
  bookSpeaker: new Map<string, string>(),
  expanded: new Set<string>(),
  query: '',
  searchLimit: 60,
  searchSpeaker: '',
  searchEdition: '',
  videoKey: '',
  videoPinned: false,
};

export const nav = { stack: ['#/'], tab: 'home', scroll: new Map<string, number>(), pushed: 0 };
export const pushUi = { state: 'unsupported' as 'on' | 'off' | 'denied' | 'need-install' | 'unsupported', busy: false, error: '' };
export const updateUi = { busy: false, lastAt: Number(readLocal('tingdao_last_update_check', '0')) || 0 };

export function getScrollY(): number {
  return typeof window !== 'undefined' ? window.scrollY : 0;
}

export function scrollToY(y: number): void {
  if (typeof window !== 'undefined') window.scrollTo(0, y);
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string): void {
  if (!$toast) return;
  $toast.textContent = msg;
  $toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    $toast.hidden = true;
  }, 2200);
}

export function parseRoute(): { name: string; arg: string } {
  const raw = typeof location !== 'undefined' ? location.hash : '#/';
  const parts = raw.replace(/^#\/?/, '').split('/');
  return { name: parts[0] || '', arg: parts.slice(1).join('/') };
}

export function goBack(): void {
  if (nav.pushed > 0) history.back();
  else location.hash = nav.stack.length > 1 ? nav.stack[0] : nav.tab === 'home' ? '#/' : `#/${nav.tab}`;
}

export type PaletteId = 'parchment' | 'rose';

export function currentPalette(): PaletteId {
  const p = readLocal<string>(PALETTE_KEY, '');
  return p === 'rose' ? 'rose' : 'parchment';
}

export function applyPalette(p: PaletteId = currentPalette()): void {
  const el = document.documentElement;
  if (p === 'parchment') el.removeAttribute('data-palette');
  else el.setAttribute('data-palette', p);
}

/// Android WebView 不会把系统深色透传给 prefers-color-scheme（跟随 App 主题而非系统），
/// 原生壳通过桥接脚本注入 systemDark 真值并在切换时派发 tingdao:system-theme 事件；
/// 纯 Web / iOS / macOS 无该字段，回退 matchMedia。
export function systemPrefersDark(): boolean {
  const native = (globalThis as unknown as { __TINGDAO_NATIVE__?: { systemDark?: boolean } }).__TINGDAO_NATIVE__;
  if (native && typeof native.systemDark === 'boolean') return native.systemDark;
  return matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyTheme(mode: string): void {
  applyPalette();
  const norm: 'system' | 'light' | 'dark' = mode === 'dark' ? 'dark' : mode === 'light' ? 'light' : 'system';
  const dark = norm === 'dark' || (norm === 'system' && systemPrefersDark());
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  syncNativeTheme(dark, norm);
  const wm = document.querySelector<HTMLImageElement>('img.wordmark');
  if (wm) {
    const nextSrc = `/app/wordmark-${dark ? 'cream' : 'ink'}.webp?v=${BUILD_HASH}`;
    if (wm.getAttribute('src') !== nextSrc) wm.setAttribute('src', nextSrc);
  }
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) {
    const cream = getComputedStyle(document.documentElement).getPropertyValue('--cream').trim();
    meta.content = cream || (dark ? THEME_META_COLORS.dark : THEME_META_COLORS.light);
  }
}

export function currentFontTier(): 'sm' | 'md' | 'lg' | 'xl' {
  const r = readLocal<string>(FONT_KEY, '');
  return r === 'sm' || r === 'md' || r === 'lg' || r === 'xl' ? r : store.s.bigType ? 'lg' : 'md';
}

export function applyFontTier(t = currentFontTier()): void {
  const el = document.documentElement;
  el.dataset.font = t;
  el.classList.toggle('big', t === 'lg' || t === 'xl');
}

let scheduleFn: () => void = () => {};
let renderFn: () => void = () => {};
let topicRefreshFn: () => void = () => {};
let flushDirtyFn: () => void = () => {};

export function registerScheduler(fns: { schedule: () => void; render: () => void; onTopicRanks: () => void; flushDirty?: () => void }): void {
  scheduleFn = fns.schedule;
  renderFn = fns.render;
  topicRefreshFn = fns.onTopicRanks;
  if (fns.flushDirty) flushDirtyFn = fns.flushDirty;
}

export const scheduleRender = (): void => scheduleFn();
export const renderNow = (): void => renderFn();
export const notifyTopicRanksLoaded = (): void => topicRefreshFn();
export const flushDirtyView = (): void => flushDirtyFn();

export const renderTransition = (fn: () => void = renderFn): void => {
  const vt = typeof document !== 'undefined' && (document as unknown as { startViewTransition?: (cb: () => void) => void }).startViewTransition;
  if (vt && !matchMedia('(prefers-reduced-motion: reduce)').matches) vt.call(document, fn);
  else fn();
};

export async function refreshPushState(rerender = true): Promise<void> {
  const prev = pushUi.state;
  pushUi.state = await sync.pushStatus();
  if (rerender && prev !== pushUi.state && nav.tab === 'study') renderNow();
}

export let renderSearchResultsFn: (q: string) => string = () => '';
export function registerSearchResultsRenderer(fn: (q: string) => string): void {
  renderSearchResultsFn = fn;
}

export const loadAiMod = () => import(/* @vite-ignore */ '/app/ai-connect.js?v=__SHARE_V__');
export const loadOfflineMod = () => import(/* @vite-ignore */ '/app/offline.js?v=__SHARE_V__');
export type OfflineMod = Awaited<ReturnType<typeof loadOfflineMod>>;
export const offlineUi = { mod: null as OfflineMod | null, active: new Map<string, number>() };
export async function ensureOfflineMod(): Promise<OfflineMod> {
  return (offlineUi.mod ||= await loadOfflineMod());
}

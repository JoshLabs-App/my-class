// 文字版跟读、双语成对高亮、按句收藏与众包改错字组件（轻量外壳；重型 UI 在打开文稿时按需懒加载）

import type { AudioEngine } from './audio-fsm.ts';
import { ENDPOINTS } from './endpoints.ts';
import type { StudyStore } from './store.ts';
import type { SyncClient } from './sync.ts';
import type { LessonItem } from './types.ts';

export function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function clock(s: number): string {
  if (!Number.isFinite(s)) return '--:--';
  const t = Math.floor(Math.max(0, s));
  const mm = String(Math.floor(t / 60) % 60).padStart(t >= 3600 ? 2 : 1, '0');
  const ss = String(t % 60).padStart(2, '0');
  return t >= 3600 ? `${Math.floor(t / 3600)}:${mm}:${ss}` : `${Math.floor(t / 60)}:${ss}`;
}

// 与安卓 model/Sentences.kt / iOS Sentences.swift 完全一致的分句算法
export function splitSentences(t: string): Array<[number, number]> {
  const END = '。！？!?…';
  const CLOSE = '”’」』）)"\'';
  const ws = (c: string) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '　';
  const out: Array<[number, number]> = [];
  const long = (a: number, b: number) => {
    if (b - a <= 40) {
      out.push([a, b]);
      return;
    }
    const cuts: number[] = [];
    let from = a;
    for (let k = a; k < b - 1; k++) {
      if ((t[k] === '，' || t[k] === '；') && k + 1 - from >= 18) {
        cuts.push(k + 1);
        from = k + 1;
      }
    }
    if (cuts.length && b - cuts[cuts.length - 1] < 8) cuts.pop();
    let s = a;
    for (const c of cuts) {
      out.push([s, c]);
      s = c;
    }
    out.push([s, b]);
  };
  const n = t.length;
  let start = 0;
  let i = 0;
  while (i < n) {
    const c = t[i];
    const stop = END.includes(c) || (c === '.' && (i + 1 === n || ws(t[i + 1]) || CLOSE.includes(t[i + 1])));
    if (!stop) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < n && END.includes(t[j])) j++;
    while (j < n && CLOSE.includes(t[j])) j++;
    while (j < n && ws(t[j])) j++;
    long(start, j);
    start = i = j;
  }
  if (start < n) long(start, n);
  return out;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function renderSourceNote(lesson: LessonItem): string {
  const n = lesson.source;
  if (!n) return '';
  const o = n.orig;
  const orig = o?.u
    ? `原讲道：<a href="${esc(o.u)}" target="_blank" rel="noopener">${esc(o.t || '原文')}</a>${esc([o.s, o.d].filter(Boolean).map((x) => ` · ${x}`).join(''))}<br>`
    : '';
  return `<div class="source-note"><p>${esc(n.text)}</p><p class="small">${orig}${esc(n.copyright)} <a href="${esc(n.site)}" target="_blank" rel="noopener">${esc(n.org)}</a></p></div>`;
}

export interface SegItem {
  s: number;
  h?: number;
  t: string;
  by?: string;
  v?: number;
}

const TSCRIPT_CACHE = 'tingdao-data-v1';

type TranscriptUiMod = typeof import('./transcript-ui.ts');
let uiMod: TranscriptUiMod | null = null;
let uiModPromise: Promise<TranscriptUiMod> | null = null;
function loadTranscriptUi(): Promise<TranscriptUiMod> {
  return (uiModPromise ||= import(/* @vite-ignore */ '/app/transcript-ui.js?v=__SHARE_V__').then((m) => {
    uiMod = m as TranscriptUiMod;
    return uiMod;
  }));
}

export class TranscriptController {
  readonly el: HTMLElement;
  readonly player: AudioEngine;
  readonly store: StudyStore;
  readonly sync: SyncClient;
  readonly toast: (msg: string) => void;
  readonly onRequireLogin: () => void;
  readonly onOpenReport: (ctx: { lesson: LessonItem; at: number; segS: number | null; quote: string; tkey: string | null; seg?: number }) => void;
  readonly onClose?: () => void;
  readonly icons: Record<string, string>;

  private pending = new Map<string, Promise<SegItem[] | null>>();
  private probed = new Set<string>();
  ready = new Map<string, SegItem[] | null>();
  loadOffline: ((key: string) => Promise<SegItem[] | null>) | null = null;
  private lpBound = false;

  open = false;
  lesson: LessonItem | null = null;
  segs: SegItem[] | null = null;
  rawSegs: SegItem[] | null = null;
  edits = new Map<number, { id: number; s: number; body: string; version: number; editor_name: string }>();
  mate: number[] = [];
  follow = true;
  fixMode = false;
  fixing = -1;
  activeIdx = -1;
  atTop = false;
  pressed = false;
  copyLater: string | null = null;
  seekTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(opts: {
    el: HTMLElement;
    player: AudioEngine;
    store: StudyStore;
    sync: SyncClient;
    toast: (msg: string) => void;
    onRequireLogin: () => void;
    onOpenReport: (ctx: { lesson: LessonItem; at: number; segS: number | null; quote: string; tkey: string | null; seg?: number }) => void;
    onClose?: () => void;
    icons: Record<string, string>;
  }) {
    this.el = opts.el;
    this.player = opts.player;
    this.store = opts.store;
    this.sync = opts.sync;
    this.toast = opts.toast;
    this.onRequireLogin = opts.onRequireLogin;
    this.onOpenReport = opts.onOpenReport;
    this.onClose = opts.onClose;
    this.icons = opts.icons;
  }

  keyFor(lesson: LessonItem | null): string | null {
    if (!lesson) return null;
    const alt = this.player.activeAlt(lesson);
    // 显式文稿 key 优先：外链音轨（非 audio/ 域）也能挂 reading/<key>.json。
    // 顺序：当前音轨的 readingKey > 课程默认 readingKey > 从音轨文件名推导。
    const explicit = alt?.readingKey || lesson.readingKey;
    if (explicit) return explicit;
    const u = String(alt?.audioUrl || lesson.audioUrl || '');
    if (!/^audio\//.test(u) && !/^https:\/\/myclass-audio/.test(u)) return null;
    try {
      return decodeURIComponent(u.split('?')[0].split('/').pop() || '').replace(/\.[^.]+$/, '');
    } catch {
      return null;
    }
  }

  has(lesson: LessonItem | null): boolean {
    const k = this.keyFor(lesson);
    return Boolean(k && this.ready.get(k));
  }

  probe(lesson: LessonItem, onResolved: () => void): void {
    const key = this.keyFor(lesson);
    if (!key || this.ready.has(key) || this.pending.has(key) || this.probed.has(key)) return;
    this.probed.add(key);
    void this.load(lesson).then((segs) => {
      if (segs?.length) onResolved();
    });
  }

  load(lesson: LessonItem): Promise<SegItem[] | null> {
    const key = this.keyFor(lesson);
    if (!key) return Promise.resolve(null);
    if (this.ready.has(key)) return Promise.resolve(this.ready.get(key)!);
    if (this.pending.has(key)) return this.pending.get(key)!;

    const url = `${ENDPOINTS.audio}reading/${encodeURIComponent(key)}.json${lesson.tsv ? `?v=${encodeURIComponent(lesson.tsv)}` : ''}`;
    const parseDoc = (d: { paras?: SegItem[] } | null): SegItem[] | null => {
      const list = Array.isArray(d?.paras) ? d.paras.filter((x: SegItem) => x && typeof x.t === 'string') : [];
      return list.length ? list : null;
    };
    const p = (async () => {
      let segs: SegItem[] | null = await (this.loadOffline?.(key).catch(() => null) ?? Promise.resolve(null));
      if (!segs?.length && typeof caches !== 'undefined') {
        try {
          const cache = await caches.open(TSCRIPT_CACHE);
          const hit = await cache.match(url);
          if (hit?.ok) segs = parseDoc(await hit.json().catch(() => null));
        } catch {}
      }
      if (!segs?.length) {
        segs = null;
        try {
          const res = await fetch(url, { cache: 'force-cache' });
          if (res.ok) {
            if (typeof caches !== 'undefined') {
              void caches.open(TSCRIPT_CACHE).then((c) => c.put(url, res.clone())).catch(() => {});
            }
            segs = parseDoc(await res.json().catch(() => null));
          }
        } catch {}
      }
      if (segs?.length) this.ready.set(key, segs);
      else this.ready.delete(key);
      this.pending.delete(key);
      return segs;
    })();
    this.pending.set(key, p);
    return p;
  }

  prefetch(lesson: LessonItem | null | undefined): void {
    if (!lesson || typeof navigator === 'undefined') return;
    const conn = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    void loadTranscriptUi();
    void this.load(lesson);
  }

  async show(lesson: LessonItem): Promise<void> {
    const k = this.keyFor(lesson);
    if (k) this.probed.delete(k);
    this.lesson = lesson;
    this.open = true;
    this.follow = true;
    this.segs = null;
    this.rawSegs = null;
    this.activeIdx = -1;
    this.fixMode = false;
    this.fixing = -1;
    this.atTop = false;
    this.el.hidden = false;
    document.body.style.overflow = 'hidden';
    history.pushState({ overlay: 'transcript' }, '');
    this.el.innerHTML = `<div class="tscript-inner"><div class="player-top"><button class="icon-btn" type="button" data-action="close-transcript" aria-label="收起">${this.icons.down}</button><div class="nav-title">文字版</div><span class="icon-btn"></span></div><p class="tscript-note">正在取文字版…</p></div><div class="tscript-bar" id="tscript-bar"></div>`;
    this.edits = new Map();
    const editsP = this.sync.fetchTranscriptEdits(lesson.id).catch(() => new Map());
    const [m, segs] = await Promise.all([loadTranscriptUi(), this.load(lesson)]);
    if (!this.lpBound) {
      this.lpBound = true;
      m.bindTranscriptLongPress(this);
    }
    if (!this.open || this.lesson?.id !== lesson.id) return;
    m.renderTranscript(this, segs);
    void editsP.then((edits) => {
      if (this.open && this.lesson?.id === lesson.id && edits.size) {
        this.edits = edits;
        m.renderTranscript(this, segs);
      }
    });
  }

  async reloadForVariant(): Promise<void> {
    if (!this.open || !this.lesson) return;
    const l = this.lesson;
    this.segs = null;
    this.activeIdx = -1;
    this.atTop = false;
    this.render('loading');
    const segs = await this.load(l);
    if (this.open && this.lesson?.id === l.id) this.render(segs);
  }

  close(fromPop = false, playerStillOpen = false): void {
    if (!this.open) return;
    this.open = false;
    this.el.hidden = true;
    if (!playerStillOpen) document.body.style.overflow = '';
    if (!fromPop && history.state?.overlay === 'transcript') history.back();
    this.onClose?.();
  }

  mergeEdits(segs: SegItem[]): SegItem[] {
    if (!this.edits.size) return segs;
    return segs.map((x) => {
      const e = this.edits.get(Math.round(x.s * 10));
      return e ? { s: x.s, h: x.h, t: e.body, by: e.editor_name, v: e.version } : x;
    });
  }

  render(segs: SegItem[] | 'loading' | null): void {
    uiMod?.renderTranscript(this, segs);
  }

  renderBar(): void {
    if (!this.open || !uiMod) return;
    const bar = document.getElementById('tscript-bar');
    if (bar) bar.innerHTML = uiMod.barHtml(this);
  }

  syncBar(): void {
    if (!this.open || !this.player.isCurrent(this.lesson)) return;
    const d = this.player.duration;
    if (!(d > 0)) return;
    const fill = document.querySelector<HTMLElement>('#tscript-progress i');
    if (fill) fill.style.width = `${Math.min(this.player.time / d, 1) * 100}%`;
    const tm = this.el.querySelector<HTMLElement>('.tscript-time');
    if (tm) tm.textContent = `${clock(this.player.time)} / ${clock(d)}`;
  }

  syncActive(): void {
    uiMod?.syncActive(this);
  }

  toTop(): void {
    if (this.atTop) {
      this.atTop = false;
      document.getElementById('tscript-list')?.children[this.activeIdx]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } else {
      this.atTop = this.follow && this.activeIdx >= 0;
      this.el.scrollTo({ top: 0, behavior: this.el.scrollTop > 3000 ? 'auto' : 'smooth' });
    }
    this.renderBar();
  }

  seekTo(sec: number): void {
    if (!this.lesson) return;
    if (this.player.isCurrent(this.lesson)) {
      this.player.seek(sec);
      if (!this.player.isPlaying) this.player.resume();
    } else {
      this.player.play(this.lesson, sec);
    }
    if (this.atTop) {
      this.atTop = false;
      this.renderBar();
    }
    this.syncActive();
  }

  openFix(idx: number): void {
    if (!this.sync.user) {
      this.toast('登录后可以改错字');
      this.onRequireLogin();
      return;
    }
    this.fixing = idx;
    this.render(this.rawSegs);
    document.getElementById('tscript-fix-text')?.focus();
  }

  submitFix(): Promise<void> {
    return uiMod ? uiMod.submitFix(this) : Promise.resolve();
  }

  reportAt(idx: number, target: HTMLElement | null): void {
    uiMod?.reportAt(this, idx, target);
  }

  markAt(target: HTMLElement | null): void {
    uiMod?.markAt(this, target);
  }
}

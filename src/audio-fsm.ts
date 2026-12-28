// 确定性音频播放有限状态机（Audio FSM）
// 单一状态源、2 秒预写式本地落盘（断网/关页零丢进度）、本地片头 0ms 秒开 + 片头期正课并行预缓冲、单次定位跳播、多语种比例跳播、下一课预取与点击前连接预热。

import { avatarSlugFor, type CatalogStore } from './catalog.ts';
import { ENDPOINTS, absAudio, absMedia, lessonAudio, refreshEndpoints } from './endpoints.ts';
import { isNativeShell, syncNativeMediaState } from './native-bridge.ts';
import { readLocal, writeLocal, type StudyStore } from './store.ts';
import type { AudioAlt, LessonItem } from './types.ts';

const ALT_KEY = 'tingdao-audio-alt-v1';
const LINE_KEY = 'tingdao-audio-line-v1';
const RATE_KEY = 'tingdao-audio-rate-v1';
export const RATES = [1, 1.25, 1.5, 0.75];

export type AudioFsmState = 'idle' | 'intro' | 'loading' | 'playing' | 'paused' | 'error';

const intros = new Map<string, string>();
const introsLoading = new Set<string>();
const origins = new Set<string>();
const warmed = new Set<string>();

function warmIntroFor(lesson: LessonItem | null | undefined): void {
  if (!lesson?.source?.intro || typeof fetch === 'undefined' || !URL?.createObjectURL) return;
  const rel = String(lesson.source.intro).replace(/^\/+/, '');
  const m = /^audio\/intro\/(gty|hope)\.m4a$/.exec(rel);
  if (!m) return;
  const key = `audio/intro/${m[1]}.m4a`;
  if (intros.has(key) || introsLoading.has(key)) return;
  introsLoading.add(key);
  fetch(`/app/intro-${m[1]}.m4a`)
    .then((r) => (r.ok ? r.blob() : null))
    .then((b) => b?.size && intros.set(key, URL.createObjectURL(new Blob([b], { type: 'audio/mp4' }))))
    .catch(() => {})
    .finally(() => introsLoading.delete(key));
}

function preconnect(u: string): void {
  if (typeof document === 'undefined' || !/^https?:\/\//i.test(u)) return;
  try {
    const o = new URL(u).origin;
    if (o !== location.origin && !origins.has(o)) {
      origins.add(o);
      document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'preconnect', href: o, crossOrigin: 'anonymous' }));
    }
  } catch {}
}

const seekNow = (el: HTMLAudioElement, s: number) => {
  if (s > 0) {
    try {
      el.currentTime = s;
    } catch {}
  }
};

export function fullLessonTitle(lesson: LessonItem): string {
  return lesson.title.startsWith('第') ? `${lesson.bookName} ${lesson.title}` : lesson.title;
}

export function lessonArtwork(lesson: LessonItem): { src: string; wide: boolean } | null {
  if (lesson.cover) return { src: absMedia(lesson.cover), wide: true };
  const av = avatarSlugFor(lesson.teacher);
  return av ? { src: absMedia(av), wide: false } : null;
}

export class AudioEngine {
  audio: HTMLAudioElement;
  readonly catalog: CatalogStore;
  readonly store: StudyStore;

  state: AudioFsmState = 'idle';
  current: LessonItem | null = null;
  queue: LessonItem[] = [];
  time = 0;
  duration = 0;
  rate: number;
  alt: string;
  line: 'enhanced' | 'original';

  private afterIntro: string | null = null;
  private startAt = 0;
  private savedAt = 0;
  private nextWarmId = '';
  private sb: HTMLAudioElement | null = null;
  private boundEls = new WeakSet<HTMLAudioElement>();
  private stalled = false;
  private live = false;
  private loadGen = 0;
  private idleWarmTimer: ReturnType<typeof setTimeout> | null = null;
  private userPaused = false;
  private systemInterrupted = false;
  private mediaSyncAt = 0;
  private switchGuardUntil = 0;
  private resolvingOfflineGen = 0;
  private loadWatchdog: ReturnType<typeof setTimeout> | null = null;

  hasOffline: ((lesson: LessonItem, alt: string) => boolean) | null = null;
  peekOfflineUrl: ((lesson: LessonItem, alt: string) => string | null) | null = null;
  resolveOfflineUrl: ((lesson: LessonItem, alt: string) => Promise<string | null>) | null = null;

  onUiUpdate: (() => void) | null = null;
  onTimeTick: (() => void) | null = null;
  onPlayCount: ((lessonId: string) => void) | null = null;
  onNoteAutoOpen: ((lesson: LessonItem) => void) | null = null;
  onTrackVariantSwitched: ((lesson: LessonItem) => void) | null = null;

  constructor(audioEl: HTMLAudioElement, catalog: CatalogStore, store: StudyStore) {
    this.audio = audioEl;
    this.catalog = catalog;
    this.store = store;
    const r = readLocal(RATE_KEY, 1);
    this.rate = RATES.includes(r) ? r : 1;
    this.alt = readLocal(ALT_KEY, '');
    this.line = readLocal(LINE_KEY, 'enhanced') === 'original' ? 'original' : 'enhanced';
    this.bindAudioEvents(this.audio);
    this.bindMedia();
    if (typeof window !== 'undefined') window.addEventListener('pagehide', () => this.saveNow());
  }

  get isPlaying(): boolean {
    return this.state === 'playing' || this.state === 'intro' || this.state === 'loading';
  }

  get isBuffering(): boolean {
    return this.state === 'loading' || (this.state === 'playing' && this.stalled);
  }

  get isIntroPlaying(): boolean {
    return this.state === 'intro';
  }

  get loadFailed(): boolean {
    return this.state === 'error';
  }

  isCurrent(lesson: LessonItem | null | undefined): boolean {
    return Boolean(lesson && this.current?.id === lesson.id);
  }

  get nextLesson(): LessonItem | null {
    const i = this.current ? this.queue.findIndex((l) => l.id === this.current!.id) : -1;
    if (i >= 0 && i + 1 < this.queue.length) return this.queue[i + 1];
    return this.current ? this.catalog.nextLessonInSeries(this.current) : null;
  }

  setQueue(ls: LessonItem[]): void {
    this.queue = ls.filter((l) => Boolean(l?.audioUrl));
    this.onUiUpdate?.();
  }

  setRate(r: number): void {
    if (!RATES.includes(r)) return;
    this.rate = r;
    writeLocal(RATE_KEY, r);
    if (this.state !== 'intro') this.audio.playbackRate = r;
    this.syncNativeMedia(true);
    this.onUiUpdate?.();
  }

  activeAlt(lesson: LessonItem | null = this.current): AudioAlt | null {
    if (!lesson?.audioAlts?.length || !this.alt) return null;
    return lesson.audioAlts.find((a) => a.label === this.alt) || null;
  }

  resolveSrc(lesson: LessonItem): string {
    const alt = this.activeAlt(lesson);
    if (alt) return absAudio(alt.audioUrl);
    if (this.line === 'original' && lesson.originalAudioUrl) return lesson.originalAudioUrl;
    return lessonAudio(lesson);
  }

  private introOf(lesson: LessonItem): string | null {
    const intro = lesson.source?.intro;
    if (!intro || this.activeAlt(lesson)?.label === '英文原声') return null;
    return intros.get(intro.replace(/^\/+/, '')) || absAudio(intro);
  }

  private warmSb(url: string, preload: 'metadata' | 'auto', sec: number): void {
    if (typeof Audio === 'undefined') return;
    const el = (this.sb ||= Object.assign(new Audio(), { muted: true, playsInline: true }));
    this.bindAudioEvents(el);
    if (el.src !== url) {
      el.preload = preload;
      el.src = url;
      seekNow(el, sec);
    } else {
      el.preload = preload;
    }
  }

  private clearSb(): void {
    if (!this.sb) return;
    try {
      this.sb.pause();
      this.sb.removeAttribute('src');
      this.sb.load();
    } catch {}
  }

  private startOf(lesson: LessonItem): number {
    const p = this.store.progress(lesson.id);
    const head = Number(lesson.startSec) || 0;
    return !p || p.finished ? head : Math.max(head, (p.position || 0) - 3);
  }

  private shouldPreloadAudio(): boolean {
    if (typeof navigator === 'undefined') return false;
    const conn = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (conn?.saveData) return false;
    return conn?.effectiveType !== 'slow-2g' && conn?.effectiveType !== '2g';
  }

  private clearIdleWarm(): void {
    if (this.idleWarmTimer) {
      clearTimeout(this.idleWarmTimer);
      this.idleWarmTimer = null;
    }
  }

  warmIdle(): void {
    warmIntroFor(this.current);
    if (this.isPlaying) return;
    if (this.current && !this.audio.getAttribute('src')) {
      const src = this.resolveSrc(this.current);
      if (src) {
        preconnect(src);
        if (this.time <= (Number(this.current.startSec) || 0) + 1 && this.introOf(this.current)) {
          this.prewarm(this.current, true);
        } else {
          this.audio.preload = 'metadata';
          this.audio.src = src;
          this.startAt = this.time;
          seekNow(this.audio, this.time);
        }
      }
    }
    this.clearIdleWarm();
    if (typeof setTimeout !== 'function' || !this.shouldPreloadAudio()) return;
    this.idleWarmTimer = setTimeout(() => {
      this.idleWarmTimer = null;
      if (this.isPlaying || !this.shouldPreloadAudio()) return;
      if (this.current) {
        if (this.hasOffline?.(this.current, this.alt)) {
          void this.resolveOfflineUrl?.(this.current, this.alt);
          return;
        }
        if (this.audio.getAttribute('src')) {
          this.audio.preload = 'auto';
        } else {
          this.prewarm(this.current, true);
        }
        return;
      }
      const latest = this.catalog.ready ? this.catalog.latestLesson(new Date().toLocaleDateString('en-CA')) : null;
      if (latest?.audioUrl) this.prewarm(latest, true);
    }, 1200);
  }

  prewarm(lesson: LessonItem | null | undefined, loadMetadata = false): void {
    if (!lesson?.audioUrl) return;
    const resolved = this.catalog.lessonsById.get(lesson.id) || lesson;
    warmIntroFor(resolved);
    if (this.hasOffline?.(resolved, this.alt)) {
      void this.resolveOfflineUrl?.(resolved, this.alt);
      return;
    }
    const src = this.resolveSrc(resolved);
    if (!src) return;
    preconnect(src);
    if (typeof Audio !== 'undefined' && !this.isPlaying && this.audio.src !== src) {
      this.warmSb(src, loadMetadata ? 'auto' : 'metadata', this.startOf(resolved));
      return;
    }
    if (typeof fetch !== 'undefined' && src.startsWith(ENDPOINTS.audio) && !warmed.has(src)) {
      if (warmed.size >= 24) warmed.clear();
      warmed.add(src);
      fetch(src, { headers: { Range: 'bytes=0-262143' }, mode: 'cors' })
        .then((r) => r.body?.cancel?.())
        .catch(() => {});
    }
  }

  restoreFromCache(): void {
    const snap = this.store.loadLastSnapshot();
    const curId = readLocal('tingdao-current-v1', '');
    const item = (curId && this.catalog.lessonsById.get(curId)) || snap;
    if (!item) return;
    this.current = item;
    const p = this.store.progress(item.id);
    this.time = p && !p.finished ? Math.max(0, (p.position || 0) - 3) : 0;
    this.duration = p?.duration || item.audioDur || 0;
    this.state = 'paused';
  }

  rebindCurrentFromCatalog(): void {
    if (!this.current) return;
    const updated = this.catalog.lessonsById.get(this.current.id);
    if (updated) {
      this.current = updated;
      this.store.saveLastSnapshot(updated);
    }
  }

  private flipDecks(): void {
    const prev = this.audio;
    const next = this.sb!;
    if (prev.id === 'audio') {
      prev.removeAttribute?.('id');
      next.id = 'audio';
    }
    this.audio = next;
    this.sb = prev;
  }

  private syncPosition(el: HTMLAudioElement): void {
    if (el.duration > 0 && el.duration < 1e9) this.duration = el.duration;
    if (this.startAt > 0) {
      if (Math.abs((el.currentTime || 0) - this.startAt) > 0.8) seekNow(el, this.startAt);
      if (el.readyState > 0) this.startAt = 0;
    }
  }

  private swapToStandby(url: string): boolean {
    if (!this.sb || this.sb.src !== url || this.sb.error) return false;
    this.flipDecks();
    this.clearSb();
    this.afterIntro = null;
    this.audio.muted = false;
    this.audio.preload = 'auto';
    this.audio.playbackRate = this.rate;
    this.syncPosition(this.audio);
    return true;
  }

  private assignSrc(url: string): void {
    this.switchGuardUntil = Date.now() + 300;
    this.audio.src = url;
  }

  private setMain(url: string): void {
    this.clearSb();
    this.afterIntro = null;
    this.audio.muted = false;
    this.audio.preload = 'auto';
    if (this.audio.src !== url || this.audio.error) {
      this.assignSrc(url);
    }
    this.audio.playbackRate = this.rate;
    seekNow(this.audio, this.startAt);
  }

  private loadTrack(lesson: LessonItem, startSec: number, withIntro: boolean): void {
    this.saveNow();
    this.current = lesson;
    this.store.saveLastSnapshot(lesson);

    const p = this.store.progress(lesson.id);
    this.time = Math.max(0, startSec);
    this.duration = p?.duration || lesson.audioDur || 0;
    this.startAt = this.time;
    this.nextWarmId = '';
    this.stalled = false;

    const gen = ++this.loadGen;
    this.resolvingOfflineGen = 0;
    const syncOffline = this.peekOfflineUrl?.(lesson, this.alt) || null;
    const mainUrl = syncOffline || this.resolveSrc(lesson);
    const introUrl = withIntro ? this.introOf(lesson) : null;
    if (!syncOffline && this.hasOffline?.(lesson, this.alt) && this.resolveOfflineUrl) {
      if (introUrl) {
        this.afterIntro = mainUrl;
        this.state = 'intro';
        this.audio.preload = 'auto';
        this.assignSrc(introUrl);
        this.audio.playbackRate = 1;
      } else {
        this.switchGuardUntil = Date.now() + 300;
        this.audio.pause();
        this.resolvingOfflineGen = gen;
        this.state = 'loading';
      }
      this.updateMediaSession();
      void this.resolveOfflineUrl(lesson, this.alt).then((blobUrl) => {
        if (this.resolvingOfflineGen === gen) this.resolvingOfflineGen = 0;
        if (gen !== this.loadGen) return;
        const resolvedUrl = blobUrl || mainUrl;
        if (this.afterIntro) {
          this.afterIntro = resolvedUrl;
          return;
        }
        this.setMain(resolvedUrl);
        if (this.live && !this.userPaused && this.state !== 'paused') {
          this.audio.play().catch((err) => {
            if (err?.name !== 'AbortError') {
              this.stalled = false;
              this.state = this.audio.error ? 'error' : 'paused';
              this.onUiUpdate?.();
            }
          });
        }
      });
      return;
    }
    if (introUrl) {
      this.afterIntro = mainUrl;
      this.state = 'intro';
      this.audio.preload = 'auto';
      this.assignSrc(introUrl);
      this.audio.playbackRate = 1;
      if (!syncOffline) {
        preconnect(mainUrl);
        this.warmSb(mainUrl, 'auto', this.startAt);
      }
    } else {
      this.state = 'loading';
      if (!this.swapToStandby(mainUrl)) this.setMain(mainUrl);
      else if ((this.audio.readyState ?? 0) >= 3) this.state = 'playing';
    }
    this.updateMediaSession();
  }

  // 加载看门狗：点了播放 12 秒还没真正出声（网络挂起/源无响应）就进 error 态，
  // 界面给出「没播出来，点这里重试」，不让用户对着无声页面干等（巡检 P0）。
  private armLoadWatchdog(): void {
    if (this.loadWatchdog) clearTimeout(this.loadWatchdog);
    const gen = this.loadGen;
    this.loadWatchdog = setTimeout(() => {
      this.loadWatchdog = null;
      if (gen !== this.loadGen || this.userPaused) return;
      if ((this.state === 'loading' || this.state === 'intro') && this.audio.paused) {
        this.stalled = false;
        this.state = 'error';
        this.onUiUpdate?.();
      }
    }, 12000);
  }

  play(lesson: LessonItem, fromSec: number | null = null): void {
    this.clearIdleWarm();
    const resolved = this.catalog.lessonsById.get(lesson.id) || lesson;
    warmIntroFor(resolved);
    if (!resolved.audioUrl) return;
    this.live = true;
    const head = Number(resolved.startSec) || 0;
    const start = fromSec ?? this.startOf(resolved);
    this.loadTrack(resolved, start, (fromSec == null || fromSec === 0) && start <= head + 1);
    if (resolved.bookCategory === '笔记') this.onNoteAutoOpen?.(resolved);
    this.onPlayCount?.(resolved.id);
    this.store.record(resolved.id, start, this.duration);
    this.resume();
  }

  resume(allowFallback = false): void {
    if (!this.current) return;
    this.live = true;
    if (this.resolvingOfflineGen === this.loadGen && this.resolvingOfflineGen > 0) {
      this.userPaused = false;
      this.systemInterrupted = false;
      this.state = 'loading';
      this.onUiUpdate?.();
      return;
    }
    if (!this.audio.getAttribute('src') || this.audio.error) {
      this.loadTrack(this.current, this.time, false);
      if (this.resolvingOfflineGen === this.loadGen && this.resolvingOfflineGen > 0) {
        this.userPaused = false;
        this.systemInterrupted = false;
        this.state = 'loading';
        this.onUiUpdate?.();
        return;
      }
    }
    this.audio.preload = 'auto';
    this.audio.playbackRate = this.state === 'intro' ? 1 : this.rate;
    if (this.state !== 'intro') {
      this.state = (this.audio.readyState ?? 0) >= 3 ? 'playing' : 'loading';
    }
    this.userPaused = false;
    this.systemInterrupted = false;
    this.armLoadWatchdog();
    this.audio.play().catch((err) => {
      if (allowFallback && err?.name === 'NotAllowedError' && this.sb && this.current) {
        this.flipDecks();
        this.setMain(this.resolveSrc(this.current));
        this.resume(false);
        return;
      }
      if (err?.name !== 'AbortError') {
        // 自动播放被拦/源打不开都进 error 态给重试入口，不再静默停在 paused（巡检 P0）
        this.stalled = false;
        this.state = 'error';
        this.onUiUpdate?.();
      }
    });
    this.onUiUpdate?.();
  }

  pause(): void {
    this.switchGuardUntil = 0;
    this.userPaused = true;
    this.systemInterrupted = false;
    this.audio.pause();
    this.stalled = false;
    if (this.state !== 'error') this.state = 'paused';
    this.saveNow();
    this.syncNativeMedia(true);
    this.onUiUpdate?.();
  }

  private pauseBySystem(): void {
    const wasActive = this.isPlaying;
    this.switchGuardUntil = 0;
    this.userPaused = false;
    if (wasActive) this.systemInterrupted = true;
    this.audio.pause();
    this.stalled = false;
    if (this.state !== 'error') this.state = 'paused';
    this.saveNow();
    this.syncNativeMedia(true);
    this.onUiUpdate?.();
  }

  toggle(): void {
    if (this.isPlaying) this.pause();
    else this.resume();
  }

  private endIntro(autoPlay: boolean): void {
    if (!this.afterIntro) return;
    const main = this.afterIntro;
    this.stalled = false;
    this.state = autoPlay ? 'loading' : 'paused';
    const swapped = this.swapToStandby(main);
    if (!swapped) this.setMain(main);
    if (autoPlay) this.resume(swapped);
    else this.onUiUpdate?.();
  }

  seek(sec: number): void {
    if (!this.current) return;
    if (this.afterIntro) {
      this.startAt = Math.max(0, sec);
      this.endIntro(this.isPlaying);
    }
    const clamped = Math.max(0, this.duration > 0 ? Math.min(sec, Math.max(0, this.duration - 0.5)) : sec);
    if (this.audio.readyState > 0) this.audio.currentTime = clamped;
    else {
      this.startAt = clamped;
      seekNow(this.audio, clamped);
    }
    this.time = clamped;
    this.saveNow();
    this.syncNativeMedia(true);
    this.onTimeTick?.();
  }

  skip(deltaSec: number): void {
    this.seek(this.time + deltaSec);
  }

  cycleRate(): void {
    this.setRate(RATES[(RATES.indexOf(this.rate) + 1) % RATES.length]);
  }

  switchAlt(label: string): void {
    const cur = this.current;
    const prevAlt = cur ? this.activeAlt(cur) : null;
    this.alt = label;
    writeLocal(ALT_KEY, label);
    if (!cur) {
      this.onUiUpdate?.();
      return;
    }
    const fromDur = prevAlt ? prevAlt.dur : cur.audioDur || this.duration;
    const nextAlt = this.activeAlt(cur);
    const toDur = nextAlt ? nextAlt.dur : cur.audioDur || this.duration;
    const wasPlaying = this.isPlaying;
    this.loadTrack(cur, fromDur > 0 && toDur > 0 ? (this.time * toDur) / fromDur : 0, false);
    if (wasPlaying) this.resume();
    this.onTrackVariantSwitched?.(cur);
    this.onUiUpdate?.();
  }

  switchLine(): void {
    if (!this.current) return;
    this.line = this.line === 'original' ? 'enhanced' : 'original';
    writeLocal(LINE_KEY, this.line);
    const wasPlaying = this.isPlaying;
    this.loadTrack(this.current, this.time, false);
    if (wasPlaying) this.resume();
    this.onUiUpdate?.();
  }

  playNext(): void {
    if (!this.current) return;
    const next = this.nextLesson;
    if (!next) return;
    this.store.finish(this.current.id);
    this.play(next, 0);
  }

  saveNow(): void {
    if (!this.live || !this.current || !this.audio.getAttribute('src') || this.afterIntro) return;
    this.savedAt = Date.now();
    this.store.record(this.current.id, this.time, this.duration);
  }

  private bindAudioEvents(el: HTMLAudioElement): void {
    if (this.boundEls.has(el)) return;
    this.boundEls.add(el);
    const isMain = () => el === this.audio;
    el.addEventListener('loadedmetadata', () => {
      if (!isMain() || this.afterIntro) return;
      this.syncPosition(el);
      this.onTimeTick?.();
    });

    el.addEventListener('playing', () => {
      if (!isMain()) return;
      if (this.loadWatchdog) { clearTimeout(this.loadWatchdog); this.loadWatchdog = null; }
      this.switchGuardUntil = 0;
      this.stalled = false;
      this.userPaused = false;
      this.systemInterrupted = false;
      this.state = this.afterIntro ? 'intro' : 'playing';
      this.syncNativeMedia(true);
      this.onUiUpdate?.();
    });

    el.addEventListener('waiting', () => {
      if (!isMain()) return;
      if (this.state === 'playing' && !this.stalled) {
        this.stalled = true;
        this.onUiUpdate?.();
      }
    });

    el.addEventListener('pause', () => {
      if (!isMain() || el.ended || Date.now() < this.switchGuardUntil) return;
      const wasActive = this.isPlaying;
      this.stalled = false;
      if (this.state !== 'error') this.state = 'paused';
      if (wasActive && !this.userPaused) this.systemInterrupted = true;
      this.syncNativeMedia(true);
      this.onUiUpdate?.();
    });

    el.addEventListener('timeupdate', () => {
      if (!isMain() || this.afterIntro || this.startAt > 0) return;
      this.time = el.currentTime;
      if (this.state === 'loading' || this.stalled) {
        this.stalled = false;
        this.state = 'playing';
        this.syncNativeMedia(true);
        this.onUiUpdate?.();
      }
      if (el.duration > 0 && el.duration < 1e9) this.duration = el.duration;
      const now = Date.now();
      if (this.isPlaying && this.current && now - this.savedAt >= 2000) {
        this.savedAt = now;
        this.store.record(this.current.id, this.time, this.duration, true);
        this.syncNativeMedia(false);
        if (this.store.s.autoNext && this.duration > 0 && this.time / this.duration >= 0.8) {
          const next = this.nextLesson;
          if (next?.audioUrl && next.id !== this.nextWarmId) {
            this.nextWarmId = next.id;
            this.prewarm(next, true);
          }
        }
      }
      this.onTimeTick?.();
    });

    el.addEventListener('ended', () => {
      if (!isMain()) return;
      this.stalled = false;
      if (this.afterIntro) return this.endIntro(true);
      if (!this.current) return;
      this.store.finish(this.current.id);
      const next = this.nextLesson;
      if (this.store.s.autoNext && next) this.play(next, 0);
      else {
        this.state = 'paused';
        this.syncNativeMedia(true);
        this.onUiUpdate?.();
      }
    });

    el.addEventListener('error', () => {
      if (!isMain() || !el.getAttribute('src')) return;
      this.stalled = false;
      if (this.afterIntro) return this.endIntro(true);
      if (!this.live) return el.removeAttribute('src');
      this.state = 'error';
      this.syncNativeMedia(true);
      void refreshEndpoints(true);
      this.onUiUpdate?.();
    });
  }

  updateMediaSession(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !this.current) return;
    const art = lessonArtwork(this.current);
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: fullLessonTitle(this.current),
        artist: this.current.teacher,
        album: '听到',
        artwork: [
          art
            ? { src: art.src, sizes: art.wide ? '960x540' : '512x512', type: art.wide ? 'image/jpeg' : 'image/webp' }
            : { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      });
    } catch {}
  }

  private syncNativeMedia(force: boolean): void {
    if (!isNativeShell() || !this.current) return;
    const now = Date.now();
    if (!force && now - this.mediaSyncAt < 2000) return;
    this.mediaSyncAt = now;
    syncNativeMediaState({
      playing: this.isPlaying,
      title: fullLessonTitle(this.current),
      artist: this.current.teacher,
      position: this.time,
      duration: this.duration,
      rate: this.rate,
    });
  }

  private bindMedia(): void {
    if (typeof window !== 'undefined') {
      window.addEventListener('tingdao:media-action', (ev: Event) => {
        const detail = (ev as CustomEvent<{ action?: string; seekTime?: number }>).detail;
        switch (detail?.action) {
          case 'play':
            if (this.current) this.resume();
            break;
          case 'pause':
            if (this.isPlaying) this.pause();
            break;
          case 'interrupt-began':
            if (this.isPlaying) this.pauseBySystem();
            break;
          case 'back15':
            this.skip(-15);
            break;
          case 'fwd15':
            this.skip(15);
            break;
          case 'seekto':
            if (typeof detail.seekTime === 'number') this.seek(detail.seekTime);
            break;
          case 'resume-if-interrupted':
            if (this.systemInterrupted && this.current) this.resume();
            break;
        }
      });
    }
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    for (const [a, fn] of [
      ['play', () => this.resume()],
      ['pause', () => this.pause()],
      ['seekbackward', () => this.skip(-15)],
      ['seekforward', () => this.skip(15)],
      ['seekto', (e: MediaSessionActionDetails) => typeof e.seekTime === 'number' && this.seek(e.seekTime)],
      ['previoustrack', null],
      ['nexttrack', null],
    ] as Array<[MediaSessionAction, MediaSessionActionHandler | null]>) {
      try {
        ms.setActionHandler(a, fn);
      } catch {}
    }
  }
}

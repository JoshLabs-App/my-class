// 本地优先（Offline-First）学习状态存储：
// 100% 兼容老版本 localStorage ('tingdao-study-v1' / 'tingdao-current-v1')，零丢失平滑升级；
// 额外持久化 lastPlaying 完整课程快照以实现 0ms 无网络秒开续播，支持行级增量同步游标。

import type { FavoriteEntry, LessonItem, NoteEntry, ProgressEntry, SentenceMarkEntry } from './types.ts';

export const STUDY_KEY = 'tingdao-study-v1';
export const CURRENT_KEY = 'tingdao-current-v1';
export const LAST_SNAP_KEY = 'tingdao-v2-last-snap';
export const SYNC_CURSOR_KEY = 'tingdao-v2-sync-cursor';
export const HOT_POS_KEY = 'tingdao-hot-pos-v1';

const OLD_LESSON_ID = /^(?:https?:\/\/|audio\/)[^?#]*?\.(?:mp3|m4a|mp4|aac|wav|ogg)(?:#TRPLINKPROCESSED)?/i;

function audioStem(u: string): string {
  if (!u) return '';
  const p = String(u).split(/[?#]/)[0];
  const file = p.slice(p.lastIndexOf('/') + 1);
  let name = file;
  try {
    name = decodeURIComponent(file);
  } catch {}
  return name.replace(/\.(mp3|m4a|aac|wav|ogg)$/i, '');
}

export function canonLessonId(id: string): string {
  const s = String(id || '').trim();
  const m = OLD_LESSON_ID.exec(s);
  return m ? audioStem(m[0]) + s.slice(m[0].length) : s;
}

export function readLocal<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

export function writeLocal(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface StudyState {
  progress: Record<string, ProgressEntry>;
  favorites: FavoriteEntry[];
  favRemoved: Record<string, number>;
  marks: SentenceMarkEntry[];
  markRemoved: Record<string, number>;
  notes: NoteEntry[];
  noteDeleted: Record<string, number>;
  autoNext: boolean;
  bigType: boolean;
  displayName?: string;
}

export class StudyStore {
  s: StudyState;
  dirtyProgress = new Set<string>();
  dirtyFavorites = new Set<string>();
  dirtyMarks = new Set<string>();
  dirtyNotes = new Set<string>();
  private lastFullWriteAt = 0;

  onChange: (() => void) | null = null;
  onSyncNeeded: (() => void) | null = null;

  constructor() {
    const saved = readLocal<Partial<StudyState>>(STUDY_KEY, {});
    this.s = {
      progress: saved.progress || {},
      favorites: Array.isArray(saved.favorites) ? saved.favorites : [],
      favRemoved: saved.favRemoved || {},
      marks: Array.isArray(saved.marks) ? saved.marks : [],
      markRemoved: saved.markRemoved || {},
      notes: Array.isArray(saved.notes) ? saved.notes : [],
      noteDeleted: saved.noteDeleted || {},
      // 《产品大脑》原则：自动连播默认开启（老用户若已显式保存过布尔值则尊重原设置）
      autoNext: typeof saved.autoNext === 'boolean' ? saved.autoNext : true,
      bigType: Boolean(saved.bigType),
      displayName: saved.displayName || '',
    };
    this.migrateOldLessonIds();
    this.mergeHotPosition();
  }

  private mergeHotPosition(): void {
    const hot = readLocal<{ id?: string; position?: number; duration?: number; lastPlayed?: number } | null>(HOT_POS_KEY, null);
    if (!hot?.id || !(hot.lastPlayed && hot.lastPlayed > 0)) return;
    const cid = canonLessonId(hot.id);
    const prev = this.s.progress[cid];
    if (!prev || hot.lastPlayed >= (prev.lastPlayed || 0)) {
      const dur = Number(hot.duration) > 0 ? Number(hot.duration) : prev?.duration || 0;
      const pos = Math.max(0, Number(hot.position) || 0);
      this.s.progress[cid] = {
        position: pos,
        duration: dur,
        finished: Boolean(prev?.finished || (dur > 0 && pos / dur >= 0.9)),
        lastPlayed: hot.lastPlayed,
      };
      writeLocal(STUDY_KEY, this.s);
    }
    try {
      localStorage.removeItem(HOT_POS_KEY);
    } catch {}
  }

  private migrateOldLessonIds(): void {
    let mutated = false;
    const nextProg: Record<string, ProgressEntry> = {};
    for (const [k, v] of Object.entries(this.s.progress)) {
      const cid = canonLessonId(k);
      if (cid !== k) mutated = true;
      const prev = nextProg[cid];
      if (!prev || (v.lastPlayed || 0) >= (prev.lastPlayed || 0)) {
        nextProg[cid] = { ...v, finished: Boolean(v.finished || prev?.finished) };
      } else if (v.finished) {
        prev.finished = true;
      }
    }
    if (mutated) {
      this.s.progress = nextProg;
      for (const f of this.s.favorites) f.lessonId = canonLessonId(f.lessonId);
      for (const m of this.s.marks) m.lessonId = canonLessonId(m.lessonId);
      for (const n of this.s.notes) n.lessonId = canonLessonId(n.lessonId);
      writeLocal(STUDY_KEY, this.s);
    }
  }

  commit(triggerSync = true): void {
    writeLocal(STUDY_KEY, this.s);
    this.lastFullWriteAt = Date.now();
    try {
      localStorage.removeItem(HOT_POS_KEY);
    } catch {}
    if (triggerSync) this.onSyncNeeded?.();
    this.onChange?.();
  }

  saveLastSnapshot(lesson: LessonItem): void {
    writeLocal(CURRENT_KEY, lesson.id);
    writeLocal(LAST_SNAP_KEY, lesson);
  }

  loadLastSnapshot(): LessonItem | null {
    return readLocal<LessonItem | null>(LAST_SNAP_KEY, null);
  }

  progress(id: string): ProgressEntry | null {
    return this.s.progress[id] || null;
  }

  fraction(id: string): number {
    const p = this.s.progress[id];
    if (!p) return 0;
    if (p.finished) return 1;
    return p.duration > 0 ? Math.min(Math.max(p.position / p.duration, 0), 1) : 0;
  }

  isFinished(id: string): boolean {
    return Boolean(this.s.progress[id]?.finished);
  }

  record(id: string, position: number, duration: number, silent = false): void {
    const prev = this.s.progress[id] || { position: 0, duration: 0, finished: false, lastPlayed: 0 };
    const dur = duration > 0 ? duration : prev.duration;
    // 《产品大脑》口径：听到 90% 即记为完成，且重复收听不影响已完成状态
    const finished = Boolean(prev.finished || (dur > 0 && position / dur >= 0.9));
    const now = Date.now();
    const pos = Math.max(0, position);
    this.s.progress[id] = {
      position: pos,
      duration: dur,
      finished,
      lastPlayed: now,
    };
    this.dirtyProgress.add(id);
    const structural = !silent || finished !== prev.finished || !prev.lastPlayed;
    if (structural) {
      this.commit(true);
      return;
    }
    if (now - this.lastFullWriteAt >= 15_000) {
      writeLocal(STUDY_KEY, this.s);
      this.lastFullWriteAt = now;
      try {
        localStorage.removeItem(HOT_POS_KEY);
      } catch {}
      this.onSyncNeeded?.();
    } else {
      writeLocal(HOT_POS_KEY, { id, position: pos, duration: dur, lastPlayed: now });
    }
  }

  finish(id: string): void {
    const prev = this.s.progress[id] || { position: 0, duration: 0, finished: false, lastPlayed: 0 };
    this.s.progress[id] = {
      position: 0,
      duration: prev.duration,
      finished: true,
      lastPlayed: Date.now(),
    };
    this.dirtyProgress.add(id);
    this.commit(true);
  }

  get history(): Array<[string, ProgressEntry]> {
    return Object.entries(this.s.progress).sort((a, b) => (b[1].lastPlayed || 0) - (a[1].lastPlayed || 0));
  }

  get finishedCount(): number {
    return Object.values(this.s.progress).filter((p) => p.finished).length;
  }

  get totalListenedSeconds(): number {
    let sec = 0;
    for (const p of Object.values(this.s.progress)) {
      if (p.finished && p.duration > 0) sec += p.duration;
      else if (p.position > 0) sec += p.position;
    }
    return sec;
  }

  get favorites(): FavoriteEntry[] {
    return [...this.s.favorites].sort((a, b) => b.at - a.at);
  }

  isFavorite(id: string): boolean {
    return this.s.favorites.some((f) => f.lessonId === id);
  }

  toggleFavorite(id: string): boolean {
    const now = Date.now();
    if (this.isFavorite(id)) {
      this.s.favorites = this.s.favorites.filter((f) => f.lessonId !== id);
      this.s.favRemoved[id] = now;
      this.dirtyFavorites.add(id);
      this.commit(true);
      return false;
    }
    this.s.favorites.push({ lessonId: id, at: now });
    delete this.s.favRemoved[id];
    this.dirtyFavorites.add(id);
    this.commit(true);
    return true;
  }

  markKey(m: { s: number; i: number }): string {
    return `${Math.round(m.s * 10)}:${m.i}`;
  }

  get marks(): SentenceMarkEntry[] {
    return [...this.s.marks].sort((a, b) => b.at - a.at);
  }

  markSet(lessonId: string): Set<string> {
    return new Set(this.s.marks.filter((m) => m.lessonId === lessonId).map((m) => `${Math.round(m.s * 10)}|${m.q}`));
  }

  toggleMark(lessonId: string, s: number, i: number, q: string): boolean {
    const s10 = Math.round(s * 10);
    const existing = this.s.marks.find((m) => m.lessonId === lessonId && Math.round(m.s * 10) === s10 && m.q === q);
    if (existing) {
      this.removeMark(existing);
      return false;
    }
    const now = Date.now();
    const m: SentenceMarkEntry = { lessonId, s, i, q, at: now };
    const key = this.markKey(m);
    const full = `${lessonId}\n${key}`;
    this.s.marks = this.s.marks.filter((x) => !(x.lessonId === lessonId && this.markKey(x) === key));
    this.s.marks.push(m);
    delete this.s.markRemoved[full];
    this.dirtyMarks.add(full);

    if (!this.isFavorite(lessonId)) {
      this.s.favorites.push({ lessonId, at: now });
      delete this.s.favRemoved[lessonId];
      this.dirtyFavorites.add(lessonId);
    }
    this.commit(true);
    return true;
  }

  removeMark(m: SentenceMarkEntry): void {
    const key = this.markKey(m);
    const full = `${m.lessonId}\n${key}`;
    this.s.marks = this.s.marks.filter((x) => !(x.lessonId === m.lessonId && this.markKey(x) === key));
    this.s.markRemoved[full] = Date.now();
    this.dirtyMarks.add(full);
    this.commit(true);
  }

  get notes(): NoteEntry[] {
    return [...this.s.notes].sort((a, b) => b.created - a.created);
  }

  notesFor(lessonId: string): NoteEntry[] {
    return this.s.notes.filter((n) => n.lessonId === lessonId).sort((a, b) => a.time - b.time);
  }

  addNote(lessonId: string, time: number, text: string): void {
    const clean = text.trim();
    if (!clean) return;
    const id = makeUuid().toLowerCase();
    this.s.notes.push({ id, lessonId, time: Math.max(0, time), text: clean, created: Date.now() });
    this.dirtyNotes.add(id);
    this.commit(true);
  }

  deleteNote(id: string): void {
    const low = id.toLowerCase();
    this.s.notes = this.s.notes.filter((n) => n.id.toLowerCase() !== low);
    this.s.noteDeleted[low] = Date.now();
    this.dirtyNotes.add(low);
    this.commit(true);
  }

  // 构建增量上传负载（首次同步 since=0 时发送全量本地记录，确保老用户本地未同步进度零丢失上云）
  buildSyncPayload(fullPush: boolean) {
    const progIds = fullPush ? Object.keys(this.s.progress) : [...this.dirtyProgress];
    const progress = progIds
      .filter((id) => this.s.progress[id])
      .map((id) => ({ lessonId: id, ...this.s.progress[id] }));

    const favIds = fullPush
      ? [...new Set([...this.s.favorites.map((f) => f.lessonId), ...Object.keys(this.s.favRemoved)])]
      : [...this.dirtyFavorites];
    const favorites = favIds.map((id) => {
      const f = this.s.favorites.find((x) => x.lessonId === id);
      if (f) return { lessonId: id, at: f.at, removed: false, ...(f.t != null ? { t: f.t } : {}) };
      return { lessonId: id, at: this.s.favRemoved[id] || Date.now(), removed: true };
    });

    const markKeys = fullPush
      ? [...new Set([...this.s.marks.map((m) => `${m.lessonId}\n${this.markKey(m)}`), ...Object.keys(this.s.markRemoved)])]
      : [...this.dirtyMarks];
    const marks = markKeys.map((full) => {
      const cut = full.indexOf('\n');
      const lid = full.slice(0, cut);
      const mk = full.slice(cut + 1);
      const found = this.s.marks.find((x) => x.lessonId === lid && this.markKey(x) === mk);
      if (found) return { lessonId: lid, key: mk, s: found.s, i: found.i, q: found.q, at: found.at, removed: false };
      const [s10, idx] = mk.split(':').map(Number);
      return { lessonId: lid, key: mk, s: (s10 || 0) / 10, i: idx || 0, q: '', at: this.s.markRemoved[full] || Date.now(), removed: true };
    });

    const noteIds = fullPush
      ? [...new Set([...this.s.notes.map((n) => n.id.toLowerCase()), ...Object.keys(this.s.noteDeleted)])]
      : [...this.dirtyNotes];
    const notes = noteIds.map((nid) => {
      const found = this.s.notes.find((x) => x.id.toLowerCase() === nid);
      if (found) return { id: nid, lessonId: found.lessonId, time: found.time, text: found.text, created: found.created };
      return { id: nid, lessonId: '', time: 0, text: '', created: this.s.noteDeleted[nid] || Date.now(), deleted: this.s.noteDeleted[nid] || Date.now() };
    });

    return { progress, favorites, marks, notes };
  }

  clearDirty(): void {
    this.dirtyProgress.clear();
    this.dirtyFavorites.clear();
    this.dirtyMarks.clear();
    this.dirtyNotes.clear();
  }

  applySyncResponse(resp: {
    nick?: string | null;
    progress?: Array<{ lessonId: string; position: number; duration: number; finished: boolean; lastPlayed: number }>;
    favorites?: Array<{ lessonId: string; t?: number | null; removed: boolean; at: number }>;
    marks?: Array<{ lessonId: string; key: string; s: number; i: number; q: string; removed: boolean; at: number }>;
    notes?: Array<{ id: string; lessonId: string; time: number; text: string; created: number; deleted?: number | null }>;
  }): void {
    if (resp.nick) this.s.displayName = resp.nick;

    for (const r of resp.progress || []) {
      const lid = canonLessonId(r.lessonId);
      const local = this.s.progress[lid];
      if (!local || r.lastPlayed >= (local.lastPlayed || 0)) {
        this.s.progress[lid] = {
          position: Number(r.position) || 0,
          duration: Math.max(Number(r.duration) || 0, local?.duration || 0),
          finished: Boolean(r.finished || local?.finished),
          lastPlayed: Number(r.lastPlayed) || 0,
        };
      } else if (r.finished) {
        local.finished = true;
      }
    }

    for (const f of resp.favorites || []) {
      const lid = canonLessonId(f.lessonId);
      const localAt = this.s.favorites.find((x) => x.lessonId === lid)?.at ?? this.s.favRemoved[lid] ?? 0;
      if (f.at <= localAt) continue;
      this.s.favorites = this.s.favorites.filter((x) => x.lessonId !== lid);
      if (f.removed) this.s.favRemoved[lid] = f.at;
      else {
        this.s.favorites.push({ lessonId: lid, at: f.at, ...(f.t != null ? { t: Number(f.t) } : {}) });
        delete this.s.favRemoved[lid];
      }
    }

    for (const m of resp.marks || []) {
      const lid = canonLessonId(m.lessonId);
      const full = `${lid}\n${m.key}`;
      const localAt = this.s.marks.find((x) => x.lessonId === lid && this.markKey(x) === m.key)?.at ?? this.s.markRemoved[full] ?? 0;
      if (m.at <= localAt) continue;
      this.s.marks = this.s.marks.filter((x) => !(x.lessonId === lid && this.markKey(x) === m.key));
      if (m.removed) this.s.markRemoved[full] = m.at;
      else if (m.q) {
        this.s.marks.push({ lessonId: lid, s: Number(m.s) || 0, i: Number(m.i) || 0, q: m.q, at: m.at });
        delete this.s.markRemoved[full];
      }
    }

    for (const n of resp.notes || []) {
      const nid = String(n.id).toLowerCase();
      if (n.deleted != null) {
        this.s.noteDeleted[nid] = Number(n.deleted);
        this.s.notes = this.s.notes.filter((x) => x.id.toLowerCase() !== nid);
      } else if (!this.s.noteDeleted[nid] && !this.s.notes.some((x) => x.id.toLowerCase() === nid) && n.lessonId && n.text) {
        this.s.notes.push({
          id: nid,
          lessonId: canonLessonId(n.lessonId),
          time: Number(n.time) || 0,
          text: n.text,
          created: Number(n.created) || Date.now(),
        });
      }
    }

    this.commit(false);
  }
}

export interface OfflineMeta {
  key: string;
  lessonId: string;
  lessonKey: string;
  alt: string;
  title: string;
  bookName: string;
  bookInitial: string;
  bookCategory: string;
  teacher: string;
  readingKey: string | null;
  bytes: number;
  at: number;
}

export const OFFLINE_INDEX_KEY = 'tingdao-offline-v1';
export const offlineKey = (id: string, alt = ''): string => `${id}::${alt || ''}`;
let lastOfflineRaw: string | null = null;
let lastOfflineList: OfflineMeta[] = [];
export const listOffline = (): OfflineMeta[] => {
  try {
    const raw = localStorage.getItem(OFFLINE_INDEX_KEY);
    if (raw === lastOfflineRaw) return lastOfflineList;
    lastOfflineRaw = raw;
    lastOfflineList = raw == null ? [] : (JSON.parse(raw) as OfflineMeta[]);
    return lastOfflineList;
  } catch {
    return [];
  }
};
export const findOffline = (id: string, alt = ''): OfflineMeta | undefined => {
  const k = offlineKey(id, alt);
  return listOffline().find((x) => x.key === k);
};
export const offlineBytes = (): number => listOffline().reduce((n, x) => n + (x.bytes || 0), 0);
export const fmtBytes = (n: number): string =>
  n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

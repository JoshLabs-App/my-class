// 神学页学习进度（D-314 / D-316）：上次学到哪一课、学完的课、自测答案。
// 本机 localStorage（键 tingdao-theology-v1）始终是第一手；登录后随听到账号同步（/sync 的 theology 字段，
// 服务端表 theology_items），每项一行、按更新时间后写胜出：未登录照旧存本机，登录时本机全量推上去合并，不丢。
// 讲解音频的收听位置仍由全局播放器按 lessonId（sx-cNN-lN）记，走原有进度同步。
import { readLocal, writeLocal } from './store.ts';

export const THEOLOGY_KEY = 'tingdao-theology-v1';
export const THEOLOGY_ORIGIN = 'https://sx.askbible.me/';

export interface TheologyLast {
  key: string;
  title: string;
  course: string;
  at: number;
}

interface TheologyState {
  last: TheologyLast | null;
  done: string[];
  quiz: Record<string, number>;
  /** 每项最后修改时间：done:<key> / quiz:<qid> / last */
  ts: Record<string, number>;
  /** 还没推到云端的项 */
  dirty: string[];
}

export interface TheologySyncItem {
  k: string;
  v: string;
  at: number;
}

let cache: TheologyState | null = null;

export function theologyState(): TheologyState {
  if (cache) return cache;
  const raw = readLocal<Partial<TheologyState> | null>(THEOLOGY_KEY, null);
  const done = Array.isArray(raw?.done) ? raw!.done.filter((x) => typeof x === 'string') : [];
  const quiz = raw?.quiz && typeof raw.quiz === 'object' ? raw.quiz : {};
  const last = raw?.last && typeof raw.last.key === 'string' ? raw.last : null;
  const ts = raw?.ts && typeof raw.ts === 'object' ? raw.ts : {};
  // 旧版（无 ts）本机数据：补上时间戳并标成待上传，登录后第一次同步就会推上去
  const dirty = Array.isArray(raw?.dirty) ? raw!.dirty : [];
  if (!raw?.ts) {
    const t = Date.now();
    for (const k of [...done.map((d) => `done:${d}`), ...Object.keys(quiz).map((q) => `quiz:${q}`), ...(last ? ['last'] : [])]) {
      ts[k] = last?.at || t;
      dirty.push(k);
    }
  }
  cache = { last, done, quiz, ts, dirty };
  return cache;
}

function persist(): void {
  writeLocal(THEOLOGY_KEY, cache);
}

function touch(keys: string[], at = Date.now()): void {
  const s = theologyState();
  for (const k of keys) {
    s.ts[k] = at;
    if (!s.dirty.includes(k)) s.dirty.push(k);
  }
}

export function setTheologyLast(last: TheologyLast): void {
  const s = theologyState();
  if (s.last?.key === last.key) return;
  s.last = last;
  touch(['last'], last.at);
  persist();
}

export function toggleTheologyDone(key: string): void {
  const s = theologyState();
  s.done = s.done.includes(key) ? s.done.filter((x) => x !== key) : [...s.done, key];
  touch([`done:${key}`]);
  persist();
}

export function setTheologyQuiz(qid: string, option: number): void {
  const s = theologyState();
  s.quiz = { ...s.quiz, [qid]: option };
  touch([`quiz:${qid}`]);
  persist();
}

export const isTheologyDone = (key: string): boolean => theologyState().done.includes(key);

function valueOf(k: string): string {
  const s = theologyState();
  if (k === 'last') return s.last ? JSON.stringify(s.last) : '';
  if (k.startsWith('done:')) return s.done.includes(k.slice(5)) ? '1' : '0';
  if (k.startsWith('quiz:')) {
    const v = s.quiz[k.slice(5)];
    return typeof v === 'number' ? String(v) : '';
  }
  return '';
}

/** 推给 /sync 的条目：首次（游标为 0，即刚登录）推全部，之后只推改过的 */
export function theologySyncPayload(full: boolean): TheologySyncItem[] {
  const s = theologyState();
  const keys = full ? Object.keys(s.ts) : s.dirty;
  return keys.map((k) => ({ k, v: valueOf(k), at: s.ts[k] || Date.now() }));
}

export function clearTheologyDirty(sent: TheologySyncItem[]): void {
  const s = theologyState();
  const sentAt = new Map(sent.map((x) => [x.k, x.at]));
  // 推送期间又改过的项（时间戳变了）留着下次再推
  s.dirty = s.dirty.filter((k) => !sentAt.has(k) || sentAt.get(k) !== s.ts[k]);
  persist();
}

/** 合并云端条目：比本机新的才覆盖。返回是否有变化（需要重绘） */
export function applyTheologyRemote(items: TheologySyncItem[] | undefined): boolean {
  if (!Array.isArray(items) || !items.length) return false;
  const s = theologyState();
  let changed = false;
  for (const it of items) {
    if (!it || typeof it.k !== 'string') continue;
    const at = Number(it.at) || 0;
    if (at < (s.ts[it.k] || 0)) continue;
    const v = String(it.v ?? '');
    if (it.k === 'last') {
      try {
        const l = v ? (JSON.parse(v) as TheologyLast) : null;
        if (!l || typeof l.key === 'string') s.last = l;
      } catch {
        continue;
      }
    } else if (it.k.startsWith('done:')) {
      const key = it.k.slice(5);
      const has = s.done.includes(key);
      if (v === '1' && !has) s.done = [...s.done, key];
      if (v !== '1' && has) s.done = s.done.filter((x) => x !== key);
    } else if (it.k.startsWith('quiz:')) {
      const qid = it.k.slice(5);
      const q = { ...s.quiz };
      if (v === '') delete q[qid];
      else q[qid] = Number(v);
      s.quiz = q;
    } else continue;
    s.ts[it.k] = at;
    s.dirty = s.dirty.filter((k) => k !== it.k);
    changed = true;
  }
  if (changed) persist();
  return changed;
}

// 听到（Tingdao）离线下载引擎与下载目录页（独立懒加载分包 dist/app/offline.js，不占首屏 52KB 预算）
// 音频与文字版统一写入独立 CacheStorage('tingdao-offline-v1')，避免 SW 拦截 Range 与版本更新误清。

export const OFFLINE_CACHE = 'tingdao-offline-v1';
export const OFFLINE_INDEX_KEY = 'tingdao-offline-v1';

export interface OfflineEntry {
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

export interface DownloadTaskOpts {
  lesson: {
    id: string;
    key: string;
    title: string;
    bookName: string;
    bookInitial: string;
    bookCategory: string;
    teacher: string;
  };
  alt: string;
  audioUrl: string;
  readingKey: string | null;
  readingUrl: string | null;
  onProgress?: (pct: number) => void;
  onDone?: (entry: OfflineEntry) => void;
  onError?: (msg: string) => void;
}

interface ActiveTask {
  key: string;
  pct: number;
  title: string;
  bookName: string;
  teacher: string;
  alt: string;
  ctl: AbortController;
}

const MAX_BLOBS = 6;
const activeTasks = new Map<string, ActiveTask>();
const blobUrls = new Map<string, string>();

const audioCacheKey = (key: string): string => `/_offline/audio/${encodeURIComponent(key)}`;
const readingCacheKey = (readingKey: string): string => `/_offline/reading/${encodeURIComponent(readingKey)}.json`;

const IDB_NAME = 'tingdao-offline-idb-v1';
const IDB_STORE = 'files';

function hasOfflineStorage(): boolean {
  return typeof caches !== 'undefined' || typeof indexedDB !== 'undefined';
}

function openOfflineIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(k: string): Promise<T | null> {
  const db = await openOfflineIdb();
  try {
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(k);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error || new Error('aborted'));
    });
  } finally {
    db.close();
  }
}

async function idbPut(k: string, val: unknown): Promise<void> {
  const db = await openOfflineIdb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(val, k);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('aborted'));
    });
  } finally {
    db.close();
  }
}

async function idbDel(k: string): Promise<void> {
  const db = await openOfflineIdb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(k);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('aborted'));
    });
  } finally {
    db.close();
  }
}

async function idbClear(): Promise<void> {
  const db = await openOfflineIdb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('aborted'));
    });
  } finally {
    db.close();
  }
}

async function storePut(key: string, val: Blob | string, contentType: string): Promise<void> {
  if (typeof caches !== 'undefined') {
    const cache = await caches.open(OFFLINE_CACHE);
    const len = typeof val === 'string' ? undefined : String(val.size);
    const headers: Record<string, string> = { 'Content-Type': contentType };
    if (len) headers['Content-Length'] = len;
    await cache.put(key, new Response(val, { status: 200, headers }));
  } else if (val instanceof Blob) {
    await idbPut(key, { data: await val.arrayBuffer(), type: contentType || val.type || 'audio/mp4' });
  } else {
    await idbPut(key, val);
  }
}

async function storeDelete(key: string): Promise<void> {
  if (typeof caches !== 'undefined') {
    const cache = await caches.open(OFFLINE_CACHE);
    await cache.delete(key);
  } else {
    await idbDel(key);
  }
}

export function makeOfflineKey(lessonId: string, alt = ''): string {
  return `${lessonId}::${alt || ''}`;
}

export function readOfflineIndex(): OfflineEntry[] {
  try {
    const raw = localStorage.getItem(OFFLINE_INDEX_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => x && typeof x.key === 'string') : [];
  } catch {
    return [];
  }
}

export function writeOfflineIndex(list: OfflineEntry[]): void {
  try {
    localStorage.setItem(OFFLINE_INDEX_KEY, JSON.stringify(list));
  } catch {}
}

function revokeBlob(key: string): void {
  const url = blobUrls.get(key);
  if (!url) return;
  blobUrls.delete(key);
  try {
    URL.revokeObjectURL(url);
  } catch {}
}

export function peekBlobUrl(key: string): string | null {
  return blobUrls.get(key) || null;
}

export async function getBlobUrl(key: string, keepKey?: string): Promise<string | null> {
  const existing = blobUrls.get(key);
  if (existing) {
    blobUrls.delete(key);
    blobUrls.set(key, existing);
    return existing;
  }
  if (!hasOfflineStorage()) return null;
  try {
    let blob: Blob | null = null;
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(OFFLINE_CACHE);
      const res = await cache.match(audioCacheKey(key));
      if (res) blob = await res.blob();
    } else {
      const rec = await idbGet<Blob | { data: ArrayBuffer; type?: string }>(audioCacheKey(key));
      if (rec instanceof Blob) blob = rec;
      else if (rec && rec.data instanceof ArrayBuffer) blob = new Blob([rec.data], { type: rec.type || 'audio/mp4' });
    }
    if (!blob) {
      const list = readOfflineIndex();
      if (list.some((x) => x.key === key)) {
        writeOfflineIndex(list.filter((x) => x.key !== key));
      }
      return null;
    }
    const url = URL.createObjectURL(blob);
    while (blobUrls.size >= MAX_BLOBS) {
      const oldest = [...blobUrls.keys()].find((k) => k !== keepKey && k !== key);
      if (!oldest) break;
      revokeBlob(oldest);
    }
    blobUrls.set(key, url);
    return url;
  } catch {
    return null;
  }
}

export async function getOfflineReading(readingKey: string): Promise<Array<{ s: number; h?: number; t: string }> | null> {
  if (!readingKey || !hasOfflineStorage()) return null;
  try {
    let d: { paras?: Array<{ s: number; h?: number; t: string }> } | null = null;
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(OFFLINE_CACHE);
      const res = await cache.match(readingCacheKey(readingKey));
      if (res) d = (await res.json()) as { paras?: Array<{ s: number; h?: number; t: string }> };
    } else {
      const raw = await idbGet<string>(readingCacheKey(readingKey));
      if (raw) d = JSON.parse(raw) as { paras?: Array<{ s: number; h?: number; t: string }> };
    }
    if (!d) return null;
    const list = Array.isArray(d?.paras) ? d.paras.filter((x) => x && typeof x.t === 'string') : [];
    return list.length ? list : null;
  } catch {
    return null;
  }
}

export function getActiveTasks(): Array<{ key: string; pct: number; title: string; bookName: string; teacher: string; alt: string }> {
  return [...activeTasks.values()].map(({ key, pct, title, bookName, teacher, alt }) => ({
    key,
    pct,
    title,
    bookName,
    teacher,
    alt,
  }));
}

export function cancelDownload(key: string): boolean {
  const task = activeTasks.get(key);
  if (!task) return false;
  activeTasks.delete(key);
  task.ctl.abort();
  return true;
}

export async function removeDownload(key: string): Promise<void> {
  cancelDownload(key);
  revokeBlob(key);
  const list = readOfflineIndex();
  const target = list.find((x) => x.key === key);
  const next = list.filter((x) => x.key !== key);
  writeOfflineIndex(next);
  if (!hasOfflineStorage()) return;
  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(OFFLINE_CACHE);
      await cache.delete(audioCacheKey(key));
      if (target?.readingKey && !next.some((x) => x.readingKey === target.readingKey)) {
        await cache.delete(readingCacheKey(target.readingKey));
      }
    } else {
      await idbDel(audioCacheKey(key));
      if (target?.readingKey && !next.some((x) => x.readingKey === target.readingKey)) {
        await idbDel(readingCacheKey(target.readingKey));
      }
    }
  } catch {}
}

export async function clearAllDownloads(): Promise<void> {
  for (const task of activeTasks.values()) {
    task.ctl.abort();
  }
  activeTasks.clear();
  for (const k of [...blobUrls.keys()]) revokeBlob(k);
  writeOfflineIndex([]);
  if (!hasOfflineStorage()) return;
  try {
    if (typeof caches !== 'undefined') await caches.delete(OFFLINE_CACHE);
    else await idbClear();
  } catch {}
}

export async function downloadLesson(opts: DownloadTaskOpts): Promise<OfflineEntry | null> {
  const key = makeOfflineKey(opts.lesson.id, opts.alt);
  if (activeTasks.has(key)) return null;
  if (!hasOfflineStorage()) {
    opts.onError?.('当前环境不支持离线缓存');
    return null;
  }

  const ctl = new AbortController();
  const task: ActiveTask = {
    key,
    pct: 0,
    title: opts.lesson.title,
    bookName: opts.lesson.bookName,
    teacher: opts.lesson.teacher,
    alt: opts.alt,
    ctl,
  };
  activeTasks.set(key, task);

  try {
    const res = await fetch(opts.audioUrl, { mode: 'cors', signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const ct = res.headers.get('content-type') || 'audio/mp4';
    const total = Number(res.headers.get('content-length')) || 0;
    let blob: Blob;

    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;
      let lastReport = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          loaded += value.byteLength;
          const pct = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
          const now = Date.now();
          if (pct !== task.pct && now - lastReport >= 120) {
            task.pct = pct;
            lastReport = now;
            opts.onProgress?.(pct);
          }
        }
      }
      blob = new Blob(chunks as BlobPart[], { type: ct });
    } else {
      blob = await res.blob();
    }

    if (ctl.signal.aborted) return null;

    await storePut(audioCacheKey(key), blob, ct);
    let savedReadingKey: string | null = null;
    if (opts.readingKey && opts.readingUrl) {
      try {
        const rRes = await fetch(opts.readingUrl, { mode: 'cors', signal: ctl.signal });
        if (rRes.ok) {
          const text = await rRes.text();
          const parsed = JSON.parse(text) as { paras?: unknown[] };
          if (Array.isArray(parsed?.paras) && parsed.paras.length) {
            await storePut(readingCacheKey(opts.readingKey), text, 'application/json; charset=utf-8');
            savedReadingKey = opts.readingKey;
          }
        }
      } catch {}
    }

    if (ctl.signal.aborted) {
      await storeDelete(audioCacheKey(key));
      if (savedReadingKey && !readOfflineIndex().some((x) => x.readingKey === savedReadingKey)) {
        await storeDelete(readingCacheKey(savedReadingKey));
      }
      return null;
    }

    revokeBlob(key);
    const entry: OfflineEntry = {
      key,
      lessonId: opts.lesson.id,
      lessonKey: opts.lesson.key,
      alt: opts.alt,
      title: opts.lesson.title,
      bookName: opts.lesson.bookName,
      bookInitial: opts.lesson.bookInitial,
      bookCategory: opts.lesson.bookCategory,
      teacher: opts.lesson.teacher,
      readingKey: savedReadingKey,
      bytes: blob.size,
      at: Date.now(),
    };
    const next = [entry, ...readOfflineIndex().filter((x) => x.key !== key)];
    writeOfflineIndex(next);
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => {});
    }
    activeTasks.delete(key);
    opts.onDone?.(entry);
    return entry;
  } catch (err) {
    activeTasks.delete(key);
    if ((err as Error)?.name === 'AbortError' || ctl.signal.aborted) return null;
    const isForeign =
      !/^https?:\/\/(?:td-audio\.askbible\.me|pub-[a-z0-9]+\.r2\.dev)/i.test(opts.audioUrl) &&
      typeof location !== 'undefined' &&
      !opts.audioUrl.startsWith(location.origin);
    opts.onError?.(isForeign ? '该课为外站直链，暂不支持离线下载' : '下载失败，请检查网络后再试');
    return null;
  }
}

function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function renderDownloadsPage(opts: {
  entries: OfflineEntry[];
  activeTasks: Array<{ key: string; pct: number; title: string; bookName: string; teacher: string; alt: string }>;
  icons: Record<string, string>;
  fmtBytes: (n: number) => string;
  progressLabel: (lessonId: string) => string | null;
  coverHtml: (e: OfflineEntry) => string;
}): string {
  const { entries, activeTasks: tasks, icons, fmtBytes, progressLabel, coverHtml } = opts;
  if (!entries.length && !tasks.length) {
    return `<p class="empty">还没有下载的课程。在课程页或播放页点「下载」，断网也能随时听。</p>`;
  }

  const totalBytes = entries.reduce((sum, e) => sum + (e.bytes || 0), 0);
  let html = `<div class="dl-bar"><span class="meta">已下载 ${entries.length} 课 · 共 ${esc(fmtBytes(totalBytes))}</span>${
    entries.length || tasks.length ? `<button class="note-del" type="button" data-action="dl" data-v="clear">清空全部</button>` : ''
  }</div>`;

  if (tasks.length) {
    html += `<h2 class="section-title">正在下载</h2><div class="card">${tasks
      .map((t) => {
        const title = t.title.startsWith('第') ? `${t.bookName} ${t.title}` : t.title;
        const cap = [t.teacher, t.alt || null, t.pct > 0 ? `${t.pct}%` : '准备中…'].filter(Boolean).join(' · ');
        return (
          `<div class="row-split">` +
          `<div class="row"><div class="lead-icon">${icons.spinner}</div><div class="row-main"><div class="row-title"><span>${esc(title)}</span></div><div class="row-caption">${esc(cap)}</div></div></div>` +
          `<button class="note-del" style="padding:0 16px" type="button" data-action="dl" data-v="cancel|${esc(t.key)}">取消</button>` +
          `</div>`
        );
      })
      .join('')}</div>`;
  }

  if (entries.length) {
    html += `${tasks.length ? `<h2 class="section-title">已离线缓存</h2>` : ''}<div class="card">${entries
      .map((e) => {
        const title = e.title.startsWith('第') ? `${e.bookName} ${e.title}` : e.title;
        const prog = progressLabel(e.lessonId);
        const cap = [e.teacher, e.alt || null, fmtBytes(e.bytes), prog].filter(Boolean).join(' · ');
        return (
          `<div class="row-split">` +
          `<button class="row" type="button" data-action="dl" data-id="${esc(e.lessonKey)}" data-v="play|${esc(e.alt)}">${coverHtml(e)}<div class="row-main"><div class="row-title"><span>${esc(title)}</span></div><div class="row-caption">${esc(cap)}</div></div></button>` +
          `<button class="note-del" style="padding:0 16px" type="button" data-action="dl" data-v="rm|${esc(e.key)}" aria-label="删除离线缓存">删除</button>` +
          `</div>`
        );
      })
      .join('')}</div>`;
  }

  return html;
}

export async function handleDownloadAction(opts: {
  v: string;
  lesson: (DownloadTaskOpts['lesson'] & { audioUrl?: string }) | null;
  alt: string;
  audioUrl: string;
  readingKey: string | null;
  readingUrl: string | null;
  activeMap: Map<string, number>;
  toast: (m: string) => void;
  render: () => void;
  playLesson: (l: NonNullable<typeof opts.lesson>, alt: string) => void;
}): Promise<void> {
  const cut = opts.v.indexOf('|');
  const op = cut >= 0 ? opts.v.slice(0, cut) : opts.v;
  const arg = cut >= 0 ? opts.v.slice(cut + 1) : '';

  if (op === 'add') {
    const l = opts.lesson;
    if (!l?.audioUrl) return;
    const k = makeOfflineKey(l.id, opts.alt);
    if (opts.activeMap.has(k)) return;
    opts.activeMap.set(k, 0);
    opts.render();
    await downloadLesson({
      lesson: l,
      alt: opts.alt,
      audioUrl: opts.audioUrl,
      readingKey: opts.readingKey,
      readingUrl: opts.readingUrl,
      onProgress: (pct) => {
        opts.activeMap.set(k, pct);
        opts.render();
      },
      onDone: () => {
        opts.activeMap.delete(k);
        opts.toast('已下载，离线也能听');
        opts.render();
      },
      onError: (msg) => {
        opts.activeMap.delete(k);
        opts.toast(msg);
        opts.render();
      },
    });
    return;
  }

  if (op === 'cancel') {
    opts.activeMap.delete(arg);
    cancelDownload(arg);
    opts.render();
    return;
  }

  if (op === 'rm') {
    if (!arg || !confirm('移除这课的离线缓存？')) return;
    await removeDownload(arg);
    opts.toast('已移除离线缓存');
    opts.render();
    return;
  }

  if (op === 'clear') {
    if (!confirm('确定清空所有离线下载的课程？')) return;
    opts.activeMap.clear();
    await clearAllDownloads();
    opts.toast('已清空全部离线缓存');
    opts.render();
    return;
  }

  if (op === 'play' && opts.lesson) {
    opts.playLesson(opts.lesson, arg);
  }
}

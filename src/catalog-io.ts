// 目录数据 I/O 层：IndexedDB 持久缓存（断网秒开）+ 带 SHA-256 校验的远程 JSON 拉取。
// 从 catalog.ts 拆出（pre-commit 单文件 800 行上限），仅目录加载层使用。

import { appAssetPath } from './endpoints.ts';

const IDB_NAME = 'tingdao-v2-cache';
const IDB_STORE = 'blobs';

export async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

export async function idbRead<T>(key: string): Promise<{ sha256: string; data: T } | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbReadRaw(key: string): Promise<{ sha256: string; raw: string } | null> {
  return idbRead<never>(key) as unknown as Promise<{ sha256: string; raw: string } | null>;
}

export async function idbWriteRaw(key: string, sha256: string, raw: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ sha256, raw }, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function idbWrite<T>(key: string, sha256: string, data: T): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ sha256, data }, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function timeoutSig(ms: number): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined;
}

export async function decodeAndVerifyBuf<T>(buf: ArrayBuffer, expectedSha?: string, relUrl = ''): Promise<{ sha256: string; raw: string; data: T }> {
  let actualSha = expectedSha || '';
  if (typeof crypto?.subtle?.digest === 'function') {
    actualSha = await sha256Hex(buf);
    if (expectedSha && actualSha.toLowerCase() !== expectedSha.toLowerCase()) {
      throw new Error(`${relUrl} SHA-256 校验不匹配`);
    }
  }
  const raw = new TextDecoder().decode(buf);
  return { sha256: actualSha, raw, data: JSON.parse(raw) as T };
}

export async function fetchVerifiedJson<T>(relUrl: string, expectedSha?: string, forceFresh = false): Promise<{ sha256: string; raw: string; data: T }> {
  const q = forceFresh ? `?fresh=${Date.now()}` : expectedSha ? `?h=${expectedSha.slice(0, 12)}` : '';
  const res = await fetch(appAssetPath(`/data/v2/${relUrl}${q}`), {
    cache: forceFresh ? 'no-cache' : 'default',
    signal: timeoutSig(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return decodeAndVerifyBuf<T>(await res.arrayBuffer(), expectedSha, relUrl);
}

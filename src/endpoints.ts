// 抗封多源路由与同源边缘 API 解析
// 静态媒体（audio / media）支持候选域自动故障转移；云同步 API 默认优先走本站同源 /api/，本地开发或静态预览自动回退至 td-sync.askbible.me。
// 注意（2026-12-23 实测）：td-sync.askbible.me 在公共解析器上查不到（NXDOMAIN），这个备用地址目前连不上，等于没有备用；
// 活着的独立后端是 tingdao-sync.joshlabs.app（/api/health 实测 200）。换不换过去牵涉同步与登录走哪一处部署，待 JOSHUA 决定（docs/OPEN-ITEMS.md O-247），这里先只标注不改值。

import { getNativeEndpoints } from './native-bridge.ts';

const ENDPOINT_HOST_KEY = 'tingdao-endpoint-host-v1';
const ENDPOINT_LIST_KEY = 'tingdao-endpoint-list-v1';
const ENDPOINT_CHECKED_KEY = 'tingdao-endpoint-checked-v1';
const ENDPOINT_PROBE = 'healthz.txt';
const ENDPOINT_TTL_MS = 12 * 3600_000;

const BUILTIN_MEDIA: Record<'audio' | 'media', string[]> = {
  audio: ['https://td-audio.askbible.me/', 'https://pub-ff971db7f0c74afb880d1d2737868c3b.r2.dev/'],
  media: ['https://td-media.askbible.me/', 'https://pub-50301db842e946c68ba1a93f46a1fbe7.r2.dev/'],
};

const API_FALLBACK = 'https://td-sync.askbible.me/api/';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function writeJson(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

const withSlash = (s: unknown): string => {
  const t = String(s || '').trim();
  return t ? t.replace(/\/*$/, '/') : '';
};

function defaultApiBase(): string {
  const nativeApi = getNativeEndpoints()?.api;
  if (nativeApi) return withSlash(nativeApi);
  if (typeof location === 'undefined') return API_FALLBACK;
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return API_FALLBACK;
  const host = location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return API_FALLBACK;
  return '/api/';
}

export const ENDPOINTS: { audio: string; media: string; api: string } = (() => {
  const cached = readJson<Record<string, string>>(ENDPOINT_HOST_KEY, {});
  const nat = getNativeEndpoints();
  return {
    audio: withSlash(cached.audio || nat?.audio) || BUILTIN_MEDIA.audio[0],
    media: withSlash(cached.media || nat?.media) || BUILTIN_MEDIA.media[0],
    api: withSlash(cached.api || nat?.api) || defaultApiBase(),
  };
})();

export function appAssetPath(relPath: string): string {
  const clean = relPath.startsWith('/') ? relPath : `/${relPath}`;
  return clean;
}

export function absAudio(url: string | null | undefined): string {
  const s = String(url || '').trim();
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s : ENDPOINTS.audio + s.replace(/^\/+/, '');
}

/** 课程主音频：重配后文件名不变、CDN 和浏览器缓存 30 天，靠 tsv 换 ?v= 才会取到新音频（与文字版同一个版本号）。 */
export function lessonAudio(lesson: { audioUrl?: string; tsv?: string }): string {
  const url = absAudio(lesson.audioUrl);
  if (!lesson.tsv || !url.startsWith(ENDPOINTS.audio) || url.includes('?')) return url;
  return `${url}?v=${lesson.tsv.replace(/[^\w-]/g, '-')}`;
}

export function absMedia(url: string | null | undefined): string {
  const s = String(url || '').trim();
  if (!s) return '';
  const av = /^avatars\/([a-z0-9-]+)-v3\.webp$/i.exec(s);
  if (av) return appAssetPath(`/avatars/${av[1].toLowerCase()}-sm.webp`);
  if (s === 'covers/album-5a74365c42.jpg') return appAssetPath('/app/covers/album-5a74365c42-640.webp');
  return /^https?:\/\//i.test(s) ? s : ENDPOINTS.media + s.replace(/^\/+/, '');
}

async function probeMediaHost(host: string): Promise<boolean> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 5000);
  try {
    const res = await fetch(host + ENDPOINT_PROBE, { method: 'HEAD', cache: 'no-store', signal: ctl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function probeApiBase(base: string): Promise<boolean> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const res = await fetch(`${base.replace(/\/+$/, '')}/health`, { cache: 'no-store', signal: ctl.signal });
    if (!res.ok) return false;
    const j = await res.json();
    return Boolean(j?.ok);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function refreshEndpoints(force = false): Promise<boolean> {
  const prevAudio = ENDPOINTS.audio;
  const saved = readJson<Record<string, string>>(ENDPOINT_HOST_KEY, {});
  const checkedAt = readJson<number>(ENDPOINT_CHECKED_KEY, 0);
  if (!force && saved.audio && saved.media && saved.api && Date.now() - checkedAt < ENDPOINT_TTL_MS) {
    return false;
  }
  const remoteLists = readJson<Record<string, string[]>>(ENDPOINT_LIST_KEY, {});

  await Promise.all([
    ...(['audio', 'media'] as const).map(async (role) => {
      const candidates = [...new Set([...(remoteLists[role] || []), ...BUILTIN_MEDIA[role]].map(withSlash).filter(Boolean))];
      const idx = (await Promise.all(candidates.map(probeMediaHost))).indexOf(true);
      if (idx >= 0) saved[role] = ENDPOINTS[role] = candidates[idx];
    }),
    (async () => {
      const nativeApi = withSlash(getNativeEndpoints()?.api);
      const baseList = defaultApiBase() === '/api/' ? ['/api/', API_FALLBACK] : [API_FALLBACK];
      const apiCandidates = [...new Set([...(remoteLists.sync || []), nativeApi, ...baseList].map(withSlash).filter(Boolean))];
      for (const cand of apiCandidates) {
        if (await probeApiBase(cand)) {
          saved.api = ENDPOINTS.api = cand;
          break;
        }
      }
    })(),
  ]);
  writeJson(ENDPOINT_HOST_KEY, saved);
  writeJson(ENDPOINT_CHECKED_KEY, Date.now());

  try {
    const epUrl =
      typeof location !== 'undefined' && location.protocol !== 'http:' && location.protocol !== 'https:'
        ? `${ENDPOINTS.media}endpoints.json`
        : appAssetPath('/endpoints.json');
    const res = await fetch(epUrl, { cache: 'no-cache' });
    if (res.ok) {
      const roles = (await res.json())?.roles || {};
      const nextList: Record<string, string[]> = {};
      for (const role of ['audio', 'media', 'sync'] as const) {
        if (Array.isArray(roles[role]?.candidates) && roles[role].candidates.length) {
          nextList[role] = roles[role].candidates.map(withSlash);
        }
      }
      if (Object.keys(nextList).length) writeJson(ENDPOINT_LIST_KEY, nextList);
    }
  } catch {}

  return ENDPOINTS.audio !== prevAudio;
}

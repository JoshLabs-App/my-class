// 听到（Tingdao）五端原生轻壳统一双向桥接层（Web / iOS / Android / macOS / Windows）

export interface NativeEndpoints {
  audio?: string;
  media?: string;
  api?: string;
}

export interface NativeAuthSession {
  token: string;
  user: { id: string; email: string | null; nick: string | null; createdAt: number };
}

export interface NativeMediaStatePayload {
  playing: boolean;
  title: string;
  artist: string;
  position: number;
  duration: number;
  rate: number;
}

export interface TingdaoNativeHost {
  platform?: 'ios' | 'android' | 'macos' | 'windows' | string;
  hostProtocol?: number;
  shellProtocolVersion?: number;
  packStore?: boolean;
  capabilities?: string[];
  bundleId?: string;
  /** 原生 App 版本与构建号（iOS 2.1.1 起由外壳提供） */
  appVersion?: string;
  appBuild?: string;
  channel?: 'stable' | 'preview' | string;
  endpoints?: NativeEndpoints;
  checkPackUpdate?: (manual?: boolean) => void;
  bootHealthy?: () => void;
  bootFailed?: (reason: string) => void;
  getChannel?: () => string;
  setChannel?: (channel: 'stable' | 'preview') => void;
  haptic?: (kind?: string) => void;
  shareText?: (text: string) => void;
  shareImage?: (dataUrl: string, filename?: string) => void;
  syncMediaState?: (json: string) => void;
  setTheme?: (dark: boolean, mode?: 'system' | 'light' | 'dark') => void;
  getSession?: () => string | NativeAuthSession | null;
  setSession?: (sessionJson: string) => void;
  clearSession?: () => void;
  openExternal?: (url: string) => void;
}

interface WinWithNative extends Window {
  __TINGDAO_NATIVE__?: TingdaoNativeHost;
  TingdaoAndroid?: Record<string, (...args: unknown[]) => unknown>;
  webkit?: { messageHandlers?: { tingdao?: { postMessage: (msg: unknown) => void } } };
}

function win(): WinWithNative | null {
  return typeof window !== 'undefined' ? (window as unknown as WinWithNative) : null;
}

function postWebkit(type: string, payload?: Record<string, unknown>): boolean {
  const wk = win()?.webkit?.messageHandlers?.tingdao;
  if (!wk) return false;
  try {
    wk.postMessage({ type, ...(payload || {}) });
    return true;
  } catch {
    return false;
  }
}

function callAndroid(method: string, ...args: unknown[]): { hit: boolean; value?: unknown } {
  const andr = win()?.TingdaoAndroid;
  const fn = andr?.[method];
  if (typeof fn !== 'function') return { hit: false };
  try {
    return { hit: true, value: fn.apply(andr, args) };
  } catch {
    return { hit: false };
  }
}

export function getNativeHost(): TingdaoNativeHost | null {
  const w = win();
  if (w?.__TINGDAO_NATIVE__) return w.__TINGDAO_NATIVE__;
  if (w?.TingdaoAndroid) {
    return { platform: 'android', packStore: true, hostProtocol: 1, shellProtocolVersion: 1 };
  }
  return null;
}

export function isNativeShell(): boolean {
  const w = win();
  if (!w) return false;
  if (w.__TINGDAO_NATIVE__?.packStore || w.TingdaoAndroid || w.webkit?.messageHandlers?.tingdao) return true;
  return typeof document !== 'undefined' && document.documentElement.dataset.nativeShell === '1';
}

export function notifyBootHealthy(): void {
  const h = win()?.__TINGDAO_NATIVE__;
  if (h?.bootHealthy) {
    try { h.bootHealthy(); return; } catch {}
  }
  if (callAndroid('bootHealthy').hit) return;
  postWebkit('bootHealthy');
}

export function notifyBootFailed(reason: string): void {
  const clean = String(reason || 'boot_error').slice(0, 200);
  const h = win()?.__TINGDAO_NATIVE__;
  if (h?.bootFailed) {
    try { h.bootFailed(clean); return; } catch {}
  }
  if (callAndroid('bootFailed', clean).hit) return;
  postWebkit('bootFailed', { reason: clean });
}

export function triggerNativePackCheck(manual = false): boolean {
  const h = win()?.__TINGDAO_NATIVE__;
  if (h?.checkPackUpdate) {
    try { h.checkPackUpdate(Boolean(manual)); return true; } catch {}
  }
  if (callAndroid('checkPackUpdate', Boolean(manual)).hit) return true;
  return postWebkit('checkPackUpdate', { manual: Boolean(manual) });
}

export function getPackChannel(): 'stable' | 'preview' {
  const h = win()?.__TINGDAO_NATIVE__;
  try {
    const raw = h?.getChannel ? h.getChannel() : h?.channel;
    if (raw === 'preview') return 'preview';
  } catch {}
  const a = callAndroid('getChannel');
  if (a.hit && a.value === 'preview') return 'preview';
  return 'stable';
}

export function setPackChannel(channel: 'stable' | 'preview'): void {
  const h = win()?.__TINGDAO_NATIVE__;
  if (h) h.channel = channel;
  if (h?.setChannel) {
    try { h.setChannel(channel); return; } catch {}
  }
  if (callAndroid('setChannel', channel).hit) return;
  postWebkit('setChannel', { channel });
}

export function triggerHaptic(kind: 'light' | 'heavy' = 'light'): void {
  const h = win()?.__TINGDAO_NATIVE__;
  if (h?.haptic) {
    try { h.haptic(kind); return; } catch {}
  }
  if (callAndroid('haptic', kind).hit) return;
  postWebkit('haptic', { kind });
}

export function shareViaNative(text: string): boolean {
  const h = win()?.__TINGDAO_NATIVE__;
  if (h?.shareText) {
    try { h.shareText(text); return true; } catch {}
  }
  if (callAndroid('shareText', text).hit) return true;
  return postWebkit('shareText', { text });
}

export function shareImageViaNative(dataUrl: string, filename = 'tingdao-share.png'): boolean {
  const h = win()?.__TINGDAO_NATIVE__;
  if (h?.shareImage) {
    try { h.shareImage(dataUrl, filename); return true; } catch {}
  }
  if (callAndroid('shareImage', dataUrl, filename).hit) return true;
  if (h?.platform === 'ios' || h?.platform === 'macos') {
    return postWebkit('shareImage', { dataUrl, filename });
  }
  return false;
}

export function syncNativeMediaState(payload: NativeMediaStatePayload): void {
  const h = win()?.__TINGDAO_NATIVE__;
  const json = JSON.stringify(payload);
  if (h?.syncMediaState) {
    try { h.syncMediaState(json); return; } catch {}
  }
  callAndroid('syncMediaState', json);
}

export function syncNativeTheme(dark: boolean, mode: 'system' | 'light' | 'dark' = dark ? 'dark' : 'light'): void {
  const h = win()?.__TINGDAO_NATIVE__;
  if (h?.setTheme) {
    try { h.setTheme(Boolean(dark), mode); return; } catch {}
  }
  if (callAndroid('setThemeMode', mode).hit) return;
  if (callAndroid('setTheme', Boolean(dark)).hit) return;
  postWebkit('setTheme', { dark: Boolean(dark), mode });
}

export function getNativeEndpoints(): NativeEndpoints | null {
  return win()?.__TINGDAO_NATIVE__?.endpoints || null;
}

export function hasNativeSessionBridge(): boolean {
  const w = win();
  return Boolean(w?.__TINGDAO_NATIVE__?.getSession || w?.TingdaoAndroid?.getSession);
}

export function getNativeSession(): NativeAuthSession | null {
  const h = win()?.__TINGDAO_NATIVE__;
  try {
    const raw = h?.getSession ? h.getSession() : callAndroid('getSession').value;
    if (!raw) return null;
    const obj = typeof raw === 'string' ? (JSON.parse(raw) as NativeAuthSession) : (raw as NativeAuthSession);
    if (obj && typeof obj.token === 'string' && obj.token && obj.user?.id) return obj;
  } catch {}
  return null;
}

export function setNativeSession(sess: NativeAuthSession): void {
  const raw = JSON.stringify(sess);
  const h = win()?.__TINGDAO_NATIVE__;
  if (h?.setSession) {
    try { h.setSession(raw); return; } catch {}
  }
  if (callAndroid('setSession', raw).hit) return;
  postWebkit('setSession', { sessionJson: raw });
}

export function clearNativeSession(): void {
  const h = win()?.__TINGDAO_NATIVE__;
  if (h?.clearSession) {
    try { h.clearSession(); return; } catch {}
  }
  if (callAndroid('clearSession').hit) return;
  postWebkit('clearSession');
}

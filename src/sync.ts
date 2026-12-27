// 零外部 SDK 的同源云同步、认证与听友互动客户端（对接 Cloudflare D1 tingdao-sync）
// 彻底移除 300KB 的 esm.sh/@supabase/supabase-js 运行时依赖。

import { ENDPOINTS, appAssetPath } from './endpoints.ts';
import { clearNativeSession, getNativeSession, hasNativeSessionBridge, isNativeShell, setNativeSession } from './native-bridge.ts';
import { SYNC_CURSOR_KEY, readLocal, writeLocal, type StudyStore } from './store.ts';
import { applyTheologyRemote, clearTheologyDirty, theologySyncPayload, type TheologySyncItem } from './theology-progress.ts';

const SESSION_KEY = 'tingdao-v2-session';
const DEVICE_KEY = 'tingdao-device-id';
const VAPID_PUBLIC_KEY = 'BPWHEBXd9R5pVaGv22zv5RsVATH5FgrgyS7V9TN3yeXc10n6gQcuCk-DDqVhsUOt01PO_A4pdKuqIqX51Sw9SIQ';

export interface AuthUser {
  id: string;
  email: string | null;
  nick: string | null;
  createdAt: number;
}

interface StoredSession {
  token: string;
  user: AuthUser;
  /** 会话来自根域通行证（sync.askbible.me）才为 true；听到自己邮件登录发的本地会话通行证不认识，不能拿它去问通行证（D-363） */
  sso?: boolean;
}

function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return 'web-anon';
  }
}

export class SyncClient {
  session: StoredSession | null = SyncClient.readInitialSession();
  syncing = false;
  lastSync: number | null = null;
  error = '';
  likes = new Set<string>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  onUserChange: ((user: AuthUser | null, isNew?: boolean) => void) | null = null;
  onError: ((msg: string) => void) | null = null;
  onStateUpdated: (() => void) | null = null;

  private static isDifferentAccount(prev: StoredSession | null, next: StoredSession): boolean {
    if (!prev?.user) return true;
    if (prev.user.id !== next.user.id) return true;
    if (prev.user.email && next.user.email && prev.user.email !== next.user.email) return true;
    return false;
  }

  private static readInitialSession(): StoredSession | null {
    const cached = readLocal<StoredSession | null>(SESSION_KEY, null);
    if (hasNativeSessionBridge()) {
      const nativeSess = getNativeSession();
      if (nativeSess) {
        if (SyncClient.isDifferentAccount(cached, nativeSess)) {
          writeLocal(SYNC_CURSOR_KEY, 0);
        }
        writeLocal(SESSION_KEY, nativeSess);
        return nativeSess;
      }
      try {
        localStorage.removeItem(SESSION_KEY);
        localStorage.removeItem(SYNC_CURSOR_KEY);
      } catch {}
      return null;
    }
    return cached;
  }

  syncFromNativeSession(): boolean {
    if (!hasNativeSessionBridge()) return false;
    const next = getNativeSession();
    const curTok = this.session?.token || null;
    const nextTok = next?.token || null;
    if (curTok === nextTok) return false;
    if (!next) {
      this.clearSession();
      return true;
    }
    if (SyncClient.isDifferentAccount(this.session, next)) {
      writeLocal(SYNC_CURSOR_KEY, 0);
    }
    this.saveSession(next, false);
    return true;
  }

  get user(): AuthUser | null {
    return this.session?.user || null;
  }

  private apiUrl(path: string): string {
    const base = ENDPOINTS.api.replace(/\/+$/, '');
    const rel = path.startsWith('/') ? path : `/${path}`;
    return `${base}${rel}`;
  }

  private async req<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth && this.session?.token) headers.Authorization = `Bearer ${this.session.token}`;
    const res = await fetch(this.apiUrl(path), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && auth && this.session) {
      this.clearSession();
    }
    if (!res.ok) {
      throw new Error(data?.error || `请求失败 (${res.status})`);
    }
    return data as T;
  }

  private saveSession(sess: StoredSession, isNew = false): void {
    this.session = sess;
    writeLocal(SESSION_KEY, sess);
    setNativeSession(sess);
    this.onUserChange?.(sess.user, isNew);
  }

  private clearSession(): void {
    this.session = null;
    try {
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SYNC_CURSOR_KEY);
    } catch {}
    clearNativeSession();
    this.likes.clear();
    this.onUserChange?.(null, false);
  }

  async sendEmailCode(email: string): Promise<{ pendingId?: string; pick?: number }> {
    return this.req('POST', '/auth/send-code', { email, platform: 'web', link: true, back: isNativeShell() }, false);
  }

  /** 邮件确认登录：问一次；'pending' 继续等（含断网与服务器出错），'expired' 停止。守护在 email-login.ts */
  async pollEmailLink(pendingId: string): Promise<'ok' | 'pending' | 'expired'> {
    const res = await fetch(this.apiUrl('/auth/verify-code'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pendingId, deviceId: getDeviceId(), platform: 'web' }),
    }).catch(() => null);
    if (!res || res.status === 409 || res.status >= 500) return 'pending';
    if (!res.ok) return 'expired';
    const data = await res.json().catch(() => null);
    if (!data?.token) return 'pending';
    writeLocal(SYNC_CURSOR_KEY, 0);
    this.saveSession({ token: data.token, user: data.user }, Boolean(data.isNewUser));
    return 'ok';
  }

  async verifyEmailCode(email: string, code: string): Promise<void> {
    const res = await this.req<{ token: string; user: AuthUser; isNewUser?: boolean }>(
      'POST',
      '/auth/verify-code',
      { email, code, deviceId: getDeviceId(), platform: 'web' },
      false,
    );
    writeLocal(SYNC_CURSOR_KEY, 0);
    this.saveSession({ token: res.token, user: res.user }, Boolean(res.isNewUser));
  }

  async signOut(): Promise<void> {
    const prevToken = this.session?.token || '';
    try {
      await this.req('POST', '/auth/logout', {});
    } catch {}
    try {
      await fetch('https://sync.askbible.me/v1/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: prevToken ? { Authorization: `Bearer ${prevToken}` } : {},
      });
    } catch {}
    this.clearSession();
  }

  /** 与 AskBible / 看到 / 查到 / 诗歌共享根域 SSO Cookie 及 #sso= 单次免登票据；handedTicket 是寻到定向交回来的那张 */
  async syncPassportSso(handedTicket = ''): Promise<void> {
    if (typeof window === 'undefined' || !window.location) return;
    const PASSPORT = 'https://sync.askbible.me';
    let ticket = handedTicket;
    try {
      const hp = new URLSearchParams((location.hash || '').replace(/^#/, ''));
      const ht = hp.get('sso') || '';
      if (ht) {
        hp.delete('sso');
        const nh = hp.toString();
        history.replaceState(null, '', `${location.pathname}${location.search}${nh ? `#${nh}` : ''}`);
        if (/^[a-f0-9]{64}$/i.test(ht)) ticket = ht.toLowerCase();
      } else if ((location.search || '').includes('sso=')) {
        const sp = new URLSearchParams(location.search);
        const st = sp.get('sso') || '';
        sp.delete('sso');
        const ns = sp.toString();
        history.replaceState(null, '', `${location.pathname}${ns ? `?${ns}` : ''}${location.hash}`);
        if (/^[a-f0-9]{64}$/i.test(st)) ticket = st.toLowerCase();
      }
    } catch {}

    try {
      let ssoToken = '';
      let ssoEmail = '';
      let ssoName = '';
      let ssoId = '';
      if (ticket) {
        const ex = await fetch(`${PASSPORT}/v1/auth/sso/exchange`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ ticket, deviceId: getDeviceId(), platform: 'tingdao-web' }),
        });
        if (ex.ok) {
          const j = await ex.json().catch(() => null);
          if (j?.ok && j.sessionToken && j.user?.email) {
            ssoToken = j.sessionToken;
            ssoEmail = j.user.email;
            ssoName = j.user.name || '';
            ssoId = j.user.id || '';
          }
        }
      }
      if (!ssoToken) {
        const headers: Record<string, string> = { Accept: 'application/json' };
        // 只把通行证自己发的会话递过去；听到本地会话通行证查不到，会回 revoked（D-363）
        if (this.session?.sso && this.session.token) headers.Authorization = `Bearer ${this.session.token}`;
        const res = await fetch(`${PASSPORT}/v1/auth/sso`, {
          method: 'GET',
          credentials: 'include',
          headers,
          cache: 'no-store',
        });
        if (!res.ok) return;
        const j = await res.json().catch(() => null);
        if (!j?.ok) return;
        if (!j.signedIn) {
          // 只有通行证发的会话被吊销才跟着退出；本地邮件登录的会话由听到同步后端自己判 401（D-363）
          if (j.revoked === true && this.session?.sso) this.clearSession();
          return;
        }
        ssoToken = j.sessionToken || '';
        ssoEmail = j.user?.email || '';
        ssoName = j.user?.name || '';
        ssoId = j.user?.id || '';
      }
      if (ssoToken && ssoEmail && this.session?.token !== ssoToken) {
        writeLocal(SYNC_CURSOR_KEY, 0);
        this.saveSession(
          {
            token: ssoToken,
            user: {
              id: ssoId || ssoEmail,
              email: ssoEmail,
              nick: this.session?.user?.nick || ssoName || null,
              createdAt: Date.now(),
            },
            sso: true,
          },
          false,
        );
      }
    } catch {}
  }

  async deleteAccount(): Promise<void> {
    await this.req('DELETE', '/account');
    this.clearSession();
  }

  scheduleSync(store: StudyStore): void {
    if (!this.session) return;
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      void this.syncNow(store);
    }, 3500);
  }

  async syncNow(store: StudyStore): Promise<void> {
    if (!this.session || this.syncing) return;
    this.syncing = true;
    this.error = '';
    this.onStateUpdated?.();
    try {
      const cursor = readLocal<number>(SYNC_CURSOR_KEY, 0);
      const fullPush = cursor === 0;
      const delta = store.buildSyncPayload(fullPush);
      const theology = theologySyncPayload(fullPush);
      const res = await this.req<{
        serverTime: number;
        nick: string | null;
        likes: string[];
        progress: Array<{ lessonId: string; position: number; duration: number; finished: boolean; lastPlayed: number }>;
        favorites: Array<{ lessonId: string; t?: number | null; removed: boolean; at: number }>;
        marks: Array<{ lessonId: string; key: string; s: number; i: number; q: string; removed: boolean; at: number }>;
        notes: Array<{ id: string; lessonId: string; time: number; text: string; created: number; deleted?: number | null }>;
        theology?: TheologySyncItem[];
      }>('POST', '/sync', { since: cursor, ...delta, theology });

      store.clearDirty();
      store.applySyncResponse(res);
      clearTheologyDirty(theology);
      applyTheologyRemote(res.theology);
      if (res.nick && this.session) {
        this.session.user.nick = res.nick;
        writeLocal(SESSION_KEY, this.session);
      }
      this.likes = new Set(res.likes || []);
      // 回退 10 秒安全窗口避免时钟细微偏差漏拉
      writeLocal(SYNC_CURSOR_KEY, Math.max(1, (res.serverTime || Date.now()) - 10_000));
      this.lastSync = Date.now();
    } catch (err) {
      console.warn('[sync] 增量同步暂缓', err);
      this.error = '同步暂未完成，联网后将自动续传';
    } finally {
      this.syncing = false;
      this.onStateUpdated?.();
    }
  }

  async checkTakenNames(names: string[]): Promise<string[]> {
    const res = await this.req<{ taken: string[] }>('POST', '/nick/check', { names }, false);
    return res.taken || [];
  }

  async setNick(nick: string): Promise<string> {
    const res = await this.req<{ nick: string }>('POST', '/nick', { nick });
    if (this.session) {
      this.session.user.nick = res.nick;
      writeLocal(SESSION_KEY, this.session);
    }
    return res.nick;
  }

  async fetchHomeFeed() {
    return this.req<{
      events: Array<{ kind: string; lesson_id: string | null; s: number | null; q: string | null; who: string | null; at: number }>;
      topLikes: Array<{ lesson_id: string; likes: number }>;
      hot: Array<{ lesson_id: string; plays: number; liked: number }>;
    }>('GET', '/home-feed', undefined, false);
  }

  async fetchActivity(limit = 40) {
    const res = await this.req<{ events: Array<{ kind: string; lesson_id: string | null; s: number | null; q: string | null; who: string | null; at: number }> }>(
      'GET',
      `/activity?limit=${limit}`,
      undefined,
      false,
    );
    return res.events || [];
  }

  async recordPlay(lessonId: string): Promise<void> {
    await this.req('POST', '/play', { lessonId }, false);
  }

  async recordVisit(): Promise<void> {
    const today = new Date().toISOString().slice(0, 10);
    if (localStorage.getItem('visitDay') === today) return;
    await this.req('POST', '/visit', { device: getDeviceId(), platform: 'web' }, false);
    localStorage.setItem('visitDay', today);
  }

  async setLike(lessonId: string, on: boolean): Promise<number> {
    const res = await this.req<{ likes: number }>('POST', '/like', { lessonId, on });
    return res.likes;
  }

  async fetchHot(days = 30) {
    const res = await this.req<{ rows: Array<{ lesson_id: string; plays: number; likes: number; favs: number }> }>(
      'GET',
      `/stats/hot?days=${days}`,
      undefined,
      false,
    );
    return res.rows || [];
  }

  async fetchTopLikes(limit = 10, days = 7) {
    const res = await this.req<{ rows: Array<{ lesson_id: string; likes: number }> }>(
      'GET',
      `/stats/top-likes?limit=${limit}&days=${days}`,
      undefined,
      false,
    );
    return res.rows || [];
  }

  async fetchLessonStats(ids: string[]) {
    const res = await this.req<{ rows: Array<{ lesson_id: string; likes: number; favs: number }> }>(
      'POST',
      '/stats/lessons',
      { ids },
      false,
    );
    return res.rows || [];
  }

  async fetchTopicClicks() {
    const res = await this.req<{ rows: Array<{ word: string; clicks: number }> }>('GET', '/topics', undefined, false);
    return res.rows || [];
  }

  async addTopicClick(word: string): Promise<void> {
    await this.req('POST', '/topics/click', { word }, false);
  }

  async fetchTranscriptEdits(lessonId: string) {
    const res = await this.req<{ edits: Array<{ id: number; s: number; body: string; version: number; editor_name: string }> }>(
      'GET',
      `/transcript-edits?lessonId=${encodeURIComponent(lessonId)}`,
      undefined,
      false,
    );
    const map = new Map<number, { id: number; s: number; body: string; version: number; editor_name: string }>();
    for (const r of res.edits || []) map.set(Math.round(Number(r.s) * 10), r);
    return map;
  }

  async submitTranscriptEdit(payload: { lessonId: string; key: string; s: number; was: string; body: string; name: string }) {
    await this.req('POST', '/transcript-edits', { ...payload, platform: 'web' });
  }

  async submitSpotReport(payload: { lessonId: string; kind: string; note: string; at: number; tkey: string | null; segS: number | null; quote: string }) {
    await this.req('POST', '/feedback', { ...payload, platform: 'web' }, Boolean(this.session));
  }

  async fetchAdminStats() {
    if (!this.session) return null;
    const res = await this.req<{ stats: Record<string, number> | null }>('GET', '/admin/stats');
    return res.stats || null;
  }

  // ── Web Push 提醒管理 ────────────────────────────────────────────────────────
  async pushStatus(): Promise<'on' | 'off' | 'denied' | 'need-install' | 'unsupported'> {
    if (isNativeShell()) return 'unsupported';
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      return isIOS && !standalone ? 'need-install' : 'unsupported';
    }
    if (Notification.permission === 'denied') return 'denied';
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return sub ? 'on' : 'off';
  }

  private b64ToBytes(b64: string): Uint8Array {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
  }

  private bufToB64Url(buf: ArrayBuffer | null): string {
    if (!buf) return '';
    let bin = '';
    for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  private postPushSub(sub: PushSubscription): Promise<unknown> {
    return this.req(
      'POST',
      '/push/subscribe',
      {
        endpoint: sub.endpoint,
        p256dh: this.bufToB64Url(sub.getKey('p256dh')),
        auth: this.bufToB64Url(sub.getKey('auth')),
        tzOffset: -new Date().getTimezoneOffset(),
      },
      false,
    );
  }

  async enablePush(): Promise<void> {
    const st = await this.pushStatus();
    if (st === 'need-install' || st === 'unsupported' || st === 'denied') throw new Error(st);
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('denied');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: this.b64ToBytes(VAPID_PUBLIC_KEY),
      });
    }
    await this.postPushSub(sub);
  }

  async disablePush(): Promise<void> {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    await this.req('POST', '/push/unsubscribe', { endpoint }, false).catch(() => {});
  }

  async refreshPushIfEnabled(): Promise<void> {
    try {
      if ((await this.pushStatus()) !== 'on') return;
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) await this.postPushSub(sub);
    } catch {}
  }
}

// 听友随机起名器（按需懒加载，不占首屏 48KB 预算）
export async function generateNicknames(count: number, checkTaken: (xs: string[]) => Promise<string[]>, avoid: string[] = []): Promise<string[]> {
  const m = await import(/* @vite-ignore */ '/app/ai-connect.js?v=__SHARE_V__');
  return m.generateNicknames(appAssetPath('/data/nickname-words.json'), count, checkTaken, avoid);
}

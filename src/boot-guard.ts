// 听到（Tingdao）前端首屏健康上报与懒分包 404 自愈守卫（对齐不死壳 6 秒看门狗）

import { notifyBootFailed, notifyBootHealthy } from './native-bridge.ts';

const CHUNK_RECOVER_KEY = 'tingdao-chunk-recover-v1';
const RECOVER_WINDOW_MS = 60_000;
const MAX_AUTO_RELOADS = 2;

let installed = false;
let healthySent = false;
let failedSent = false;

function isChunkLoadError(msg: string): boolean {
  const s = msg.toLowerCase();
  return (
    s.includes('dynamically imported module') ||
    s.includes('importing a module script failed') ||
    s.includes('loading chunk') ||
    s.includes('failed to fetch') ||
    s.includes('load failed')
  );
}

function readRecoverTimestamps(now: number): number[] {
  try {
    const raw = sessionStorage.getItem(CHUNK_RECOVER_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter((t): t is number => typeof t === 'number' && now - t < RECOVER_WINDOW_MS);
  } catch {
    return [];
  }
}

function renderRecoveryCard(reason: string): void {
  if (typeof document === 'undefined') return;
  const view = document.getElementById('view');
  if (!view) return;
  const clean = reason.replace(/[<>&"']/g, '');
  view.innerHTML =
    '<section class="card" style="margin:24px 0;padding:20px;text-align:center">' +
    '<h2 style="margin:0 0 8px;font-size:1.05rem;color:var(--ink)">页面资源加载异常</h2>' +
    `<p class="meta" style="margin:0 0 16px">检测到版本切换或网络波动（${clean || '模块未就绪'}）</p>` +
    '<button id="td-recover-reload" class="btn" type="button">点击恢复加载</button>' +
    '</section>';
  document.getElementById('td-recover-reload')?.addEventListener('click', () => {
    try {
      sessionStorage.removeItem(CHUNK_RECOVER_KEY);
    } catch {}
    location.reload();
  });
}

export function handleRuntimeFailure(rawReason: string, isChunkError = false): void {
  const reason = String(rawReason || 'unknown').slice(0, 180);
  if (isChunkError || isChunkLoadError(reason)) {
    const now = Date.now();
    const history = readRecoverTimestamps(now);
    if (history.length < MAX_AUTO_RELOADS) {
      history.push(now);
      try {
        sessionStorage.setItem(CHUNK_RECOVER_KEY, JSON.stringify(history));
      } catch {}
      location.reload();
      return;
    }
    if (!healthySent && !failedSent) {
      failedSent = true;
      notifyBootFailed(`chunk:${reason}`);
    }
    renderRecoveryCard(reason);
    return;
  }

  if (!healthySent && !failedSent) {
    failedSent = true;
    notifyBootFailed(reason);
  }
}

export function installBootGuard(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('error', (ev: ErrorEvent) => {
    const target = ev.target as HTMLElement | null;
    if (target && target.tagName === 'SCRIPT') {
      const src = (target as HTMLScriptElement).src || 'script';
      handleRuntimeFailure(`script:${src}`, true);
      return;
    }
    const msg = ev.message || ev.error?.message || 'window_error';
    handleRuntimeFailure(msg, isChunkLoadError(msg));
  }, true);

  window.addEventListener('unhandledrejection', (ev: PromiseRejectionEvent) => {
    const r = ev.reason;
    const msg = r instanceof Error ? r.message : String(r || 'unhandled_rejection');
    if (isChunkLoadError(msg)) handleRuntimeFailure(msg, true);
  });
}

export function markBootHealthy(allowRedirect = false): boolean {
  if (healthySent || failedSent || typeof document === 'undefined') return healthySent;
  if (!allowRedirect) {
    const view = document.getElementById('view');
    if (!view) return false;
    const text = (view.textContent || '').trim();
    const hasRealContent = view.children.length > 0 && text.length > 0 && !text.startsWith('正在加载') && !text.includes('加载失败');
    if (!hasRealContent) return false;
  }

  healthySent = true;
  (window as unknown as { __TINGDAO_BOOT_HEALTHY__?: boolean }).__TINGDAO_BOOT_HEALTHY__ = true;
  notifyBootHealthy();
  return true;
}

export function resetBootGuardForTest(): void {
  installed = false;
  healthySent = false;
  failedSent = false;
}

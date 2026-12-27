import { appAssetPath, getAppBasePath } from './base-path.js';

const INSTALL_DISMISS_KEY = 'sermon-install-dismiss-v2';
const INSTALL_SHOW_DELAY_MS = 10000;
const SILENT_CHECK_INTERVAL_MS = 30 * 60 * 1000;

const $guide = document.querySelector('#install-guide');
const $steps = document.querySelector('#install-guide-steps');
const $primary = document.querySelector('#install-guide-primary');
const $dismiss = document.querySelector('#install-guide-dismiss');
const $lead = document.querySelector('#install-guide-lead');

let deferredInstallPrompt = null;
let installPromptWaiters = [];
let waitingServiceWorker = null;
let stagedUpdateReady = false;
let updateRefreshPending = false;
let serviceWorkerRegistration = null;
let installGuideScheduled = false;

function isStandalone() {
  return (
    matchMedia('(display-mode: standalone)').matches ||
    matchMedia('(display-mode: fullscreen)').matches ||
    navigator.standalone === true
  );
}

function isDismissed() {
  try {
    return localStorage.getItem(INSTALL_DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

function setDismissed() {
  try {
    localStorage.setItem(INSTALL_DISMISS_KEY, '1');
  } catch {}
}

function getInstallPlatform() {
  const ua = navigator.userAgent;
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'other';
}

function canDirectInstall() {
  return Boolean(deferredInstallPrompt);
}

function notifyInstallPromptReady() {
  for (const resolve of installPromptWaiters) {
    resolve(true);
  }
  installPromptWaiters = [];
  syncInstallGuide();
  maybeOpenInstallGuide();
}

function waitForInstallPrompt(timeoutMs = 8000) {
  if (deferredInstallPrompt) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      installPromptWaiters = installPromptWaiters.filter((item) => item !== resolve);
      resolve(Boolean(deferredInstallPrompt));
    }, timeoutMs);
    installPromptWaiters.push((ready) => {
      clearTimeout(timer);
      resolve(ready);
    });
  });
}

function shouldOfferInstallGuide() {
  if (document.documentElement.dataset.embed === '1' || isStandalone() || isDismissed()) return false;

  const platform = getInstallPlatform();
  if (platform === 'ios') return true;
  if (platform === 'android' && canDirectInstall()) return true;
  return false;
}

function renderIosSteps() {
  if (!$steps) return;
  $steps.hidden = false;
  $steps.innerHTML = `
    <li>点 Safari 底部 <strong>分享</strong> 按钮</li>
    <li>选择 <strong>添加到主屏幕</strong></li>
    <li>点右上角 <strong>添加</strong></li>
  `;
}

function syncInstallGuide() {
  const platform = getInstallPlatform();

  if ($lead) {
    if (platform === 'ios') {
      $lead.textContent = '像 App 一样从桌面打开讲道集，随时收听';
    } else {
      $lead.textContent = '安装后可从桌面快速打开讲道集';
    }
  }

  if ($primary) {
    const showAndroidButton = platform === 'android' && canDirectInstall();
    $primary.hidden = !showAndroidButton;
    $primary.disabled = false;
    $primary.textContent = '添加';
  }

  if ($steps) {
    if (platform === 'ios') {
      renderIosSteps();
    } else {
      $steps.hidden = true;
      $steps.innerHTML = '';
    }
  }
}

function openInstallGuide() {
  if (!$guide || !shouldOfferInstallGuide() || window.__tdAppBar) return;
  syncInstallGuide();
  $guide.hidden = false;
  $guide.setAttribute('aria-hidden', 'false');
  document.body.classList.add('install-banner-open');
}

function closeInstallGuide({ dismiss = false } = {}) {
  if (!$guide) return;
  $guide.hidden = true;
  $guide.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('install-banner-open');
  if (dismiss) setDismissed();
}

async function triggerDirectInstall() {
  if (!deferredInstallPrompt) return false;

  deferredInstallPrompt.prompt();
  try {
    await deferredInstallPrompt.userChoice;
  } catch {}
  deferredInstallPrompt = null;
  closeInstallGuide({ dismiss: true });
  return true;
}

async function handleInstallClick() {
  if (getInstallPlatform() !== 'android' || !canDirectInstall()) return;
  await triggerDirectInstall();
}

function bindInstallGuide() {
  $primary?.addEventListener('click', () => {
    void handleInstallClick();
  });

  $dismiss?.addEventListener('click', () => {
    closeInstallGuide({ dismiss: true });
  });

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    notifyInstallPromptReady();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    closeInstallGuide({ dismiss: true });
  });
}

function maybeOpenInstallGuide() {
  if (!installGuideScheduled || !shouldOfferInstallGuide() || !$guide?.hidden) return;
  openInstallGuide();
}

const SILENT_RELOAD_STATE_KEY = 'tingdao-silent-reload-state-v1';
const BLUR_IDLE_RELOAD_MS = 15 * 1000;
let blurReloadTimer = null;

// 打开后头几秒检测到新版：没碰过屏幕、没在播放、没弹层 / 输入就直接换新（iPhone 上等「离开页面」再换常来不及，用户要开两次才看到新版）。
// 每个旧版本号只自动刷一次（EARLY_RELOAD_KEY），新版没真正换上也不会循环刷新。
const EARLY_RELOAD_KEY = 'tingdao-early-reload-v1';
const EARLY_RELOAD_WINDOW_MS = 30 * 1000;
let userTouched = false;
for (const ev of ['touchstart', 'pointerdown', 'wheel', 'keydown']) {
  window.addEventListener(ev, () => (userTouched = true), { once: true, passive: true, capture: true });
}

function currentBuildVersion() {
  const src = document.querySelector('script[src*="/app.js?v="]')?.getAttribute('src') || '';
  return src.split('?v=')[1] || '';
}

function tryEarlyReload(viaOldWorker = false) {
  if (updateRefreshPending || userTouched || document.hidden) return false;
  if (performance.now() > EARLY_RELOAD_WINDOW_MS) return false;
  if (!isSafeToSilentReload()) return false;
  const cur = currentBuildVersion();
  if (!cur) return false;
  try {
    if (localStorage.getItem(EARLY_RELOAD_KEY) === cur) return false;
    localStorage.setItem(EARLY_RELOAD_KEY, cur);
  } catch {
    return false;
  }
  try {
    // 刚自动刷新过的一分钟内不再刷（新 SW 接管时的 controllerchange 也算在内）
    const last = Number(sessionStorage.getItem(EARLY_RELOAD_KEY) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(EARLY_RELOAD_KEY, String(Date.now()));
  } catch {}
  updateRefreshPending = true;
  saveReloadState();
  // 新 SW 常常还在排队、没法接管这次导航：先叫当前 SW 这一次首页别给旧缓存，直接取网络上的新首页
  if (viaOldWorker) navigator.serviceWorker?.controller?.postMessage({ type: 'FRESH_SHELL' });
  setTimeout(() => location.reload(), viaOldWorker ? 150 : 0);
  return true;
}

function isNativePackHost() {
  return Boolean(
    window.__TINGDAO_NATIVE__?.packStore ||
      window.TingdaoAndroid ||
      window.webkit?.messageHandlers?.tingdao ||
      document.documentElement.dataset.nativeShell === '1',
  );
}

function restoreReloadState() {
  try {
    const raw = sessionStorage.getItem(SILENT_RELOAD_STATE_KEY);
    if (!raw) return;
    sessionStorage.removeItem(SILENT_RELOAD_STATE_KEY);
    const saved = JSON.parse(raw);
    if (saved?.hash && saved.hash !== location.hash) location.hash = saved.hash;
    if (typeof saved?.y === 'number' && saved.y > 0) setTimeout(() => scrollTo(0, saved.y), 120);
  } catch {}
}

function saveReloadState() {
  try {
    sessionStorage.setItem(
      SILENT_RELOAD_STATE_KEY,
      JSON.stringify({ hash: location.hash || '#/', y: scrollY || 0, at: Date.now() }),
    );
  } catch {}
}

/** 静默无感更新保护：音频播放中（含脱 DOM 双卡座）、弹层打开或输入框编辑时绝不中断刷新 */
function isSafeToSilentReload() {
  if (typeof window.__TINGDAO_IS_PLAYING__ === 'function' && window.__TINGDAO_IS_PLAYING__()) return false;
  if (Array.from(document.querySelectorAll('audio,video')).some((a) => !a.paused && !a.ended)) return false;
  const sheet = document.getElementById('sheet');
  if (sheet && !sheet.hidden) return false;
  const active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) {
    if (active.isContentEditable || active.value) return false;
  }
  return true;
}

function markStagedBadge(ready) {
  const verBtn = document.getElementById('ver-btn');
  if (verBtn) {
    if (ready) verBtn.dataset.staged = '1';
    else delete verBtn.dataset.staged;
  }
}

function trySilentReloadWhenIdle(fromBlurDelay = false) {
  if (!stagedUpdateReady || updateRefreshPending) return;
  const idleReady = document.hidden || (fromBlurDelay && !document.hasFocus());
  if (!idleReady || !isSafeToSilentReload()) return;
  updateRefreshPending = true;
  saveReloadState();
  if (waitingServiceWorker) {
    waitingServiceWorker.postMessage({ type: 'SKIP_WAITING' });
    setTimeout(() => location.reload(), 600);
    return;
  }
  location.reload();
}

function stageReadyUpdate(worker) {
  if (worker) waitingServiceWorker = worker;
  stagedUpdateReady = true;
  markStagedBadge(true);
  // 新 SW 已装好（排队中）：开页头几秒、没碰屏幕就直接换新
  if (worker && navigator.serviceWorker?.controller && tryEarlyReload(true)) return;
  trySilentReloadWhenIdle();
}

async function silentCheckRemoteBuild() {
  try {
    if (isNativePackHost()) {
      window.__TINGDAO_NATIVE__?.checkPackUpdate?.(false);
      return;
    }
    void serviceWorkerRegistration?.update().catch(() => {});
    const scriptEl = document.querySelector('script[src*="/app.js?v="]');
    const curVer = scriptEl?.getAttribute('src')?.split('?v=')[1] || '';
    if (!curVer) return;
    const res = await fetch(appAssetPath('/pack-manifest.json'), { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (data?.bundleId && data.bundleId !== curVer) {
      stageReadyUpdate(serviceWorkerRegistration?.waiting || null);
    }
  } catch {}
}

function bindIdleReloadTriggers() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (blurReloadTimer) {
        window.clearTimeout(blurReloadTimer);
        blurReloadTimer = null;
      }
      void silentCheckRemoteBuild();
    } else {
      trySilentReloadWhenIdle(false);
    }
  });

  window.addEventListener('blur', () => {
    if (blurReloadTimer) window.clearTimeout(blurReloadTimer);
    blurReloadTimer = window.setTimeout(() => {
      blurReloadTimer = null;
      trySilentReloadWhenIdle(true);
    }, BLUR_IDLE_RELOAD_MS);
  });

  window.addEventListener('focus', () => {
    if (blurReloadTimer) {
      window.clearTimeout(blurReloadTimer);
      blurReloadTimer = null;
    }
  });

  window.addEventListener('tingdao:pack-update', (event) => {
    const detail = event?.detail;
    if (detail?.status === 'applied') {
      stageReadyUpdate(null);
    } else if (detail?.status === 'staged') {
      stagedUpdateReady = true;
      markStagedBadge(true);
    }
  });

  const audio = document.getElementById('audio');
  audio?.addEventListener('pause', () => trySilentReloadWhenIdle(false));
  audio?.addEventListener('ended', () => trySilentReloadWhenIdle(false));

  window.setInterval(() => {
    void silentCheckRemoteBuild();
  }, SILENT_CHECK_INTERVAL_MS);
}

function registerServiceWorker() {
  if (isNativePackHost()) {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
    }
    if ('caches' in window) {
      caches.keys().then((ks) => ks.filter((k) => k.startsWith('tingdao-shell-')).forEach((k) => caches.delete(k))).catch(() => {});
    }
    // 原生轻壳下交由 PackStore 与切后台钩子控制热切，严禁再绑定 Web 空闲 location.reload() 抢切
    return;
  }
  if (!('serviceWorker' in navigator)) return;
  const base = getAppBasePath();
  const scope = base ? `${base}/` : '/';
  void navigator.serviceWorker
    .register(appAssetPath('/sw.js'), { scope })
    .then((registration) => {
      serviceWorkerRegistration = registration;
      bindAppUpdate(registration);
      void silentCheckRemoteBuild();
    })
    .catch(() => {});
}

function bindAppUpdate(registration) {
  if (registration.waiting) {
    stageReadyUpdate(registration.waiting);
  }

  registration.addEventListener('updatefound', () => {
    const installingWorker = registration.installing;
    if (!installingWorker) return;
    installingWorker.addEventListener('statechange', () => {
      if (installingWorker.state !== 'installed') return;
      if (!navigator.serviceWorker.controller) return;
      installingWorker.postMessage({ type: 'SKIP_WAITING' });
      stageReadyUpdate(installingWorker);
    });
  });

  // 新 Service Worker 已接管并备好新壳缓存才刷（首次安装没有旧控制者，不刷）
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updateRefreshPending) {
      window.location.reload();
      return;
    }
    if (hadController && tryEarlyReload()) return;
    stagedUpdateReady = true;
    markStagedBadge(true);
    trySilentReloadWhenIdle(false);
  });

  bindIdleReloadTriggers();
}

async function scheduleInstallGuide() {
  if (isNativePackHost()) return;
  installGuideScheduled = false;

  await new Promise((resolve) => window.setTimeout(resolve, INSTALL_SHOW_DELAY_MS));
  installGuideScheduled = true;

  if (isStandalone() || isDismissed()) return;

  const platform = getInstallPlatform();
  if (platform === 'android') {
    if (!canDirectInstall()) {
      await waitForInstallPrompt(4000);
    }
    if (!canDirectInstall()) return;
  } else if (platform !== 'ios') {
    return;
  }

  maybeOpenInstallGuide();
}

export function initInstallGuide() {
  restoreReloadState();
  registerServiceWorker();
  bindInstallGuide();
  void scheduleInstallGuide();
}

initInstallGuide();

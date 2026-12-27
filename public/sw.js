/* App shell version — 构建期自动注入内容哈希版本，自动静默热更新 */
const APP_VERSION = 'dev';

const SHELL_CACHE = `tingdao-shell-${APP_VERSION}`;
const DATA_CACHE = 'tingdao-data-v1';
const OFFLINE_CACHE = 'tingdao-offline-v1';

// 构建期由 scripts/build.mjs 自动替换为精确带版本串的最小启动壳清单（永远不会漏拷或版本失配）
const SHELL_ASSETS = [
  './',
  './app-shell.html',
  './app.js',
  './app/offline.js',
  './install.js',
  './app-bar.js',
  './base-path.js',
  './styles.css',
  './app/fonts-v2.css',
  './icons/icon-192.png?v=v2',
  './icons/apple-touch-icon.png?v=v2',
  './icons/manifest.webmanifest?v=v2',
  './app/TingdaoCover-Bold.woff2',
  './app/TingdaoTitle-Bold-core-v2.woff2',
  './app/wordmark-ink.webp',
  './app/wordmark-cream.webp',
  /* __SPLIT_CHUNKS__ */
];

async function precacheShell() {
  const cache = await caches.open(SHELL_CACHE);
  await Promise.all(
    SHELL_ASSETS.map(async (asset) => {
      try {
        const request = new Request(asset, { cache: 'reload' });
        const response = await fetch(request);
        if (response.ok) await cache.put(asset, response);
      } catch {}
    }),
  );
}

async function dropStaleCaches() {
  const keys = await caches.keys();
  const data = await caches.open(DATA_CACHE);
  for (const key of keys.filter((k) => k.startsWith('tingdao-data-') && k !== DATA_CACHE).sort().reverse()) {
    const old = await caches.open(key);
    for (const request of await old.keys()) {
      if (!(await data.match(request, { ignoreSearch: true }))) {
        const response = await old.match(request);
        if (response) await data.put(request, response);
      }
    }
  }
  await Promise.all(
    keys
      .filter((key) => key.startsWith('tingdao-') && key !== SHELL_CACHE && key !== DATA_CACHE && key !== OFFLINE_CACHE)
      .map((key) => caches.delete(key)),
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheShell().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(dropStaleCaches().then(() => self.clients.claim()));
});

// 页面发现新版、要立刻刷新时，先叫旧 SW「接下来这一次首页导航别给缓存，直接取网络上的新首页」（新 SW 可能还在排队等激活）
let freshShellUntil = 0;
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data?.type === 'FRESH_SHELL') freshShellUntil = Date.now() + 20_000;
});

async function handleNavigation(request, event) {
  const url = new URL(request.url);
  const isRootPath = url.pathname === '/' || url.pathname === '/index.html';
  const isAppShellPath = url.pathname === '/app-shell.html' || url.pathname === '/web' || url.pathname === '/web/';
  const isShortRoute = /^\/s?\d+(?:\/\d+)?\/?$/.test(url.pathname);
  const isPlainShell =
    isRootPath &&
    !url.searchParams.has('l') &&
    !url.searchParams.has('b') &&
    !url.searchParams.has('route') &&
    !url.searchParams.has('embed') &&
    !url.searchParams.has('queue') &&
    !url.searchParams.has('view') &&
    !url.searchParams.has('from') &&
    !url.searchParams.has('tx') &&
    !url.searchParams.has('install_if_missing') &&
    !url.searchParams.has('v') &&
    !url.searchParams.has('format') &&
    !url.searchParams.has('fresh');
  const fetchFresh = async () => {
    const sig = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(6000) : undefined;
    const fetched = await fetch(request, { cache: 'no-cache', signal: sig });
    // 先把整页读进内存再分两份用：以前 response.clone() 后原件没人读（后台刷新缓存时尤其如此），
    // cache.put 会卡住读不完，这个 waitUntil 一直挂着，新版 Service Worker 就迟迟激活不了（要等约 5 分钟超时）。
    const buf = fetched.ok ? await fetched.arrayBuffer() : null;
    const copy = () => new Response(buf.slice(0), { status: fetched.status, statusText: fetched.statusText, headers: fetched.headers });
    const response = buf ? copy() : fetched;
    if (buf) {
      const cache = await caches.open(SHELL_CACHE);
      if (isPlainShell) {
        await cache.put('./', copy()).catch(() => {});
      } else if (isAppShellPath) {
        await cache.put('./app-shell.html', copy()).catch(() => {});
      } else if (!isRootPath && !isShortRoute) {
        await cache.put(request, copy()).catch(() => {});
      }
    }
    return response;
  };
  if (isPlainShell && Date.now() >= freshShellUntil) {
    const cache = await caches.open(SHELL_CACHE);
    const cached = (await cache.match('./')) || (await cache.match('./index.html'));
    if (cached) {
      event?.waitUntil(fetchFresh().catch(() => {}));
      return cached;
    }
  }
  try {
    return await fetchFresh();
  } catch {
    const cache = await caches.open(SHELL_CACHE);
    if (isAppShellPath || isShortRoute || (isRootPath && !isPlainShell)) {
      const appCached =
        (await cache.match('./app-shell.html')) ||
        (await cache.match('./')) ||
        (await cache.match('./index.html'));
      if (appCached) return appCached;
    }
    if (!isRootPath && !isShortRoute) {
      const subCached = await cache.match(request, { ignoreSearch: true });
      if (subCached) return subCached;
    }
    if (isPlainShell) {
      const cached = (await cache.match('./')) || (await cache.match('./index.html'));
      if (cached) return cached;
    }
    return new Response('离线中，且本地没有可用的缓存。', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

async function handleData(request, event) {
  const cache = await caches.open(DATA_CACHE);
  const url = new URL(request.url);
  // version.json、带 ?fresh 的强刷请求、或带 ?h= 内容哈希的 v2 目录包，绝不拿旧版 ignoreSearch 缓存顶替
  if (url.pathname.endsWith('/version.json') || url.searchParams.has('fresh') || url.searchParams.has('h')) {
    if (url.searchParams.has('h')) {
      const exact = await cache.match(request);
      if (exact) return exact;
    }
    const response = await fetch(request).catch(() => null);
    if (response?.ok) {
      const cacheKey = url.searchParams.has('h') ? request : (() => {
        const cleanUrl = new URL(request.url);
        cleanUrl.search = '';
        return cleanUrl.href;
      })();
      await cache.put(cacheKey, response.clone()).catch(() => {});
      return response;
    }
  }
  const cached = await cache.match(request, { ignoreSearch: true });
  const network = fetch(request)
    .then(async (response) => {
      if (response.ok) await cache.put(request, response.clone()).catch(() => {});
      return response;
    })
    .catch(() => null);

  if (cached) {
    event?.waitUntil(network);
    return cached;
  }
  const fresh = await network;
  if (fresh) return fresh;
  return new Response('[]', {
    status: 503,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function handleAsset(request) {
  const cache = await caches.open(SHELL_CACHE);
  const url = new URL(request.url);
  // 独立专题课程页及共享外壳未带 ?v= 版本查询参数时走网络优先，彻底避免旧版本脚本与样式串用
  if (
    /^\/(?:MEN|WOMEN-V2|WOMEN-V4|MEN-PORTRAITS|MEN-LIFE|METHODOLOGY|JOHN|strong-home|course-shell)\//.test(url.pathname) &&
    !url.searchParams.has('v')
  ) {
    try {
      const response = await fetch(request, { cache: 'no-cache' });
      if (response.ok) await cache.put(request, response.clone()).catch(() => {});
      return response;
    } catch {
      return (await cache.match(request)) || new Response('', { status: 504 });
    }
  }
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone()).catch(() => {});
    return response;
  } catch {
    return (await cache.match(request, { ignoreSearch: true })) || new Response('', { status: 504 });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // 同源云同步 /api/*、开放协议 /mcp、热更清单 pack-manifest.json 与音频 Range 请求一律直连网络，绝不走静态缓存！
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/mcp' ||
    url.pathname.startsWith('/mcp/') ||
    url.pathname === '/pack-manifest.json' ||
    request.headers.has('range')
  ) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request, event));
    return;
  }
  // 底栏等热更配置：网络优先，离线才用缓存（D-317：缓存优先会让老用户一直看到旧底栏）
  if (url.pathname.includes('/api-static/')) {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then(async (response) => {
          if (response.ok) await (await caches.open(SHELL_CACHE)).put(request, response.clone()).catch(() => {});
          return response;
        })
        .catch(async () => (await (await caches.open(SHELL_CACHE)).match(request, { ignoreSearch: true })) || new Response('{}', { status: 503 })),
    );
    return;
  }
  if (url.pathname.includes('/data/') && url.pathname.endsWith('.json')) {
    event.respondWith(handleData(request, event));
    return;
  }
  event.respondWith(handleAsset(request));
});

const REMINDER_TITLE = '听到';
const REMINDER_BODY = '今天还没听道，点开接着听上一课吧。';

self.addEventListener('push', (event) => {
  let body = REMINDER_BODY;
  let title = REMINDER_TITLE;
  if (event.data) {
    try {
      const payload = event.data.json();
      if (payload.title) title = payload.title;
      if (payload.body) body = payload.body;
    } catch {}
  }
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png',
      tag: 'tingdao-daily',
      renotify: false,
      data: { url: './' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || './', self.location.href).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })(),
  );
});

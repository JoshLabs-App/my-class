// 听到（Tingdao）v2 顶层组装入口：路由渲染调度、生命周期接线与 0ms 缓存冷启动
// 单向依赖链路：types/theme-palette/endpoints/catalog/store/sync/audio-fsm/transcript → ui-kit → runtime → feeds → sheets-and-player → pages-main → pages-detail → actions → app

import { bindGlobalActions } from './actions.ts';
import { installBootGuard, markBootHealthy } from './boot-guard.ts';
import { resumeEmailLogin } from './email-login.ts';
import { refreshEndpoints } from './endpoints.ts';
import { hotCache, readingPlanFeed, siblingApps } from './feeds.ts';
import { albumGrid, navInline, pageBooks, pageExtra, pageHome, pageStudy, speakerRows } from './pages-main.ts';
import { readAuthReturn } from './shared/email-login/email-login.ts';
import { loadAndApplyShellTabs } from './shell-tabs.ts';
import {
  $navbar,
  $player,
  $sheet,
  $view,
  applyFontTier,
  applyPalette,
  applyTheme,
  catalog,
  ensureOfflineMod,
  getScrollY,
  loadAiMod,
  nav,
  offlineUi,
  parseRoute,
  player,
  pushUi,
  refreshPushState,
  registerScheduler,
  registerSearchResultsRenderer,
  renderNow,
  renderTransition,
  scheduleRender,
  scrollToY,
  store,
  sync,
  toast,
  ui,
} from './runtime.ts';

type DetailMod = typeof import('./pages-detail.ts');
let detailMod: DetailMod | null = null;
let detailPromise: Promise<DetailMod> | null = null;
function loadDetailMod(): Promise<DetailMod> {
  return (detailPromise ||= import('./pages-detail.ts').then((m) => {
    detailMod = m;
    registerSearchResultsRenderer(m.renderSearchResults);
    return m;
  }));
}

type TheologyMod = typeof import('./theology.ts');
let theologyMod: TheologyMod | null = null;
let theologyPromise: Promise<TheologyMod> | null = null;
function loadTheologyMod(): Promise<TheologyMod> {
  return (theologyPromise ||= import('./theology.ts').then((m) => {
    theologyMod = m;
    m.bindTheologyActions();
    return m;
  }));
}

/** 底栏根页：#/theology/route/x 这类带子路径的不算根页，返回键才能回到上一层 */
function isRootRoute(): boolean {
  const r = parseRoute();
  return r.name in ROOTS && !r.arg;
}

function scheduleIdle(fn: () => void, delayMs = 1500): void {
  if (typeof setTimeout !== 'function') return;
  setTimeout(() => {
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback;
    if (ric) ric(fn, { timeout: 1000 });
    else fn();
  }, delayMs);
}
import { closePlayerOverlay, closeSheet, openNameSheet, renderMini, renderPlayerOverlay, tscript, updateTimeUi } from './sheets-and-player.ts';
import { findOffline, fmtBytes, listOffline, offlineKey, readLocal } from './store.ts';
import { generateNicknames } from './sync.ts';
import { ICON, ROOTS, THEME_KEY, bookCover, bookHref, cover, lessonHref, setHtmlKeepImages } from './ui-kit.ts';

const NEED_FULL_ROUTES = new Set(['book', 'lesson', 'speaker', 'gaolu', 'hope', 'search', 'guide', 'sermon-note', 'favorites', 'notes', 'history']);
const DETAIL_ROUTES = new Set(['albums', 'book', 'text', 'tx', 'voices', 'compare', 'paths', 'path', 'topics', 'topic', 'lesson', 'speakers', 'speaker', 'gaolu', 'hope', 'guide', 'favorites', 'notes', 'history', 'search']);

let bibleCatalogShell = '';
/** 换页面内容；书卷页的圣经目录还在、外围没变时不重建，只让它更新数据（免得听课时列表跳回顶部） */
function paintView(html: string): void {
  const kept = document.getElementById('bible-catalog')?.firstChild && html === bibleCatalogShell;
  if (!kept) setHtmlKeepImages($view, html);
  const host = document.getElementById('bible-catalog');
  bibleCatalogShell = host ? html : '';
  if (!host) return;
  void import('./bible-catalog-host.ts').then((m) => {
    if (host.isConnected) m.syncBibleCatalog(host);
  });
}

function render(): void {
  $view.removeAttribute('data-ssg');
  document.documentElement.removeAttribute('data-subroute');
  const { name, arg } = parseRoute();
  if (name === 'lesson' && arg.startsWith('sx-')) {
    location.replace(`#/theology/lesson/${arg.slice(3).replace(/~guide$/, '')}`);
    return;
  }
  if (name === 'theology' && !theologyMod) {
    $view.innerHTML = `<p class="empty">正在打开神学…</p>`;
    void loadTheologyMod().then(() => renderNow());
    renderMini();
    return;
  }
  if (!catalog.ready && name !== '' && name !== 'theology') {
    $view.innerHTML = `<p class="empty">正在加载课程目录…</p>`;
    renderMini();
    return;
  }
  const bookArg = name === 'book' ? arg.split(/[/?]/)[0] : '';
  const bookKey = catalog.aliases[bookArg] || bookArg;
  if (catalog.ready && !catalog.fullReady && NEED_FULL_ROUTES.has(name) && !(bookKey && catalog.bookReady(bookKey))) {
    if (bookKey) void catalog.ensureBook(bookKey);
    $view.innerHTML = `<p class="empty">正在载入完整目录…</p>`;
    void catalog.ensureFull();
    renderMini();
    return;
  }
  const needDetail = DETAIL_ROUTES.has(name) || !(name === '' || name === 'theology' || name === 'books' || name === 'extra' || name === 'resources' || name === 'study' || name === 'apps' || name === 'sermon-notes' || name === 'downloads');
  if (needDetail && !detailMod) {
    if (name === 'sermon-note') {
      const nid = decodeURIComponent(arg);
      const found = [...catalog.lessonsById.values()].find((l) => l.noteId === nid);
      if (found) {
        location.replace(lessonHref(found));
        return;
      }
    }
    $view.innerHTML = `<p class="empty">正在打开页面…</p>`;
    void loadDetailMod().then(() => renderNow());
    renderMini();
    return;
  }

  let html: string;
  switch (name) {
    case '':
      html = pageHome();
      break;
    case 'books':
      html = pageBooks();
      break;
    case 'theology':
      html = theologyMod!.pageTheology(arg);
      break;
    case 'extra':
    case 'resources':
      html = pageExtra();
      break;
    case 'study':
    case 'apps':
      html = pageStudy();
      break;
    case 'albums':
      html = detailMod!.pageAlbums();
      break;
    case 'sermon-notes':
      navInline('听道笔记');
      html = `<p class="meta" style="margin:4px 0 12px">讲道的要点笔记，配男声朗读，可边听边看。</p>${albumGrid(catalog.booksIn('笔记'), null, true)}`;
      break;
    case 'sermon-note': {
      const nid = decodeURIComponent(arg);
      const found = [...catalog.lessonsById.values()].find((l) => l.noteId === nid);
      if (found) {
        location.replace(lessonHref(found));
        return;
      }
      html = detailMod!.pageNotFound();
      break;
    }
    case 'book':
      html = detailMod!.pageBook(arg);
      break;
    case 'lesson':
      html = detailMod!.pageLesson(arg);
      break;
    case 'text':
      html = detailMod!.pageTextSermon(arg);
      break;
    case 'tx':
      html = detailMod!.pageTextChapter(arg);
      break;
    case 'voices':
      html = detailMod!.pageVoices(arg);
      break;
    case 'paths':
      html = detailMod!.pagePaths();
      break;
    case 'path':
      html = detailMod!.pagePath(arg);
      break;
    case 'compare':
      html = detailMod!.pageCompare(arg);
      break;
    case 'topics':
      html = detailMod!.pageTopics();
      break;
    case 'topic':
      html = detailMod!.pageTopic(arg);
      break;
    case 'speakers':
      navInline('全部讲员');
      html = speakerRows(catalog.speakers);
      break;
    case 'speaker':
      html = detailMod!.pageSpeaker(arg);
      break;
    case 'gaolu':
      html = detailMod!.pageGaolu();
      break;
    case 'hope':
      html = detailMod!.pageHope();
      break;
    case 'guide':
      html = detailMod!.pageGuide(arg);
      break;
    case 'favorites':
      html = detailMod!.pageFavorites();
      break;
    case 'notes':
      html = detailMod!.pageNotes();
      break;
    case 'history':
      html = detailMod!.pageHistory();
      break;
    case 'downloads':
      navInline('离线下载');
      if (offlineUi.mod) {
        html = offlineUi.mod.renderDownloadsPage({
          entries: listOffline(),
          activeTasks: offlineUi.mod.getActiveTasks(),
          icons: ICON,
          fmtBytes,
          progressLabel: (lid) => {
            const pr = store.progress(lid);
            return pr ? (pr.finished ? '已听完' : `听到 ${Math.floor(store.fraction(lid) * 100)}%`) : null;
          },
          coverHtml: (e) => {
            const b = [...catalog.booksByKey.values()].find((x) => x.category === e.bookCategory && x.name === e.bookName);
            return b ? bookCover(b, 44) : cover(e.bookInitial || '听', 44, e.bookCategory || '新约');
          },
        });
      } else {
        html = '<p class="empty">正在加载离线目录…</p>';
        void ensureOfflineMod().then(() => renderNow());
      }
      break;
    case 'search':
      html = detailMod!.pageSearch();
      break;
    default:
      html = detailMod!.pageNotFound();
  }

  paintView(html);
  if (name in ROOTS) nav.tab = ROOTS[name];
  else if (name === 'theology') nav.tab = 'theology';
  else if (name === 'resources') nav.tab = 'extra';
  else if (name === 'apps') nav.tab = 'study';

  document.querySelectorAll<HTMLElement>('.tab').forEach((t) => {
    const on = t.dataset.tab === nav.tab;
    t.classList.toggle('on', on);
    if (on) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });

  const titles: Record<string, string> = { '': '听到', books: '书卷', theology: '神学课程', extra: '课外', study: '我的', albums: '专辑', search: '搜索', speakers: '全部讲员', favorites: '收藏', notes: '笔记', history: '收听记录', downloads: '离线下载' };
  document.title = titles[name] && name ? `${titles[name]} · 听到` : '听到';
  renderMini();
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => requestAnimationFrame(() => markBootHealthy()));
  } else {
    markBootHealthy();
  }
}

let renderQueued = false;
let viewDirty = false;
registerScheduler({
  render,
  schedule: () => {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      if (!$player.hidden || tscript.open) {
        viewDirty = true;
        renderMini();
      } else {
        viewDirty = false;
        if (parseRoute().name !== 'search') render();
        else renderMini();
      }
      if (!$player.hidden) renderPlayerOverlay();
      tscript.renderBar();
    });
  },
  flushDirty: () => {
    if (viewDirty && $player.hidden && !tscript.open) {
      viewDirty = false;
      if (parseRoute().name !== 'search') render();
      else renderMini();
    }
  },
  onTopicRanks: () => {
    if (parseRoute().name === 'search' && !ui.query && detailMod) {
      const el = document.getElementById('search-results');
      if (el) el.innerHTML = detailMod.renderSearchResults('');
    }
  },
});

// ── 状态回调与生命周期事件挂接 ───────────────────────────────────────────────
catalog.onChange = () => {
  player.rebindCurrentFromCatalog();
  scheduleRender();
};
// 原生壳后台装好新热更包（安卓 2.0.12 起 status=applied）时，静默重读目录：新加的课 / 音频版本当次打开就出现，
// 不用彻底关掉 App 再开（D-324）。目录没变 syncLatest 不触发 onChange，零打扰。
window.addEventListener('tingdao:pack-update', (ev) => {
  if ((ev as CustomEvent<{ status?: string }>).detail?.status === 'applied') void catalog.syncLatest(true);
});
store.onChange = scheduleRender;
store.onSyncNeeded = () => sync.scheduleSync(store);
sync.onStateUpdated = scheduleRender;
sync.onError = toast;
sync.onUserChange = (user, isNew) => {
  void readingPlanFeed.load(user ? sync.session?.token : null);
  if (user) {
    if (!$sheet.hidden && document.getElementById('login-email')) closeSheet();
    void sync.syncNow(store).then(async () => {
      if (!sync.user?.nick) {
        const auto = (await generateNicknames(1, (xs) => sync.checkTakenNames(xs)))[0];
        if (auto) {
          await sync.setNick(auto).catch(() => {});
          store.s.displayName = auto;
          store.commit(false);
          if (isNew) void openNameSheet(true);
          else toast(`已为你生成听友名「${auto}」，可在「我的」修改`);
        }
      }
    });
  }
  scheduleRender();
};

player.onUiUpdate = () => {
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = player.isPlaying ? 'playing' : 'paused';
  scheduleRender();
};
player.onTimeTick = updateTimeUi;
player.onPlayCount = (id) => {
  hotCache.hit(id);
  setTimeout(() => {
    if (player.isPlaying && player.current?.id === id) tscript.prefetch(player.current);
  }, 3000);
};
player.onNoteAutoOpen = (lesson) => {
  if (!(tscript.open && tscript.lesson?.id === lesson.id)) void tscript.show(lesson);
};
player.onTrackVariantSwitched = () => {
  if (tscript.open) void tscript.reloadForVariant();
};
player.hasOffline = (l, alt) => Boolean(findOffline(l.id, alt));
player.peekOfflineUrl = (l, alt) => offlineUi.mod?.peekBlobUrl(offlineKey(l.id, alt)) || null;
player.resolveOfflineUrl = async (l, alt) =>
  (await ensureOfflineMod()).getBlobUrl(offlineKey(l.id, alt), player.current ? offlineKey(player.current.id, player.alt) : undefined);
tscript.loadOffline = async (k) => (await ensureOfflineMod()).getOfflineReading(k);

window.addEventListener('popstate', (e) => {
  if (!$sheet.hidden && e.state?.overlay !== 'sheet') closeSheet(true);
  if (tscript.open && e.state?.overlay !== 'transcript') tscript.close(true, !$player.hidden);
  if (!$player.hidden && e.state?.overlay !== 'player' && e.state?.overlay !== 'sheet' && e.state?.overlay !== 'transcript') {
    closePlayerOverlay(true);
  }
});

window.addEventListener('hashchange', () => {
  if (ui.videoKey) {
    ui.videoKey = '';
    ui.videoPinned = false;
  }
  const h = location.hash || '#/';
  const prev = nav.stack[nav.stack.length - 1];
  if (prev) nav.scroll.set(prev, getScrollY());
  const isBack = nav.stack.length > 1 && nav.stack[nav.stack.length - 2] === h;
  if (isBack) {
    nav.stack.pop();
    nav.pushed = Math.max(0, nav.pushed - 1);
  } else if (isRootRoute()) {
    nav.stack = [h];
    nav.pushed = 0;
  } else {
    nav.stack.push(h);
    nav.pushed++;
  }
  const commit = () => {
    render();
    scrollToY(isBack ? nav.scroll.get(h) || 0 : 0);
  };
  if ($player.hidden && !tscript.open && $sheet.hidden) renderTransition(commit);
  else commit();
  if (parseRoute().name === 'search') setTimeout(() => document.getElementById('search-input')?.focus(), 50);
});

window.addEventListener('scroll', () => $navbar.classList.toggle('scrolled', getScrollY() > 4), { passive: true });
const syncPrefsFromStorage = () => {
  applyPalette();
  applyTheme(readLocal(THEME_KEY, 'system'));
  applyFontTier();
};
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncPrefsFromStorage);
window.addEventListener('pageshow', syncPrefsFromStorage);
window.addEventListener('storage', syncPrefsFromStorage);
/// Android 原生壳在系统深浅色切换时推送（WebView 不透传 prefers-color-scheme）
window.addEventListener('tingdao:system-theme', syncPrefsFromStorage as EventListener);
const SUBSITE_ROUTE_RE = /^\/(?:MEN|MEN-LIFE|MEN-PORTRAITS|WOMEN|WOMEN-V2|WOMEN-V4|METHODOLOGY|JOHN|strong-home)(?:\/|$)/;
async function resolveDeepRoute(raw: string, depth = 0): Promise<{ hash: string; url?: URL } | null> {
  const s = String(raw || '').trim();
  if (!s) return null;
  // 寻到借登录回来 / 邮件确认页「返回 App」：有票据就兑换，不换页
  const ticket = readAuthReturn(s);
  if (ticket !== null) {
    if (new URLSearchParams(location.search).has('route')) history.replaceState(null, '', location.pathname);
    if (ticket) void sync.syncPassportSso(ticket);
    return null;
  }
  if (s.startsWith('#/')) return { hash: s };
  if (!s.startsWith('/') || s.startsWith('//')) return null;
  const u = new URL(s, location.origin);
  const nested = u.searchParams.get('route');
  if (nested && depth < 2 && nested.trim() !== s) {
    return resolveDeepRoute(nested, depth + 1);
  }
  if (SUBSITE_ROUTE_RE.test(u.pathname)) {
    markBootHealthy(true);
    location.href = `${u.pathname}${u.search}${u.hash}`;
    return null;
  }
  if (u.pathname === '/about' || u.pathname === '/about/') {
    markBootHealthy(true);
    location.href = '/about.html';
    return null;
  }
  if (u.pathname === '/legal' || u.pathname.startsWith('/legal/')) {
    markBootHealthy(true);
    location.href = `${u.pathname}${u.search}${u.hash}`;
    return null;
  }
  if (u.hash.startsWith('#/')) return { hash: u.hash, url: u };
  const qRaw = u.searchParams.get('queue');
  if (qRaw) {
    if (!catalog.fullReady) await catalog.ensureFull();
    const first = qRaw
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
      .map((c) => catalog.lessonByAnyKey(catalog.parseShortPathname(`/${c}`)?.lesson || c))
      .find((x): x is NonNullable<typeof x> => Boolean(x));
    if (first) return { hash: `#/lesson/${first.key}`, url: u };
  }
  if (u.searchParams.get('tx')) return { hash: `#/text/${encodeURIComponent(u.searchParams.get('tx')!)}`, url: u };
  if (u.searchParams.get('l')) return { hash: `#/lesson/${encodeURIComponent(u.searchParams.get('l')!)}`, url: u };
  if (u.searchParams.get('b')) return { hash: `#/book/${encodeURIComponent(u.searchParams.get('b')!)}`, url: u };
  if (u.searchParams.get('view') === 'extra' || u.searchParams.get('view') === 'resources') return { hash: '#/extra', url: u };
  if (/^\/s?\d+(?:\/\d+)?\/?$/.test(u.pathname)) {
    if (!catalog.fullReady) await catalog.ensureFull();
    let sp = catalog.parseShortPathname(u.pathname);
    if (!sp) {
      await catalog.syncLatest(true);
      sp = catalog.parseShortPathname(u.pathname);
    }
    if (sp?.lesson) return { hash: `#/lesson/${sp.lesson}`, url: u };
    if (sp?.book) {
      const bk = catalog.booksByKey.get(sp.book);
      return { hash: bk ? bookHref(bk) : `#/book/${sp.book}`, url: u };
    }
    if (sp?.speaker) return { hash: `#/speaker/${sp.speaker}`, url: u };
    return { hash: '#/missing', url: u };
  }
  if (u.pathname === '/web' || u.pathname === '/web/' || u.pathname === '/') return { hash: '#/', url: u };
  return null;
}

function applyDeepLinkParams(deepUrl: URL, hash: string | null): void {
  const lk = hash?.match(/^#\/(?:lesson|guide)\/([^/?]+)/)?.[1] || deepUrl.searchParams.get('l');
  const tLesson = lk ? catalog.lessonByAnyKey(lk) : null;
  void loadAiMod().then((m) =>
    m.handleAiDeepLinkAndWebMcp({
      url: deepUrl,
      catalog,
      player,
      toast,
      targetLesson: tLesson,
      openTranscript: (lsn) => {
        const item = (lsn as typeof tLesson) || tLesson;
        if (item) void tscript.show(item);
      },
    }),
  );
}

window.addEventListener('tingdao:navigate', (e: Event) => {
  const raw = String((e as CustomEvent<{ route?: string }>).detail?.route || '').trim();
  if (!raw) return;
  void resolveDeepRoute(raw).then((res) => {
    if (!res) return;
    location.hash = res.hash;
    if (res.url && res.url.search.length > 1) applyDeepLinkParams(res.url, res.hash);
  });
});
(window as unknown as { __TINGDAO_IS_PLAYING__?: () => boolean }).__TINGDAO_IS_PLAYING__ = () => player.isPlaying;
let lastVisSsoAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    void sync.syncNow(store);
    const now = Date.now();
    if (now - lastVisSsoAt >= 180_000) {
      lastVisSsoAt = now;
      void sync.syncPassportSso().then(() => {
        void readingPlanFeed.load(sync.session?.token);
      });
    }
  } else {
    player.saveNow();
  }
});

syncPrefsFromStorage();
bindGlobalActions();

// ── 冷启动序列（0ms 缓存直出 + 397B 版本静默比对 + 短链无损解析）────────────────
installBootGuard();
async function boot(): Promise<void> {
  void loadAndApplyShellTabs(nav.tab);
  if (listOffline().length) {
    void ensureOfflineMod().then((m) => {
      if (player.current && findOffline(player.current.id, player.alt)) {
        void m.getBlobUrl(offlineKey(player.current.id, player.alt));
      }
    });
  }
  player.restoreFromCache();
  const url = new URL(location.href);
  const qs = url.searchParams;
  const routeParam = qs.get('route');
  // Frame 1：若有本机上次播放快照或已缓存目录，不等网络立刻渲染首页续播卡并预热音频（带 ?route= 时直渲目标页，不抢画首页）
  const hadCache = await catalog.hydrateFromCache();
  if ((hadCache || player.current) && !routeParam) {
    player.rebindCurrentFromCatalog();
    render();
    player.warmIdle();
  }

  // 后台核验/拉取最新目录
  const ok = await catalog.syncLatest(false);
  if (!ok && !catalog.ready) {
    $view.innerHTML = `<p class="empty">课程目录加载失败，请检查网络后刷新</p>`;
    return;
  }

  // 解析短链接（/12、/12/3、/s5、?l=、?b=、?view=resources、?route=）并防旧缓存落空自动强刷一次
  let routeMapped = false;
  let deepRouteUrl: URL | null = null;
  if (routeParam) {
    const mapped = await resolveDeepRoute(routeParam);
    if (mapped) {
      history.replaceState(null, '', `${url.pathname}${mapped.hash}`);
      routeMapped = true;
      deepRouteUrl = mapped.url || null;
    }
  }
  const isShortPath = /^\/s?\d+(\/\d+)?\/?$/.test(url.pathname);
  const initName = parseRoute().name;
  if (!catalog.fullReady && (isShortPath || qs.has('l') || qs.has('b') || qs.has('queue') || NEED_FULL_ROUTES.has(initName))) {
    await catalog.ensureFull();
  }
  let sp = isShortPath ? catalog.parseShortPathname(url.pathname) || {} : {};
  const wantLessonKey = sp.lesson || qs.get('l') || location.hash.match(/^#\/(?:lesson|guide)\/([^/?]+)/)?.[1] || null;
  const wantBookKey = sp.book || qs.get('b') || null;
  let needFinalRender = !hadCache || catalog.lastSyncChanged || Boolean(routeParam) || routeMapped;

  if (
    (isShortPath && !sp.book && !sp.lesson && !sp.speaker) ||
    (wantLessonKey && !catalog.lessonByAnyKey(wantLessonKey)) ||
    (wantBookKey && !catalog.booksByKey.has(wantBookKey))
  ) {
    await catalog.syncLatest(true);
    if (catalog.lastSyncChanged) needFinalRender = true;
    if (isShortPath) sp = catalog.parseShortPathname(url.pathname) || {};
  }

  const targetLesson = catalog.lessonByAnyKey(sp.lesson || qs.get('l') || (routeMapped ? wantLessonKey : null));
  const targetBook = catalog.booksByKey.get(sp.book || qs.get('b') || '');
  if (isShortPath || qs.has('l') || qs.has('b') || qs.has('tx') || qs.has('view') || qs.has('from')) {
    needFinalRender = true;
    const view = qs.get('view');
    const ch = qs.get('ch');
    if (targetBook && ch) ui.chapter.set(targetBook.slug, ch);
    const targetHash = qs.get('tx')
      ? `#/text/${encodeURIComponent(qs.get('tx')!)}`
      : targetLesson
      ? `#/lesson/${targetLesson.key}`
      : targetBook
        ? bookHref(targetBook)
        : sp.speaker
          ? `#/speaker/${sp.speaker}`
          : view === 'resources' || view === 'extra'
            ? '#/extra'
            : isShortPath || wantLessonKey || wantBookKey
              ? '#/missing'
              : location.hash;
    const embedPrefix = qs.get('embed') === '1' ? '/?embed=1' : '/';
    history.replaceState(null, '', `${embedPrefix}${targetHash || ''}`);
  }

  player.rebindCurrentFromCatalog();
  player.warmIdle();
  const aiUrl = deepRouteUrl || url;
  if (aiUrl.search.length > 1 || 'modelContext' in navigator) {
    void loadAiMod().then((m) =>
      m.handleAiDeepLinkAndWebMcp({
        url: aiUrl,
        catalog,
        player,
        toast,
        targetLesson,
        openTranscript: (lsn) => {
          const item = (lsn as typeof targetLesson) || targetLesson;
          if (item) void tscript.show(item);
        },
      }),
    );
  }
  nav.stack = isRootRoute() ? [location.hash || '#/'] : [parseRoute().name === 'theology' ? (parseRoute().arg ? '#/theology' : '#/extra') : '#/', location.hash];
  if (needFinalRender) render();

  // 首屏渲染完毕后再延迟调度边缘探测、同系列推荐与提醒续订（彻底让出前 1.5s 带宽与主线程）
  if (sync.user) {
    scheduleIdle(() => {
      void sync.syncNow(store);
      void readingPlanFeed.load(sync.session?.token);
    }, 300);
  }
  scheduleIdle(() => {
    void loadDetailMod();
    void refreshEndpoints().then(async (audioHostChanged) => {
      if (audioHostChanged) scheduleRender();
      void sync.recordVisit().catch(() => {});
    });
    resumeEmailLogin(sync);
    if (!sync.user) {
      lastVisSsoAt = Date.now();
      void sync.syncPassportSso().then(() => {
        void readingPlanFeed.load(sync.session?.token);
      });
    }
    void siblingApps.load();
    void refreshPushState(false).then(() => {
      if (pushUi.state === 'on') void sync.refreshPushIfEnabled();
    });
  }, 1500);
  document.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement | null)?.closest?.('a[data-sso-link]') as HTMLAnchorElement | null;
    if (!a || !sync.session?.token || a.href.includes('apps.apple.com') || a.href.includes('play.google.com')) return;
    e.preventDefault();
    const rawHref = a.href;
    void fetch('https://sync.askbible.me/v1/auth/sso/ticket', {
      method: 'POST',
      credentials: 'include',
      headers: { Authorization: `Bearer ${sync.session.token}`, Accept: 'application/json' },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.ok && j.ticket) {
          const u = new URL(rawHref);
          const hp = new URLSearchParams(u.hash.replace(/^#/, ''));
          hp.set('sso', j.ticket);
          u.hash = hp.toString();
          window.open(u.toString(), '_blank', 'noopener');
        } else {
          window.open(rawHref, '_blank', 'noopener');
        }
      })
      .catch(() => {
        window.open(rawHref, '_blank', 'noopener');
      });
  });
  window.addEventListener('tingdao:session-sync', () => {
    if (sync.syncFromNativeSession()) {
      if (sync.user) void sync.syncNow(store);
      scheduleRender();
    }
  });
  const initRoute = parseRoute().name;
  const needEnglishNow =
    ui.english &&
    (initRoute === 'search' ||
      (initRoute === 'books' && ui.category === '英文') ||
      Boolean(wantLessonKey && !catalog.lessonByAnyKey(wantLessonKey)) ||
      Boolean(wantBookKey && !catalog.booksByKey.has(wantBookKey)) ||
      store.history.some(([id]) => !catalog.lessonsById.has(id)));
  if (needEnglishNow) void catalog.ensureEnglish();
}

void boot();

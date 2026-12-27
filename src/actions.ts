// 听到（Tingdao）v2 全局事件委托（搜索输入、D-65 课程行同步起播、全站 data-action 分发）

import { fetchStoreVersion, renderUpdateSheet } from './app-update.ts';
import type { PackState, StoreInfo } from './app-update.ts';
import { ENDPOINTS } from './endpoints.ts';
import { PROD_ORIGIN } from './catalog.ts';
import { beginEmailLogin, openAskbibleLogin } from './email-login.ts';
import { likesCache, topicClicksCache } from './feeds.ts';
import { getNativeHost, getPackChannel, setPackChannel, triggerHaptic, triggerNativePackCheck } from './native-bridge.ts';
import {
  $player,
  $sheet,
  $view,
  applyFontTier,
  applyPalette,
  applyTheme,
  catalog,
  ensureOfflineMod,
  goBack,
  loadAiMod,
  offlineUi,
  parseRoute,
  player,
  pushUi,
  refreshPushState,
  renderNow,
  renderSearchResultsFn,
  renderTransition,
  store,
  sync,
  toast,
  ui,
  updateUi, APP_SEMVER,
} from './runtime.ts';
import {
  closePlayerOverlay,
  closeSheet,
  namePicker,
  openLoginSheet,
  openNameSheet,
  openNoteSheet,
  openPlayerOverlay,
  openSheet,
  renderNameSheet,
  renderPlayerOverlay,
  reportController,
  shareSheet,
  tscript,
} from './sheets-and-player.ts';
import { readLocal, writeLocal } from './store.ts';
import { generateNicknames } from './sync.ts';
import { copyToClipboard } from './transcript.ts';
import { BOOKTAB_KEY, BROWSE_KEY, CATEGORY_KEY, ENGLISH_KEY, FONT_KEY, PALETTE_KEY, SPEAKER_KEY, SPEAKER_LANG_KEY, THEME_KEY, shareGenericUrl } from './ui-kit.ts';

export function bindGlobalActions(): void {
  const paintSearch = (q = ui.query) => {
    const resEl = document.getElementById('search-results');
    if (resEl) resEl.innerHTML = renderSearchResultsFn(q);
  };
  const playAndOpen = (l: ReturnType<typeof catalog.lessonByAnyKey>) => {
    if (!l) return;
    if (player.isCurrent(l)) {
      if (!player.isPlaying) player.resume();
    } else player.play(l);
    if ($player.hidden) openPlayerOverlay();
    else renderPlayerOverlay();
  };

  // 搜索实时输入与下拉筛选（避开输入法组字中间态并轻防抖，保持 0 卡顿）
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let searchComposing = false;
  const applySearchInput = (val: string, immediate = false) => {
    ui.query = val;
    ui.searchLimit = 60;
    const clr = $view.querySelector<HTMLElement>('.clear-btn');
    if (clr) clr.hidden = !val;
    if (searchTimer) clearTimeout(searchTimer);
    if (immediate || !val.trim()) paintSearch(val);
    else searchTimer = setTimeout(() => paintSearch(val), 85);
  };
  document.addEventListener('compositionstart', (e) => {
    if ((e.target as HTMLElement | null)?.id === 'search-input') searchComposing = true;
  });
  document.addEventListener('compositionend', (e) => {
    const t = e.target as HTMLInputElement | null;
    if (t?.id === 'search-input') {
      searchComposing = false;
      applySearchInput(t.value, true);
    }
  });
  document.addEventListener('input', (e) => {
    const t = e.target as HTMLElement | null;
    if (t?.id === 'search-input' && !searchComposing) {
      applySearchInput((t as HTMLInputElement).value);
    }
  });

  document.addEventListener('change', (e) => {
    const sel = (e.target as HTMLElement | null)?.closest?.('select[data-filter]') as HTMLSelectElement | null;
    if (!sel) return;
    if (sel.dataset.filter === 'voice-verse') {
      location.hash = `#/voices/${sel.dataset.ref}${sel.value ? `.${sel.value}` : ''}`;
      return;
    }
    if (sel.dataset.filter === 'speaker') ui.searchSpeaker = sel.value;
    if (sel.dataset.filter === 'edition') ui.searchEdition = sel.value;
    ui.searchLimit = 60;
    paintSearch();
  });

  document.addEventListener(
    'pointerdown',
    (e) => {
      const t = e.target as HTMLElement | null;
      const a = t?.closest('a[href^="#/lesson/"]');
      const k = a ? a.getAttribute('href')!.slice(9) : t?.closest('[data-action="play"],[data-action="open-lesson"],[data-action="play-at"]')?.getAttribute('data-id');
      if (k) player.prewarm(catalog.lessonByAnyKey(k));
      else if (t?.closest('[data-action="toggle"]') && player.current && !player.isPlaying) player.prewarm(player.current);
    },
    { passive: true },
  );

  // D-65：点击课程行直达播放页并立刻起播（保证 WebKit 用户手势同步调起 audio.play）
  document.addEventListener(
    'click',
    (e) => {
      const a = (e.target as HTMLElement | null)?.closest?.('a[href^="#/lesson/"]') as HTMLAnchorElement | null;
      if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const l = catalog.lessonByAnyKey(a.getAttribute('href')!.slice('#/lesson/'.length));
      if (!l?.audioUrl) return;
      e.preventDefault();
      e.stopPropagation();
      playAndOpen(l);
    },
    true,
  );

  document.addEventListener('click', async (e) => {
    const target = e.target as HTMLElement | null;
    if (!target || target.closest('a.tscript-a')) return;
    if (target.closest('[data-pause-audio]') && player.isPlaying) player.pause();

    const el = target.closest('[data-action]') as HTMLElement | null;
    if (!el || (el as HTMLButtonElement).disabled) return;
    const action = el.dataset.action!;
    const id = el.dataset.id || '';
    const v = el.dataset.v || '';

    switch (action) {
      case 'back':
        goBack();
        return;
      case 'play': {
        e.stopPropagation();
        const l = catalog.lessonByAnyKey(id) || (player.current?.key === id ? player.current : null);
        if (l) player.play(l);
        return;
      }
      case 'play-at': {
        const l = catalog.lessonByAnyKey(id);
        if (l) player.play(l, Number(el.dataset.t) || 0);
        return;
      }
      case 'toggle':
        e.stopPropagation();
        player.toggle();
        return;
      case 'open-lesson':
        playAndOpen(catalog.lessonByAnyKey(id));
        return;
      case 'open-player':
        openPlayerOverlay();
        return;
      case 'close-player':
        closePlayerOverlay();
        return;
      case 'toggle-video':
        if (ui.videoKey === id) {
          ui.videoKey = '';
          ui.videoPinned = false;
        } else {
          if (player.isPlaying) player.pause();
          ui.videoKey = id;
          ui.videoPinned = false;
        }
        if (!$player.hidden) renderPlayerOverlay();
        else renderNow();
        return;
      case 'pin-video':
        ui.videoPinned = !ui.videoPinned;
        renderNow();
        return;
      case 'close-video':
        ui.videoKey = '';
        ui.videoPinned = false;
        if (!$player.hidden) renderPlayerOverlay();
        else renderNow();
        return;
      case 'player-go':
        closePlayerOverlay(true);
        location.hash = el.dataset.href || '#/';
        return;
      case 'back15':
        e.stopPropagation();
        player.skip(-15);
        return;
      case 'fwd15':
        e.stopPropagation();
        player.skip(15);
        return;
      case 'fwd30':
        e.stopPropagation();
        player.skip(30);
        return;
      case 'rate':
        player.cycleRate();
        return;
      case 'next':
        player.playNext();
        return;
      case 'switch-line':
        player.switchLine();
        return;
      case 'switch-alt':
        player.switchAlt(el.dataset.label || '');
        return;
      case 'open-transcript': {
        const l = catalog.lessonByAnyKey(id) || player.current;
        if (l) void tscript.show(l);
        return;
      }
      case 'close-transcript':
        tscript.close(false, !$player.hidden);
        return;
      case 'tscript-top':
        tscript.toTop();
        return;
      case 'tscript-toggle':
        if (player.isCurrent(tscript.lesson)) player.toggle();
        else if (tscript.lesson) player.play(tscript.lesson);
        return;
      case 'tscript-seek': {
        if (tscript.fixMode) {
          tscript.reportAt(Number(el.dataset.i), target);
          return;
        }
        if (tscript.pressed) {
          tscript.pressed = false;
          return;
        }
        if (!tscript.follow) return;
        if (tscript.seekTimer) clearTimeout(tscript.seekTimer);
        const sec = Number(el.dataset.t) || 0;
        // 播放中延迟 230ms 避让双击收藏；暂停态 0ms 同步起播以通过 WebKit 自动播放手势校验
        if (player.isCurrent(tscript.lesson) && player.isPlaying) {
          tscript.seekTimer = setTimeout(() => tscript.seekTo(sec), 230);
        } else {
          tscript.seekTo(sec);
        }
        return;
      }
      case 'tscript-follow':
        tscript.follow = !tscript.follow;
        el.setAttribute('aria-checked', String(tscript.follow));
        el.querySelector('b')!.textContent = tscript.follow ? '开' : '关';
        document.getElementById('tscript-list')?.classList.toggle('follow', tscript.follow);
        tscript.atTop = false;
        tscript.renderBar();
        if (tscript.follow) {
          tscript.activeIdx = -1;
          tscript.syncActive();
        }
        return;
      case 'tscript-fixmode':
        tscript.fixMode = !tscript.fixMode;
        if (tscript.fixMode) toast('点有问题的那一句');
        tscript.render(tscript.rawSegs);
        return;
      case 'tscript-fix-close':
        tscript.fixing = -1;
        tscript.render(tscript.rawSegs);
        return;
      case 'tscript-fix-submit':
        await tscript.submitFix();
        return;
      case 'report-here':
        reportController.fromPlayer();
        return;
      case 'report-send':
        await reportController.send(v);
        return;
      case 'report-edit': {
        const idx = reportController.ctx?.seg;
        if (idx == null) return;
        if (!sync.user) {
          tscript.openFix(idx);
          return;
        }
        closeSheet();
        tscript.openFix(idx);
        return;
      }
      case 'fav': {
        const l = catalog.lessonByAnyKey(id);
        if (l) store.toggleFavorite(l.id);
        return;
      }
      case 'fav-current':
        if (player.current) store.toggleFavorite(player.current.id);
        return;
      case 'like': {
        const l = catalog.lessonByAnyKey(id);
        if (l) await likesCache.toggle(l.id);
        return;
      }
      case 'like-current':
        if (player.current) await likesCache.toggle(player.current.id);
        return;
      case 'del-mark': {
        const l = catalog.lessonByAnyKey(id);
        const m = l && store.s.marks.find((x) => x.lessonId === l.id && store.markKey(x) === v);
        if (m) store.removeMark(m);
        return;
      }
      case 'note':
        openNoteSheet();
        return;
      case 'save-note': {
        const lid = $sheet.dataset.noteLesson || '';
        const at = Number($sheet.dataset.noteAt) || 0;
        const txt = (document.getElementById('note-text') as HTMLTextAreaElement | null)?.value || '';
        store.addNote(lid, at, txt);
        toast('已记下');
        closeSheet();
        return;
      }
      case 'del-note':
        if (confirm('确定删除这条笔记？')) store.deleteNote(v);
        return;
      case 'speaker':
        ui.speaker = v;
        writeLocal(SPEAKER_KEY, v);
        renderTransition();
        return;
      case 'speaker-lang':
        ui.speakerLang = v === 'en' ? 'en' : 'zh';
        writeLocal(SPEAKER_LANG_KEY, ui.speakerLang);
        if (ui.speakerLang === 'en' && !catalog.englishLoaded) void catalog.ensureEnglish();
        renderTransition();
        return;
      case 'browse':
      case 'browse-more': // 首页入口卡 / 书卷页顶部：按圣经、按主题、更多；browse-more 带分类（主日、专辑…）直达
        ui.browse = action === 'browse' ? v : 'more';
        if (action === 'browse-more') [ui.category, ui.speaker] = [v, ''];
        writeLocal(BROWSE_KEY, ui.browse), writeLocal(CATEGORY_KEY, ui.category), writeLocal(SPEAKER_KEY, ui.speaker);
        if (/^#\/books/.test(location.hash)) renderTransition();
        else location.hash = '#/books';
        return;
      case 'category':
        ui.category = v;
        writeLocal(CATEGORY_KEY, v);
        renderTransition();
        return;
      case 'albums-open':
        ui.albumTab = v;
        location.hash = '#/albums';
        return;
      case 'albums-tab':
        ui.albumTab = v;
        renderTransition();
        return;
      case 'book-tab':
        ui.bookTab = v;
        writeLocal(BOOKTAB_KEY, v);
        renderTransition();
        return;
      case 'book-speaker': {
        const cut = v.indexOf('|');
        ui.bookSpeaker.set(v.slice(0, cut), v.slice(cut + 1));
        renderTransition();
        return;
      }
      case 'chapter': {
        const cut = v.lastIndexOf('|');
        ui.chapter.set(v.slice(0, cut), v.slice(cut + 1));
        renderTransition();
        return;
      }
      case 'expand':
        ui.expanded.add(v);
        renderTransition();
        return;
      case 'sp-series':
        if (ui.expanded.has(v)) ui.expanded.delete(v);
        else ui.expanded.add(v);
        renderTransition();
        return;
      case 'copy-guide-link': {
        const link = `${PROD_ORIGIN}/?route=${encodeURIComponent(`#/guide/${id}`)}`;
        await copyToClipboard(link);
        toast('链接已复制');
        return;
      }
      case 'share': {
        const { name, arg } = parseRoute();
        if (name === 'lesson' || name === 'guide') {
          const l = catalog.lessonByAnyKey(arg);
          if (l) shareSheet.open(l);
          return;
        }
        if (name === 'book') {
          const b = catalog.bookByArg(arg);
          if (b) await shareGenericUrl(`${b.name} · 听到`, catalog.shortShareUrl('b', b.key, PROD_ORIGIN) || `${PROD_ORIGIN}/?b=${b.key}`, toast);
          return;
        }
        if (name === 'speaker') {
          const sp = catalog.speakerByArg(arg);
          if (sp) await shareGenericUrl(`${sp.fullName} · 听到`, catalog.shortShareUrl('s', sp.key, PROD_ORIGIN) || `${PROD_ORIGIN}/?route=${encodeURIComponent(location.hash || `#/speaker/${sp.key}`)}`, toast);
          return;
        }
        const shareUrl = location.hash?.startsWith('#/') ? `${PROD_ORIGIN}/?route=${encodeURIComponent(location.hash)}` : `${PROD_ORIGIN}/`;
        await shareGenericUrl(document.title, shareUrl, toast);
        return;
      }
      case 'share-current':
        if (player.current) shareSheet.open(player.current);
        return;
      case 'share-pick':
        await shareSheet.pick(v);
        return;
      case 'topic':
        topicClicksCache.hit(v);
        ui.query = v;
        ui.searchSpeaker = '';
        ui.searchEdition = '';
        ui.searchLimit = 60;
        renderNow();
        return;
      case 'clear-search':
        ui.query = '';
        renderNow();
        document.getElementById('search-input')?.focus();
        return;
      case 'search-more':
        ui.searchLimit += 60;
        paintSearch();
        return;
      case 'auto-next':
        store.s.autoNext = !store.s.autoNext;
        store.commit(false);
        if (!$player.hidden) renderPlayerOverlay();
        return;
      case 'font-tier': {
        const v = el.dataset.v;
        const tier = (v === 'sm' || v === 'lg' || v === 'xl' ? v : 'md') as 'sm' | 'md' | 'lg' | 'xl';
        writeLocal(FONT_KEY, tier);
        store.s.bigType = tier === 'lg' || tier === 'xl';
        applyFontTier(tier);
        store.commit(false);
        renderNow();
        return;
      }
      case 'english':
        ui.english = !ui.english;
        writeLocal(ENGLISH_KEY, ui.english);
        if (!ui.english && ui.category === '英文') {
          ui.category = '新约';
          writeLocal(CATEGORY_KEY, '新约');
        }
        if (ui.english) void catalog.ensureEnglish();
        renderNow();
        return;
      case 'theme': {
        const order = ['system', 'light', 'dark'];
        const next = order[(order.indexOf(readLocal(THEME_KEY, 'system')) + 1) % order.length];
        writeLocal(THEME_KEY, next);
        applyTheme(next);
        renderNow();
        return;
      }
      case 'palette': {
        const v = el.dataset.v;
        const p = v === 'rose' ? 'rose' : 'parchment';
        try {
          if (p === 'parchment') localStorage.removeItem(PALETTE_KEY);
          else writeLocal(PALETTE_KEY, p);
          localStorage.removeItem('women-palette-v1');
          localStorage.removeItem('men-palette-v1');
        } catch {}
        applyPalette(p);
        applyTheme(readLocal(THEME_KEY, 'system'));
        renderNow();
        return;
      }
      case 'ai-connect': {
        void loadAiMod().then((m) =>
          m.openAiConnectSheet({
            apiBase: ENDPOINTS.api,
            token: sync.session?.token || null,
            openSheet,
            closeSheet,
            openLogin: openLoginSheet,
            toast,
            copy: copyToClipboard,
            syncNow: () => sync.syncNow(store),
            catalog,
            player,
          }),
        );
        return;
      }
      case 'check-update': {
        if (updateUi.busy) return;
        updateUi.busy = true;
        renderNow();
        try {
          const prevSha = catalog.zhSha256;
          const nativeHost = getNativeHost();
          let appUpdated = false;
          let packStaged = false;
          let packTimedOut = false;
          // iOS 原生 App：同时去 App Store 核对商店版本（D-544）；失败得到 undefined，界面要明说没查成，不能说已是最新
          const isIosApp = nativeHost?.platform === 'ios';
          const storeP: Promise<StoreInfo | null | undefined> = isIosApp ? fetchStoreVersion().catch(() => undefined) : Promise.resolve(null);

          const checkShell = async (): Promise<boolean> => {
            if (nativeHost?.packStore) {
              return new Promise<boolean>((resolve) => {
                const timer = window.setTimeout(() => {
                  packTimedOut = true;
                  window.removeEventListener('tingdao:pack-update', onPack as EventListener);
                  resolve(false);
                }, 10000);
                const onPack = (ev: Event) => {
                  window.clearTimeout(timer);
                  window.removeEventListener('tingdao:pack-update', onPack as EventListener);
                  const st = (ev as CustomEvent<{ status?: string }>).detail?.status;
                  if (st === 'staged') packStaged = true;
                  resolve(st === 'applied' || st === 'staged');
                };
                window.addEventListener('tingdao:pack-update', onPack as EventListener);
                if (!triggerNativePackCheck(true)) {
                  window.clearTimeout(timer);
                  window.removeEventListener('tingdao:pack-update', onPack as EventListener);
                  resolve(false);
                }
              });
            }
            let hasNewBundle = false;
            try {
              const curVer = document.querySelector('script[src*="app.js?v="]')?.getAttribute('src')?.split('?v=')[1]?.split('&')[0] || '';
              const sig = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(8000) : undefined;
              const mRes = await fetch(`/pack-manifest.json?fresh=${Date.now()}`, { cache: 'no-store', signal: sig });
              if (mRes.ok) {
                const m = (await mRes.json()) as { bundleId?: string };
                if (m?.bundleId && curVer && m.bundleId !== curVer) hasNewBundle = true;
              }
            } catch {}
            if ('serviceWorker' in navigator) {
              try {
                const reg = await Promise.race([
                  navigator.serviceWorker.getRegistration(),
                  new Promise<undefined>((r) => setTimeout(() => r(undefined), 3000)),
                ]);
                if (reg) {
                  await Promise.race([reg.update(), new Promise((r) => setTimeout(r, 4000))]).catch(() => {});
                  if (reg.waiting) {
                    hasNewBundle = true;
                    reg.waiting.postMessage({ type: 'SKIP_WAITING' });
                  }
                }
              } catch {}
            }
            if (hasNewBundle && 'caches' in window) {
              try {
                const keys = await caches.keys();
                await Promise.all(keys.filter((k) => k.startsWith('tingdao-shell-')).map((k) => caches.delete(k)));
              } catch {}
            }
            return hasNewBundle;
          };

          const [ok, shellNew, store] = await Promise.all([catalog.syncLatest(true), checkShell(), storeP]);
          appUpdated = shellNew;
          if (ui.english) void catalog.ensureEnglish();
          updateUi.lastAt = Date.now();
          writeLocal('tingdao_last_update_check', String(updateUi.lastAt));
          if (isIosApp && !(appUpdated && !packStaged && !player.isPlaying)) {
            // 原生 iOS：始终给出「当前版本 / 商店最新 / 热更包版本」三项，让用户自己核对
            const packState: PackState = packTimedOut ? 'timeout' : packStaged ? 'staged' : appUpdated ? 'applied' : 'latest';
            const showSheet = (html: string): void => {
              // 「再查一次」时面板还开着：只换内容，不再多压一层历史
              if ($sheet.hidden) openSheet(html);
              else ($sheet.querySelector('.sheet-panel') as HTMLElement).innerHTML = html;
            };
            showSheet(
              renderUpdateSheet({
                appVersion: nativeHost?.appVersion || undefined,
                appBuild: nativeHost?.appBuild || undefined,
                webVersion: APP_SEMVER,
                packId: nativeHost?.bundleId || '',
                packState,
                store,
              }),
            );
          } else if (appUpdated) {
            if (player.isPlaying || packStaged) {
              toast('新版本已就绪，暂停或切后台后自动切换');
            } else {
              toast('发现新版本，正在为您刷新…');
              setTimeout(() => location.reload(), 450);
            }
          } else if (ok && prevSha && catalog.zhSha256 !== prevSha) {
            toast('已同步最新讲道目录');
          } else if (ok) {
            toast('当前已是最新版本');
          } else {
            toast('检查更新超时，请检查网络后再试');
          }
        } finally {
          updateUi.busy = false;
          renderNow();
        }
        return;
      }
      case 'toggle-pack-channel': {
        if (!getNativeHost()?.packStore) return;
        const win = window as unknown as { __tdChTaps?: number[] };
        const now = Date.now();
        win.__tdChTaps = (win.__tdChTaps || []).filter((t) => now - t < 2500).concat(now);
        if (win.__tdChTaps.length < 5) return;
        win.__tdChTaps = [];
        const nextCh = getPackChannel() === 'preview' ? 'stable' : 'preview';
        setPackChannel(nextCh);
        triggerHaptic('light');
        toast(`已切换至 ${nextCh} 通道`);
        renderNow();
        return;
      }
      case 'reminders': {
        if (pushUi.busy) return;
        pushUi.busy = true;
        pushUi.error = '';
        const turningOn = pushUi.state !== 'on';
        renderNow();
        try {
          if (turningOn) await sync.enablePush();
          else await sync.disablePush();
        } catch (err: unknown) {
          const code = err instanceof Error ? err.message : '';
          pushUi.error =
            code === 'denied'
              ? '通知权限已被拒绝，请在系统设置中允许'
              : code === 'need-install'
                ? '请先把「听到」添加到主屏幕再开启'
                : '设置未完成，请稍后再试';
        } finally {
          pushUi.busy = false;
          await refreshPushState(false);
          renderNow();
        }
        return;
      }
      case 'close-sheet':
        closeSheet();
        return;
      case 'login':
        openLoginSheet();
        return;
      case 'askbible-login':
        openAskbibleLogin();
        return;
      case 'email-login': {
        const email = ((document.getElementById('login-email') as HTMLInputElement | null)?.value || '').trim();
        const st = document.getElementById('login-status');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          if (st) st.textContent = '请输入有效的邮箱地址';
          return;
        }
        (el as HTMLButtonElement).disabled = true;
        if (st) st.textContent = '正在发送…';
        try {
          const sent = await sync.sendEmailCode(email);
          if (st) st.textContent = `登录邮件已发到 ${email}`;
          if (sent.pendingId && sent.pick) beginEmailLogin(sync, { pendingId: sent.pendingId, pick: sent.pick, email });
          el.textContent = '重新发送';
          // 有配对数字 = 只走「确认登录」，邮件里没有验证码（JOSHUA 2026-12-02），不露验证码框
          const linkOnly = Boolean(sent.pendingId && sent.pick);
          const codeInput = document.getElementById('login-code');
          const verBtn = $sheet.querySelector<HTMLElement>('[data-action="email-verify"]');
          if (linkOnly) {
            if (codeInput) codeInput.hidden = true;
            if (verBtn) verBtn.hidden = true;
          } else if (codeInput) {
            codeInput.hidden = false;
            codeInput.focus();
            if (verBtn) verBtn.hidden = false;
          }
        } catch (err: unknown) {
          if (st) st.textContent = `发送失败：${err instanceof Error ? err.message : '请稍后重试'}`;
        } finally {
          (el as HTMLButtonElement).disabled = false;
        }
        return;
      }
      case 'email-verify': {
        const email = ((document.getElementById('login-email') as HTMLInputElement | null)?.value || '').trim();
        const code = ((document.getElementById('login-code') as HTMLInputElement | null)?.value || '').replace(/\s+/g, '');
        const st = document.getElementById('login-status');
        if (!/^\d{6}$/.test(code)) {
          if (st) st.textContent = '请输入 6 位数字验证码';
          return;
        }
        (el as HTMLButtonElement).disabled = true;
        if (st) st.textContent = '正在验证…';
        try {
          await sync.verifyEmailCode(email, code);
        } catch (err: unknown) {
          if (st) st.textContent = `登录失败：${err instanceof Error ? err.message : '验证码有误'}`;
        } finally {
          (el as HTMLButtonElement).disabled = false;
        }
        return;
      }
      case 'sync':
        await sync.syncNow(store);
        return;
      case 'rename':
        await openNameSheet(false);
        return;
      case 'pick-name': {
        const inp = document.getElementById('name-input') as HTMLInputElement | null;
        if (inp) inp.value = v;
        document.querySelectorAll('.name-pick').forEach((b) => b.classList.toggle('on', b === el));
        return;
      }
      case 'reroll-names':
        namePicker.list = await generateNicknames(6, (xs) => sync.checkTakenNames(xs), namePicker.list);
        renderNameSheet();
        return;
      case 'save-name': {
        const val = String((document.getElementById('name-input') as HTMLInputElement | null)?.value || '').trim().slice(0, 16);
        if (!val) {
          toast('名字不能为空');
          return;
        }
        try {
          const saved = await sync.setNick(val);
          store.s.displayName = saved;
          store.commit(false);
          closeSheet();
          toast(`名字已更新为「${saved}」`);
        } catch (err: unknown) {
          toast(err instanceof Error ? err.message : '保存未成功，请换个名字试试');
        }
        return;
      }
      case 'sign-out':
        await sync.signOut();
        toast('已退出登录');
        return;
      case 'delete-account':
        if (confirm('确定删除你的听到云端账号及同步记录？本机进度仍会保留。')) {
          await sync.deleteAccount();
          toast('云端账号数据已删除');
        }
        return;
      case 'dl': {
        const l = id ? catalog.lessonByAnyKey(id) : player.current;
        const rk = l ? tscript.keyFor(l) : null;
        void ensureOfflineMod().then((m) =>
          m.handleDownloadAction({
            v,
            lesson: l,
            alt: player.alt,
            audioUrl: l ? player.resolveSrc(l) : '',
            readingKey: rk,
            readingUrl: rk ? `${ENDPOINTS.audio}reading/${encodeURIComponent(rk)}.json${l?.tsv ? `?v=${encodeURIComponent(l.tsv)}` : ''}` : null,
            activeMap: offlineUi.active,
            toast,
            render: renderNow,
            playLesson: (item, alt) => {
              if (alt !== player.alt) {
                player.alt = alt;
                writeLocal('tingdao-audio-alt-v1', alt);
              }
              playAndOpen(catalog.lessonByAnyKey(item.key) || (item as NonNullable<ReturnType<typeof catalog.lessonByAnyKey>>));
            },
          }),
        );
        return;
      }
    }
  });
}

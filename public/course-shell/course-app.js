(function () {
  'use strict';

  var cfg, META, LESSONS, TOTAL, KEYS, ui, R;
  var state = {
    current: 0,
    leaderMode: true,
    scripturesOpen: true,
    openRelated: [],
    doneSet: {},
    notes: {},
    icePicks: {},
    cuvData: null,
    cuvPromise: null
  };

  function $(id) { return document.getElementById(id); }

  function readLS(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (raw == null) return fallback;
      try { return JSON.parse(raw); } catch (e) { return raw; }
    } catch (err) { return fallback; }
  }
  function writeLS(key, val) {
    try { localStorage.setItem(key, typeof val === 'string' ? val : JSON.stringify(val)); } catch (err) {}
  }

  function syncMetaThemeColor() {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    var cream = getComputedStyle(document.documentElement).getPropertyValue('--cream').trim();
    if (cream) meta.content = cream;
  }

  var FONT_SCALES = { sm: 0.92, md: 1.0, lg: 1.15, xl: 1.28 };
  var STUDY_KEY = 'tingdao-study-v1';

  function currentFontTier() {
    var globalTier = KEYS.globalFont ? readLS(KEYS.globalFont, '') : '';
    if (typeof globalTier === 'string' && FONT_SCALES[globalTier]) return globalTier;
    var localTier = KEYS.font ? readLS(KEYS.font, '') : '';
    if (typeof localTier === 'string' && FONT_SCALES[localTier]) return localTier;
    var study = readLS(STUDY_KEY, null);
    return study && typeof study === 'object' && study.bigType ? 'lg' : 'md';
  }

  function applyFontTier(tier, persist) {
    var t = FONT_SCALES[tier] ? tier : 'md';
    var scale = FONT_SCALES[t];
    var root = document.documentElement;
    root.style.setProperty('--reader-scale', scale.toFixed(2));
    root.setAttribute('data-font', t);
    root.setAttribute('data-font-tier', t);
    root.classList.toggle('big', t === 'lg' || t === 'xl');
    if (persist) {
      if (KEYS.globalFont) writeLS(KEYS.globalFont, t);
      if (KEYS.font) writeLS(KEYS.font, t);
      var study = readLS(STUDY_KEY, null);
      if (study && typeof study === 'object') {
        study.bigType = (t === 'lg' || t === 'xl');
        writeLS(STUDY_KEY, study);
      }
    }
    document.querySelectorAll('[data-font-tier]').forEach(function (b) {
      var on = b.getAttribute('data-font-tier') === t;
      b.classList.toggle('is-active', on);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function applyTheme(choice, persist) {
    var mode = choice === 'dark' || choice === 'light' ? choice : 'system';
    var isDark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    if (persist) writeLS(KEYS.theme, mode);
    document.querySelectorAll('[data-theme-choice]').forEach(function (b) {
      var on = b.getAttribute('data-theme-choice') === mode;
      b.classList.toggle('is-active', on);
      b.classList.toggle('on', on);
    });
    syncMetaThemeColor();
    try {
      var h = window.__TINGDAO_NATIVE__;
      if (h && h.setTheme) h.setTheme(isDark, mode);
      else if (window.TingdaoAndroid && window.TingdaoAndroid.setThemeMode) window.TingdaoAndroid.setThemeMode(mode);
      else if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.tingdao) {
        window.webkit.messageHandlers.tingdao.postMessage({ type: 'setTheme', dark: isDark, mode: mode });
      }
    } catch (e) {}
  }

  function applyPalette(p, persist) {
    var fallback = cfg.defaultPalette === 'rose' ? 'rose' : 'parchment';
    var palette = p === 'parchment' || p === 'rose' ? p : fallback;
    if (palette === 'parchment') document.documentElement.removeAttribute('data-palette');
    else document.documentElement.setAttribute('data-palette', palette);
    if (persist) writeLS(KEYS.palette, palette);
    document.querySelectorAll('[data-palette-choice]').forEach(function (b) {
      var on = b.getAttribute('data-palette-choice') === palette;
      b.classList.toggle('is-active', on);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    syncMetaThemeColor();
  }

  function syncAppearanceFromStorage() {
    applyFontTier(currentFontTier(), false);
    applyTheme(readLS(KEYS.theme, 'system'), false);
    applyPalette(readLS(KEYS.palette, cfg.defaultPalette || 'parchment'), false);
  }

  function initAppearance() {
    syncAppearanceFromStorage();
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq && mq.addEventListener) {
      mq.addEventListener('change', function () {
        if (readLS(KEYS.theme, 'system') === 'system') applyTheme('system', false);
      });
    }
    window.addEventListener('pageshow', syncAppearanceFromStorage);
    window.addEventListener('storage', syncAppearanceFromStorage);
  }

  function loadCuvScriptures() {
    if (state.cuvData) return Promise.resolve(state.cuvData);
    if (state.cuvPromise) return state.cuvPromise;
    var av = document.documentElement.getAttribute('data-asset-v') || '';
    var url = 'scriptures-cuv.json' + (av ? ('?v=' + encodeURIComponent(av)) : '');
    state.cuvPromise = fetch(url)
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { state.cuvData = j && j.refs ? j.refs : {}; return state.cuvData; })
      .catch(function () { return null; });
    return state.cuvPromise;
  }

  function findScriptureEntry(ref) {
    if (!state.cuvData) return null;
    if (state.cuvData[ref]) return state.cuvData[ref];
    var norm = String(ref).replace(/\s+/g, '');
    var keys = Object.keys(state.cuvData);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].replace(/\s+/g, '') === norm) return state.cuvData[keys[i]];
    }
    return null;
  }

  function formatScriptureHtml(ref) {
    var mergedVerseRe = /^[\s]*(?:[并並併][于於]上[节節][。.]?|[（(][见見]上[节節][）)][。.]?)[\s]*$/;
    var collapseMergedPairs = function (pairs) {
      var out = [];
      (pairs || []).forEach(function (pair) {
        var label = String(pair[0]);
        var text = String(pair[1] == null ? '' : pair[1]);
        if (mergedVerseRe.test(text) && out.length > 0) {
          var prev = out[out.length - 1];
          var startPart = String(prev[0]).split(/[-–]/)[0];
          var endParts = label.split(/[-–]/);
          var endPart = endParts[endParts.length - 1];
          prev[0] = startPart + '-' + endPart;
          return;
        }
        out.push([pair[0], text]);
      });
      return out;
    };
    var entry = findScriptureEntry(ref);
    if (!entry || !Array.isArray(entry.segments) || !entry.segments.length) {
      return '<p class="verse-line">离线和合本经文未命中「' + R.esc(ref) + '」，请翻阅手边圣经或主站书卷查看。</p>';
    }
    var collapsedSegments = entry.segments.map(function (seg) {
      return { chapter: seg.chapter, verses: collapseMergedPairs(seg.verses) };
    });
    var chapters = [];
    var totalVerses = 0;
    collapsedSegments.forEach(function (seg) {
      var ch = String(seg.chapter);
      if (chapters.indexOf(ch) < 0) chapters.push(ch);
      totalVerses += seg.verses.length;
    });
    var isMultiChapter = chapters.length > 1;
    var isSingleVerse = !isMultiChapter && totalVerses === 1;
    var html = '';
    var lastChapter = null;
    collapsedSegments.forEach(function (seg, segIdx) {
      var ch = String(seg.chapter);
      if (isMultiChapter && ch !== lastChapter) {
        html += '<p class="verse-chapter">第 ' + R.esc(seg.chapter) + ' 章</p>';
        lastChapter = ch;
      }
      seg.verses.forEach(function (pair, vIdx) {
        if (isSingleVerse) {
          html += '<p class="verse-line">' + R.esc(pair[1]) + '</p>';
        } else {
          var cls = (!isMultiChapter && segIdx > 0 && vIdx === 0) ? 'verse-line verse-gap' : 'verse-line';
          html += '<p class="' + cls + '"><span class="verse-num">' + R.esc(pair[0]) + '</span>' + R.esc(pair[1]) + '</p>';
        }
      });
    });
    return html;
  }

  function refreshInlineScriptures() {
    document.querySelectorAll('.scripture-inline-verses[data-ref]').forEach(function (box) {
      box.innerHTML = formatScriptureHtml(box.getAttribute('data-ref'));
    });
    if (state.openRelated.length) renderRelatedInline();
  }

  function getVolumeById(id) {
    return (META.volumes || []).filter(function (v) { return v.id === id; })[0] || null;
  }
  function getModuleById(id) {
    return (META.modules || []).filter(function (m) { return m.id === id; })[0] || null;
  }
  function getLessonByNum(n) {
    return LESSONS.filter(function (l) { return l.n === n; })[0] || null;
  }

  function buildCtx() {
    return { cfg: cfg, META: META, LESSONS: LESSONS, TOTAL: TOTAL, state: state, formatScriptureHtml: formatScriptureHtml, getLessonByNum: getLessonByNum };
  }

  function updateProgressUI() {
    var doneCount = LESSONS.filter(function (l) { return !!state.doneSet[l.n]; }).length;
    var pct = TOTAL ? Math.round((doneCount / TOTAL) * 100) : 0;
    $('hero-progress-label').textContent = (ui.progressPrefix || '已读') + ' ' + doneCount + ' / ' + TOTAL + ' 课';
    $('hero-bar-fill').style.width = pct + '%';
    $('finish-progress-text').textContent = (ui.finishPrefix || '查经进度 · 已读') + ' ' + doneCount + ' / ' + TOTAL + ' 课';
    $('finish-bar-fill').style.width = pct + '%';
    $('catalog-progress').textContent = (ui.catalogProgressPrefix || '点课号直达 · 已读') + ' ' + doneCount + ' / ' + TOTAL + ' 课';

    var toggleBtn = $('finish-toggle-btn'), nextBtn = $('finish-next-btn');
    if (state.current === 0) {
      toggleBtn.hidden = true;
      var first = getLessonByNum(1);
      if (cfg.mode === 'portraits') nextBtn.textContent = first ? ('进入第 1 课 · ' + first.person) : (ui.enterLessonOne || '进入第 1 课');
      else nextBtn.textContent = ui.enterLessonOne || '进入第 1 课';
    } else {
      toggleBtn.hidden = false;
      var isDone = !!state.doneSet[state.current];
      toggleBtn.classList.toggle('is-done', isDone);
      toggleBtn.textContent = isDone ? (ui.doneToggleText || '已读完本课') : (ui.undoneToggleText || '标记已读');
      var nxt = getLessonByNum(state.current + 1);
      if (cfg.mode === 'portraits') nextBtn.textContent = nxt ? ('继续第 ' + nxt.n + ' 课 · ' + nxt.person) : (ui.backOverview || ('回到 ' + TOTAL + ' 位人物总览'));
      else nextBtn.textContent = state.current < TOTAL ? ('继续第 ' + (state.current + 1) + ' 课') : (ui.backOverview || ('回到 ' + TOTAL + ' 课全景总览'));
    }
  }

  function updateLeaderModeUI() {
    $('leader-mode-btn').setAttribute('aria-checked', state.leaderMode ? 'true' : 'false');
    $('leader-mode-hint').textContent = state.leaderMode ? (ui.leaderHintOpen || '') : (ui.leaderHintClosed || '');
    var drawer = $('drawer-leader');
    if (drawer) drawer.open = state.leaderMode;
  }

  function renderRelatedInline() {
    document.querySelectorAll('.related-chip[data-related-ref]').forEach(function (c) {
      var on = state.openRelated.indexOf(c.getAttribute('data-related-ref')) >= 0;
      c.classList.toggle('is-open', on);
      c.setAttribute('aria-expanded', on ? 'true' : 'false');
    });
    var slot = $('related-inline-slot');
    if (!slot) return;
    if (!state.openRelated.length) {
      slot.innerHTML = '';
      slot.hidden = true;
      return;
    }
    slot.hidden = false;
    slot.innerHTML = state.openRelated.map(function (ref) {
      return '<div class="scripture-inline-box" data-related-box="' + R.esc(ref) + '">'
        + '<div class="scripture-inline-head"><span>' + R.esc(ref) + '</span>'
        + '<button class="scripture-close-btn" type="button" data-close-related-ref="' + R.esc(ref) + '">收起</button></div>'
        + '<div class="scripture-inline-verses">' + (state.cuvData ? formatScriptureHtml(ref) : '正在加载经文…') + '</div></div>';
    }).join('');
    if (!state.cuvData) loadCuvScriptures().then(renderRelatedInline);
  }

  function renderCurrentPage(target) {
    var portraitsEl = $('lesson-portraits');
    var headEl = $('lesson-head');
    if (target === 0) {
      $('page-badge').textContent = ui.overviewBadge || '课程总览';
      $('read-time').textContent = ui.overviewTime || '';
      $('chapter-title').textContent = META.title || ui.heroTitle || '';
      var en = $('chapter-en-title');
      en.textContent = META.positioning ? META.positioning.tagline : '';
      en.hidden = !en.textContent;
      if (headEl) headEl.classList.remove('has-portraits');
      if (portraitsEl) { portraitsEl.innerHTML = ''; portraitsEl.hidden = true; }
      $('study-note-card').hidden = true;
      $('lesson-body').innerHTML = R.renderOverview(buildCtx());
      return;
    }
    var lesson = getLessonByNum(target);
    if (!lesson) { renderCurrentPage(0); return; }
    if (cfg.mode === 'portraits') {
      var vol = getVolumeById(lesson.volumeId) || {};
      $('page-badge').textContent = vol.title || ('第 ' + lesson.volumeId + ' 卷');
      $('read-time').textContent = '第 ' + lesson.n + ' / ' + TOTAL + ' 课 · ' + (lesson.era || '');
      $('chapter-title').textContent = lesson.n + '. ' + lesson.person + ' — ' + lesson.title;
      var pen = $('chapter-en-title');
      pen.textContent = lesson.tagline || '';
      pen.hidden = !pen.textContent;
      if (R.renderLessonPortraits) R.renderLessonPortraits(lesson, portraitsEl, headEl);
    } else {
      var mod = getModuleById(lesson.module) || {};
      $('page-badge').textContent = mod.title || ('模块 ' + lesson.module);
      $('read-time').textContent = '第 ' + lesson.n + ' / ' + TOTAL + ' 课 · ' + (mod.badge || '双周小组');
      $('chapter-title').textContent = lesson.n + '. ' + lesson.title;
      var len = $('chapter-en-title');
      len.textContent = lesson.subtitle || '';
      len.hidden = !len.textContent;
      if (headEl) headEl.classList.remove('has-portraits');
      if (portraitsEl) { portraitsEl.innerHTML = ''; portraitsEl.hidden = true; }
    }
    $('study-note-card').hidden = false;
    $('study-note-input').value = state.notes[lesson.n] || '';
    $('lesson-body').innerHTML = R.renderLesson(buildCtx(), lesson);
    if (window.CoursePlayer) window.CoursePlayer.syncCards();
  }

  function parseLessonFromLocation() {
    var raw = Number(new URLSearchParams(location.search).get('lesson'));
    if (!raw && /^#lesson-(\d+)$/.test(location.hash)) raw = Number(RegExp.$1);
    return isNaN(raw) || raw < 0 || raw > TOTAL ? 0 : raw;
  }

  function updateTopbarBack(target) {
    var backEl = $('topbar-back'), labelEl = $('topbar-back-label');
    if (!backEl) return;
    if (target > 0) {
      backEl.setAttribute('href', location.pathname);
      if (labelEl) labelEl.textContent = ui.topbarBackOverview || '总览';
      backEl.setAttribute('aria-label', '返回课程总览');
    } else {
      backEl.setAttribute('href', '/#/extra');
      if (labelEl) labelEl.textContent = '课外';
      backEl.setAttribute('aria-label', '返回课外首页');
    }
  }

  function navigateTo(n, navMode) {
    var mode = navMode === true ? 'auto' : (navMode === false || !navMode ? 'none' : navMode);
    var target = Number(n);
    if (isNaN(target) || target < 0 || target > TOTAL) target = 0;
    var prev = state.current;
    if (mode === 'auto' && prev > 0 && target === 0 && history.state && history.state.fromOverview) {
      try { history.back(); return; } catch (e) {}
    }
    state.current = target;
    state.openRelated = [];
    document.body.classList.toggle('is-lesson-page', target > 0);
    renderCurrentPage(target);
    $('prev-btn').disabled = target <= 0;
    $('next-btn').disabled = target >= TOTAL;
    $('dock-catalog-label').textContent = target === 0 ? '总览' : ('第 ' + target + '/' + TOTAL + ' 课');
    updateTopbarBack(target);
    updateProgressUI();
    updateLeaderModeUI();
    R.renderCatalog(buildCtx());
    if (mode === 'auto' || mode === 'replace') {
      var url = target === 0 ? location.pathname : (location.pathname + '?lesson=' + target);
      try {
        if (mode === 'auto' && prev === 0 && target > 0) {
          history.pushState({ courseLesson: target, fromOverview: true }, '', url);
        } else {
          var keepFromOverview = mode === 'auto' && prev > 0 && target > 0 && Boolean(history.state && history.state.fromOverview);
          history.replaceState({ courseLesson: target, fromOverview: keepFromOverview }, '', url);
        }
      } catch (e) {}
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function toggleModal(id, open) {
    var el = $(id);
    if (!el) return;
    el.classList.toggle('hidden', !open);
    el.setAttribute('aria-hidden', open ? 'false' : 'true');
  }

  function bindEvents() {
    var topbarBack = $('topbar-back');
    if (topbarBack) {
      topbarBack.addEventListener('click', function (ev) {
        if (state.current > 0 && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
          ev.preventDefault();
          navigateTo(0, 'auto');
        }
      });
    }

    window.addEventListener('popstate', function () {
      toggleModal('catalog-modal', false);
      toggleModal('share-modal', false);
      var popEl = $('appearance-popover'), appEl = $('appearance-btn');
      if (popEl && !popEl.hidden) {
        popEl.hidden = true;
        if (appEl) {
          appEl.setAttribute('aria-expanded', 'false');
          appEl.classList.remove('is-open');
        }
      }
      navigateTo(parseLessonFromLocation(), 'none');
    });

    $('leader-mode-btn').addEventListener('click', function () {
      state.leaderMode = !state.leaderMode;
      writeLS(KEYS.leader, state.leaderMode ? '1' : '0');
      updateLeaderModeUI();
    });

    $('lesson-body').addEventListener('click', function (ev) {
      var goBtn = ev.target.closest('[data-go-lesson]');
      if (goBtn) return navigateTo(Number(goBtn.getAttribute('data-go-lesson')), true);

      var iceBtn = ev.target.closest('[data-ice-pick]');
      if (iceBtn && state.current > 0 && KEYS.ice) {
        var key = iceBtn.getAttribute('data-ice-pick');
        state.icePicks[state.current] = (state.icePicks[state.current] === key) ? '' : key;
        writeLS(KEYS.ice, state.icePicks);
        document.querySelectorAll('.ice-opt').forEach(function (b) {
          b.classList.toggle('is-picked', b.getAttribute('data-ice-pick') === state.icePicks[state.current]);
        });
        return;
      }

      var hearBtn = ev.target.closest('[data-hear-more]');
      if (hearBtn) {
        var hSec = hearBtn.closest('.hear-more-sec');
        var hRest = hSec && hSec.querySelector('.hear-rest');
        if (hRest) {
          var hOpen = hRest.hidden;
          hRest.hidden = !hOpen;
          hearBtn.classList.toggle('is-open', hOpen);
          var hLab = hearBtn.querySelector('[data-hear-more-label]');
          if (hLab) hLab.textContent = hOpen ? '收起' : '更多';
        }
        return;
      }

      var allToggle = ev.target.closest('#scripture-all-toggle');
      if (allToggle) {
        state.scripturesOpen = !state.scripturesOpen;
        var slot = $('scripture-inline-slot');
        if (slot) slot.hidden = !state.scripturesOpen;
        var chips = $('scripture-chips');
        if (chips) chips.hidden = state.scripturesOpen;
        allToggle.textContent = state.scripturesOpen ? '收起经文' : '展开全部经文';
        return;
      }

      var chip = ev.target.closest('.scripture-chip');
      if (chip) {
        var ref = chip.getAttribute('data-ref'), slotEl = $('scripture-inline-slot');
        if (!state.scripturesOpen) {
          state.scripturesOpen = true;
          if (slotEl) slotEl.hidden = false;
          var chipsEl = $('scripture-chips');
          if (chipsEl) chipsEl.hidden = true;
          var tBtn = $('scripture-all-toggle');
          if (tBtn) tBtn.textContent = '收起经文';
        }
        var targetBox = Array.prototype.slice.call(document.querySelectorAll('.scripture-inline-verses')).filter(function (el) {
          return el.getAttribute('data-ref') === ref;
        })[0];
        if (targetBox && targetBox.parentElement) targetBox.parentElement.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }

      var relChip = ev.target.closest('.related-chip[data-related-ref]');
      if (relChip) {
        var rRef = relChip.getAttribute('data-related-ref');
        var rIdx = state.openRelated.indexOf(rRef);
        if (rIdx >= 0) state.openRelated.splice(rIdx, 1);
        else state.openRelated.push(rRef);
        renderRelatedInline();
        if (rIdx < 0) {
          var box = Array.prototype.slice.call(document.querySelectorAll('#related-inline-slot .scripture-inline-box')).filter(function (el) {
            return el.getAttribute('data-related-box') === rRef;
          })[0];
          if (box) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        return;
      }

      var closeRelBtn = ev.target.closest('[data-close-related-ref]');
      if (closeRelBtn) {
        var cRef = closeRelBtn.getAttribute('data-close-related-ref');
        state.openRelated = state.openRelated.filter(function (x) { return x !== cRef; });
        renderRelatedInline();
        return;
      }

      var clipBtn = ev.target.closest('.insight-clip-btn[data-clip-short]');
      if (clipBtn && window.CoursePlayer) {
        var rawSec = clipBtn.getAttribute('data-clip-sec');
        window.CoursePlayer.playTrack({
          short: clipBtn.getAttribute('data-clip-short'),
          title: clipBtn.getAttribute('data-clip-title'),
          speaker: clipBtn.getAttribute('data-clip-speaker'),
          url: clipBtn.getAttribute('data-clip-url'),
          seekSec: rawSec != null && rawSec !== '' ? Number(rawSec) : undefined
        });
        return;
      }

      var audioCard = ev.target.closest('.audio-card[data-audio-short]');
      if (audioCard && !ev.target.closest('.audio-ext-link') && window.CoursePlayer) {
        window.CoursePlayer.playTrack({
          short: audioCard.getAttribute('data-audio-short'),
          title: audioCard.getAttribute('data-audio-title'),
          speaker: audioCard.getAttribute('data-audio-speaker'),
          url: audioCard.getAttribute('data-audio-url')
        });
      }
    });

    $('lesson-body').addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      var audioCard = ev.target.closest('.audio-card[data-audio-short]');
      if (audioCard && !ev.target.closest('.audio-ext-link') && window.CoursePlayer) {
        ev.preventDefault();
        audioCard.click();
      }
    });

    $('study-note-input').addEventListener('input', function (ev) {
      if (state.current > 0) {
        state.notes[state.current] = ev.target.value;
        writeLS(KEYS.notes, state.notes);
        $('study-note-status').textContent = '已自动保存在本机';
      }
    });
    $('study-note-copy').addEventListener('click', function () {
      var val = $('study-note-input').value.trim();
      if (!val) { $('study-note-status').textContent = '还没有写下笔记内容'; return; }
      if (navigator.clipboard) navigator.clipboard.writeText(val).then(function () { $('study-note-status').textContent = '已复制到剪贴板'; });
    });
    $('finish-toggle-btn').addEventListener('click', function () {
      if (state.current <= 0) return;
      if (state.doneSet[state.current]) delete state.doneSet[state.current]; else state.doneSet[state.current] = true;
      writeLS(KEYS.done, Object.keys(state.doneSet).map(Number).filter(Boolean));
      updateProgressUI();
      R.renderCatalog(buildCtx());
    });
    $('finish-next-btn').addEventListener('click', function () { navigateTo(state.current < TOTAL ? state.current + 1 : 0, true); });
    $('prev-btn').addEventListener('click', function () { navigateTo(Math.max(0, state.current - 1), true); });
    $('next-btn').addEventListener('click', function () { navigateTo(Math.min(TOTAL, state.current + 1), true); });

    $('catalog-btn').addEventListener('click', function () { R.renderCatalog(buildCtx()); toggleModal('catalog-modal', true); });
    $('catalog-close').addEventListener('click', function () { toggleModal('catalog-modal', false); });
    $('catalog-backdrop').addEventListener('click', function () { toggleModal('catalog-modal', false); });
    $('catalog-modal').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-go-lesson]');
      if (b) { toggleModal('catalog-modal', false); navigateTo(Number(b.getAttribute('data-go-lesson')), true); }
    });

    $('top-share-btn').addEventListener('click', function () {
      $('share-url-text').textContent = location.href;
      $('share-status').textContent = '';
      toggleModal('share-modal', true);
    });
    $('share-close').addEventListener('click', function () { toggleModal('share-modal', false); });
    $('share-backdrop').addEventListener('click', function () { toggleModal('share-modal', false); });
    $('share-copy-btn').addEventListener('click', function () {
      if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(function () { $('share-status').textContent = '已复制当前课程链接'; });
    });
    $('share-outline-btn').addEventListener('click', function () {
      if (navigator.clipboard) navigator.clipboard.writeText(R.buildShareOutline(buildCtx())).then(function () { $('share-status').textContent = ui.shareOutlineStatus || '已复制本课讲义到剪贴板'; });
    });
    $('share-pdf-btn').addEventListener('click', function () { toggleModal('share-modal', false); window.print(); });

    var pop = $('appearance-popover'), appBtn = $('appearance-btn');
    appBtn.addEventListener('click', function () {
      var show = pop.hidden;
      pop.hidden = !show;
      appBtn.setAttribute('aria-expanded', show ? 'true' : 'false');
      appBtn.classList.toggle('is-open', show);
    });
    pop.addEventListener('click', function (ev) {
      var f = ev.target.closest('[data-font-tier]'), t = ev.target.closest('[data-theme-choice]'), p = ev.target.closest('[data-palette-choice]');
      if (f) applyFontTier(f.getAttribute('data-font-tier'), true);
      if (t) applyTheme(t.getAttribute('data-theme-choice'), true);
      if (p) applyPalette(p.getAttribute('data-palette-choice'), true);
    });
    document.addEventListener('click', function (ev) {
      if (!pop.hidden && !pop.contains(ev.target) && !appBtn.contains(ev.target)) {
        pop.hidden = true;
        appBtn.setAttribute('aria-expanded', 'false');
        appBtn.classList.remove('is-open');
      }
    });
    window.addEventListener('scroll', function () {
      var doc = document.documentElement, max = doc.scrollHeight - window.innerHeight;
      $('read-progress-bar').style.width = (max > 0 ? Math.min(100, Math.max(0, (window.scrollY / max) * 100)) : 0).toFixed(1) + '%';
    }, { passive: true });
  }

  function bootstrap() {
    cfg = window.CourseShellConfig || {};
    R = window.CourseRenderers;
    if (!cfg || !R) return;
    META = window[cfg.metaKey] || {};
    LESSONS = (window[cfg.lessonsKey] || []).slice().sort(function (a, b) { return a.n - b.n; });
    TOTAL = LESSONS.length || cfg.total || 0;
    KEYS = cfg.keys || {};
    ui = cfg.ui || {};

    R.renderShellChrome(cfg);
    if (window.CoursePlayer) window.CoursePlayer.init(cfg);
    initAppearance();

    state.leaderMode = readLS(KEYS.leader, '1') !== '0';
    var doneArr = readLS(KEYS.done, []);
    if (Array.isArray(doneArr)) doneArr.forEach(function (n) { state.doneSet[Number(n)] = true; });
    var savedNotes = readLS(KEYS.notes, {});
    if (savedNotes && typeof savedNotes === 'object') state.notes = savedNotes;
    if (KEYS.ice) {
      var savedIce = readLS(KEYS.ice, {});
      if (savedIce && typeof savedIce === 'object') state.icePicks = savedIce;
    }
    bindEvents();
    var start = parseLessonFromLocation();
    try { history.replaceState({ courseLesson: start, fromOverview: false }, '', location.href); } catch (e) {}
    navigateTo(start, 'none');
    loadCuvScriptures().then(refreshInlineScriptures);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootstrap);
  else bootstrap();
})();

(function () {
  'use strict';

  var ICONS = {
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>',
    spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v4M12 17v4M4.9 7l3.5 2M15.6 15l3.5 2M19.1 7l-3.5 2M8.4 15l-3.5 2"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 19.5V5.5"/></svg>',
    bulb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.7.5 1.2 1.3 1.3 2.1h4.4c.1-.8.6-1.6 1.3-2.1A6 6 0 0 0 12 3z"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H9l-5 4z"/></svg>',
    heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.5-8.5-9A4.8 4.8 0 0 1 12 6.6 4.8 4.8 0 0 1 20.5 11C19 15.5 12 20 12 20z"/></svg>',
    audio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
    compass: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8z"/></svg>',
    layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 9 4.5-9 4.5-9-4.5z"/><path d="m3 12 9 4.5 9-4.5"/><path d="m3 16.5 9 4.5 9-4.5"/></svg>',
    chevDown: '<svg class="fold-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    chevRight: '<svg class="meth-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 5.5 16 12l-6.5 6.5"/></svg>'
  };
  var PLAY_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7.5 5.3a1 1 0 0 1 1.5-.86l10.2 6.7a1 1 0 0 1 0 1.72L9 19.56a1 1 0 0 1-1.5-.86z"/></svg>';
  var PORTRAIT_CDN = 'https://kd.askbible.me/sprites/';

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function renderBust(item, sizeCls, captionText) {
    var name = (item && item.name) || '';
    var initial = name ? name.charAt(0) : '人';
    var src = item && item.sprite ? (PORTRAIT_CDN + item.sprite) : '';
    return '<span class="portrait-figure ' + sizeCls + (src ? '' : ' is-fallback') + '">'
      + '<span class="portrait-fallback" aria-hidden="true">' + esc(initial) + '</span>'
      + (src ? ('<span class="portrait-clip"><img class="portrait-bust-img" src="' + esc(src) + '" alt="' + esc(name) + '" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.parentNode.parentNode.classList.add(\'is-fallback\')"></span>') : '')
      + (captionText ? ('<span class="portrait-chip-name">' + esc(captionText) + '</span>') : '')
      + '</span>';
  }

  function renderLessonPortraits(lesson, container, headEl) {
    var list = (lesson && Array.isArray(lesson.portraits)) ? lesson.portraits : [];
    if (headEl) headEl.classList.toggle('has-portraits', list.length > 0);
    if (!container) return;
    if (!list.length) {
      container.innerHTML = '';
      container.hidden = true;
      container.classList.remove('is-duo');
      return;
    }
    var isDuo = list.length > 1;
    container.classList.toggle('is-duo', isDuo);
    container.innerHTML = list.map(function (p) {
      return renderBust(p, 'portrait-figure-hero', isDuo ? p.name : '');
    }).join('');
    container.hidden = false;
  }

  function renderShellChrome(cfg) {
    var rootEl = document.getElementById('course-root');
    if (!rootEl) return;
    var ui = cfg.ui || {};
    var total = (window[cfg.lessonsKey] || []).length || cfg.total || 0;
    var cols = Number(ui.catalogCols || (cfg.mode === 'portraits' ? 6 : 5));
    var prevL = ui.prevLabel || '上一课';
    var nextL = ui.nextLabel || '下一课';
    var catL = ui.catalogBtnLabel || '课程目录';
    rootEl.innerHTML = ''
      + '<header class="course-topbar" aria-label="顶部导航">'
      + '  <div class="course-topbar-inner">'
      + '    <a id="topbar-back" class="topbar-back" href="/#/extra">'
      + '      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" /></svg>'
      + '      <span id="topbar-back-label">课外</span>'
      + '    </a>'
      + '    <div id="topbar-title" class="topbar-title">' + esc(ui.topbarTitle || cfg.title || '') + '</div>'
      + '    <button id="top-share-btn" class="topbar-share" type="button" aria-label="分享与讲义" title="分享链接、复制讲义或导出 PDF">'
      + '      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5v11M8 7.5l4-4 4 4M5 13v5.5A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V13" /></svg>'
      + '      <span>分享</span>'
      + '    </button>'
      + '  </div>'
      + '  <div class="read-progress-track" aria-hidden="true"><div id="read-progress-bar" class="read-progress-bar"></div></div>'
      + '</header>'
      + '<main class="app-shell">'
      + '  <header id="top-hero" class="top-hero">'
      + '    <div class="hero-pill">' + esc(ui.heroPill || '') + '</div>'
      + '    <h1 id="site-title">' + esc(ui.heroTitle || cfg.title || '') + '</h1>'
      + '    <p class="hero-sub">' + esc(ui.heroSub || '') + '</p>'
      + '    <div class="hero-progress-row">'
      + '      <span id="hero-progress-label" class="hero-progress-label">0 / ' + total + ' 课</span>'
      + '      <div class="hero-bar-track" aria-hidden="true"><div id="hero-bar-fill" class="hero-bar-fill"></div></div>'
      + '    </div>'
      + '  </header>'
      + '  <section class="reader" aria-label="课程阅读器">'
      + '    <div class="reader-top">'
      + '      <div id="lesson-head" class="lesson-head">'
      + '        <div class="lesson-eyebrow-row"><span id="page-badge" class="page-badge">' + esc(ui.overviewBadge || '课程总览') + '</span><span id="read-time" class="read-time"></span></div>'
      + '        <div class="lesson-head-main">'
      + '          <h2 id="chapter-title" class="chapter-title">正在加载课程</h2>'
      + '          <p id="chapter-en-title" class="chapter-en-title" hidden></p>'
      + '          <div id="lesson-portraits" class="lesson-portraits" hidden></div>'
      + '        </div>'
      + '      </div>'
      + '      <div class="leader-switch-bar">'
      + '        <div class="leader-switch-copy">'
      + '          <span class="leader-switch-label">' + esc(ui.leaderLabel || '展开全部提示') + '</span>'
      + '          <span id="leader-mode-hint" class="leader-switch-hint">' + esc(ui.leaderHintOpen || '') + '</span>'
      + '        </div>'
      + '        <button id="leader-mode-btn" class="leader-switch-btn" type="button" role="switch" aria-checked="true" aria-label="切换' + esc(ui.leaderLabel || '提示') + '">'
      + '          <span class="switch-track"><span class="switch-knob"></span></span>'
      + '        </button>'
      + '      </div>'
      + '    </div>'
      + '    <article id="card" class="lesson-card">'
      + '      <div id="lesson-body" class="lesson-body"></div>'
      + '      <section id="study-note-card" class="study-note-card" aria-label="' + esc(ui.noteAriaLabel || '本课笔记') + '" hidden>'
      + '        <div class="study-note-head">'
      + '          <div><h3 class="study-note-title">' + esc(ui.noteTitle || '本课个人反思与读经笔记') + '</h3><p id="study-note-status" class="study-note-status">仅保存在本机，导出讲义时自动附带</p></div>'
      + '          <button id="study-note-copy" class="study-note-copy" type="button">复制笔记</button>'
      + '        </div>'
      + '        <textarea id="study-note-input" class="study-note-input" rows="3" placeholder="' + esc(ui.notePlaceholder || '') + '"></textarea>'
      + '      </section>'
      + '      <section id="lesson-finish-card" class="lesson-finish-card" aria-label="本课学习进度">'
      + '        <div class="finish-progress-row"><span id="finish-progress-text" class="finish-progress-text">0 / ' + total + ' 课</span><button id="finish-toggle-btn" class="finish-toggle-btn" type="button">' + esc(ui.undoneToggleText || '标记已读') + '</button></div>'
      + '        <div class="finish-bar-track" aria-hidden="true"><div id="finish-bar-fill" class="finish-bar-fill"></div></div>'
      + '        <button id="finish-next-btn" class="finish-next-btn" type="button">' + esc(ui.enterLessonOne || '进入第 1 课') + '</button>'
      + '      </section>'
      + '      <p class="course-copyright">' + esc(ui.copyright || '') + '</p>'
      + '      <p class="back-to-resources"><a href="/#/extra"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" /></svg><span>回到课外资源</span></a></p>'
      + '    </article>'
      + '  </section>'
      + '</main>'
      + '<aside id="cp-player-bar" class="course-player-bar" aria-label="讲道音频播放器" hidden>'
      + '  <div class="cp-top">'
      + '    <div class="cp-info"><span id="cp-speaker" class="cp-speaker"></span><span id="cp-title" class="cp-title"></span></div>'
      + '    <div class="cp-top-actions"><span id="cp-time" class="cp-time">0:00</span><a id="cp-ext-link" class="cp-ext-link" href="#" target="_blank" rel="noopener noreferrer">主站</a>'
      + '      <button id="cp-close-btn" class="cp-close-btn" type="button" aria-label="关闭播放器" title="关闭播放器"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>'
      + '    </div>'
      + '  </div>'
      + '  <div class="cp-bottom">'
      + '    <button id="cp-back-btn" class="cp-step-btn" type="button" aria-label="快退 15 秒">-15s</button>'
      + '    <button id="cp-toggle-btn" class="cp-play-btn" type="button" aria-label="播放或暂停"></button>'
      + '    <button id="cp-fwd-btn" class="cp-step-btn" type="button" aria-label="快进 15 秒">+15s</button>'
      + '    <input id="cp-range" class="cp-range" type="range" min="0" max="100" step="0.1" value="0" aria-label="播放进度" />'
      + '    <button id="cp-rate-btn" class="cp-rate-btn" type="button" aria-label="切换倍速">1x</button>'
      + '  </div>'
      + '</aside>'
      + '<footer class="bottom-dock" aria-label="课程操作栏">'
      + '  <div class="controls">'
      + '    <button id="prev-btn" class="control-btn secondary" type="button" aria-label="' + esc(prevL) + '" title="' + esc(prevL) + '"><svg class="control-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" /></svg><span class="dock-label">' + esc(prevL) + '</span></button>'
      + '    <button id="catalog-btn" class="control-btn tertiary" type="button" aria-label="' + esc(catL) + '" title="' + esc(catL) + '"><svg class="control-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6.5h11M9 12h11M9 17.5h11" /><circle cx="4.5" cy="6.5" r="1" fill="currentColor" stroke="none" /><circle cx="4.5" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="4.5" cy="17.5" r="1" fill="currentColor" stroke="none" /></svg><span id="dock-catalog-label" class="dock-label">目录</span></button>'
      + '    <button id="appearance-btn" class="control-btn tertiary" type="button" aria-expanded="false" aria-controls="appearance-popover" aria-label="字号与外观" title="字号与外观"><svg class="control-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 19 6 10l3.5 9M3.8 16h4.4M10.5 19 15.5 5l5 14M12.4 14h6.2" /></svg><span class="dock-label">字号·外观</span></button>'
      + '    <button id="next-btn" class="control-btn primary" type="button" aria-label="' + esc(nextL) + '" title="' + esc(nextL) + '"><span class="dock-label">' + esc(nextL) + '</span><svg class="control-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 5.5 16 12l-6.5 6.5" /></svg></button>'
      + '  </div>'
      + '  <div id="appearance-popover" class="appearance-popover" role="region" aria-label="字号与外观快捷菜单" hidden>'
      + '    <div class="appearance-pop-row appearance-row-4" role="group" aria-label="正文字号"><button class="appearance-btn font-tier-sm" type="button" data-font-tier="sm">小</button><button class="appearance-btn font-tier-md" type="button" data-font-tier="md">标准</button><button class="appearance-btn font-tier-lg" type="button" data-font-tier="lg">大</button><button class="appearance-btn font-tier-xl" type="button" data-font-tier="xl">特大</button></div>'
      + '    <div class="appearance-pop-divider" aria-hidden="true"></div>'
      + '    <div class="appearance-pop-row" role="group" aria-label="主题模式"><button class="appearance-btn" type="button" data-theme-choice="system">跟随系统</button><button class="appearance-btn" type="button" data-theme-choice="light">浅色</button><button class="appearance-btn" type="button" data-theme-choice="dark">深色</button></div>'
      + '    <div class="appearance-pop-divider" aria-hidden="true"></div>'
      + '    <div class="appearance-pop-row appearance-row-2" role="group" aria-label="主题配色"><button class="appearance-btn palette-btn" type="button" data-palette-choice="parchment"><span class="palette-swatch" aria-hidden="true"></span>暖纸</button><button class="appearance-btn palette-btn" type="button" data-palette-choice="rose"><span class="palette-swatch" aria-hidden="true"></span>樱粉</button></div>'
      + '  </div>'
      + '</footer>'
      + '<div id="catalog-modal" class="catalog-modal hidden" aria-hidden="true"><div class="catalog-backdrop" id="catalog-backdrop"></div><div class="catalog-sheet" role="dialog" aria-modal="true" aria-labelledby="catalog-title"><div class="catalog-head"><div><h3 id="catalog-title">' + esc(ui.catalogTitle || '') + '</h3><p id="catalog-progress"></p></div><button id="catalog-close" class="close-btn" type="button">关闭</button></div><div id="catalog-grid" class="catalog-num-grid" style="--catalog-cols:' + cols + '" aria-label="按课号快选"></div><div id="catalog-list" class="catalog-list"></div></div></div>'
      + '<div id="share-modal" class="catalog-modal hidden" aria-hidden="true"><div class="catalog-backdrop" id="share-backdrop"></div><div class="catalog-sheet share-sheet" role="dialog" aria-modal="true" aria-labelledby="share-title"><div class="catalog-head"><div><h3 id="share-title">' + esc(ui.shareTitle || '分享与讲义') + '</h3><p>' + esc(ui.shareSubtitle || '') + '</p></div><button id="share-close" class="close-btn" type="button">关闭</button></div><div class="share-body"><div class="share-url-row"><span id="share-url-text" class="share-url-text"></span></div><div class="share-actions"><button id="share-copy-btn" class="share-act-btn primary" type="button">复制本课链接</button><button id="share-outline-btn" class="share-act-btn" type="button">' + esc(ui.shareOutlineBtnText || '复制讲义') + '</button><button id="share-pdf-btn" class="share-act-btn" type="button">打印 / 导出 PDF</button></div><p id="share-status" class="share-status" aria-live="polite"></p></div></div></div>';
  }

  function renderRelatedBlock(relRefs, labelText) {
    if (!relRefs || !relRefs.length) return '';
    var html = '<div class="related-scriptures"><span class="related-label">' + esc(labelText) + '</span><div class="related-chips">';
    relRefs.forEach(function (r) {
      html += '<button class="related-chip" type="button" data-related-ref="' + esc(r) + '" aria-expanded="false">' + ICONS.book + '<span>' + esc(r) + '</span></button>';
    });
    return html + '</div><div id="related-inline-slot" class="related-inline-slot" hidden></div></div>';
  }

  function renderInsightsHtml(insights, mode) {
    var clsHead = mode === 'life' ? 'insight-speaker' : 'insight-head';
    var html = '<div class="insight-list">';
    (insights || []).forEach(function (ins) {
      var headText = mode === 'life' ? (ins.label || ins.speaker) : ins.head;
      var bodyText = mode === 'life' ? ins.point : ins.body;
      html += '<div class="insight-item"><span class="' + clsHead + '">' + esc(headText) + '</span><p>' + esc(bodyText) + '</p>';
      if (ins.clip && ins.clip.short) {
        var rawSec = typeof ins.clip.seekSec === 'number' ? ins.clip.seekSec : ins.clip.sec;
        var hasSec = typeof rawSec === 'number' && !isNaN(rawSec);
        var secAttr = hasSec ? (' data-clip-sec="' + esc(rawSec) + '"') : '';
        var clipTitle = ins.clip.sermon || ins.clip.title || '';
        var labelText = hasSec
          ? ('讲道引用片段 · ' + esc(ins.clip.speaker) + '《' + esc(clipTitle) + '》 ' + esc(ins.clip.timeLabel || ''))
          : ('相关讲道参考 · ' + esc(ins.clip.speaker) + '《' + esc(clipTitle) + '》');
        html += '<button class="insight-clip-btn" type="button" data-clip-short="' + esc(ins.clip.short) + '"' + secAttr
          + ' data-clip-title="' + esc(clipTitle) + '" data-clip-speaker="' + esc(ins.clip.speaker) + '" data-clip-url="' + esc(ins.clip.url) + '">'
          + PLAY_ICON + '<span>' + labelText + '</span></button>';
      }
      html += '</div>';
    });
    return html + '</div>';
  }

  function renderAudioCards(audios, cfg) {
    var html = '<div class="audio-grid">';
    audios.forEach(function (au) {
      var shortId = au.short || '';
      if (!shortId && au.url) {
        var m = /\/(\d+\/\d+)$/.exec(String(au.url));
        if (m) shortId = m[1];
      }
      var subText = cfg.mode === 'life' ? (au.ref || '') : (au.desc || '');
      html += '<div class="audio-card" role="button" tabindex="0" data-audio-short="' + esc(shortId)
        + '" data-audio-title="' + esc(au.title) + '" data-audio-speaker="' + esc(au.speaker) + '" data-audio-url="' + esc(au.url) + '">'
        + '<div class="audio-meta"><span class="audio-speaker">' + esc(au.speaker) + '</span>'
        + '<span class="audio-title">' + esc(au.title) + '</span>'
        + '<span class="audio-sub">' + esc(subText) + '</span></div>'
        + '<div class="audio-actions"><span class="audio-go">' + PLAY_ICON + '<span>收听</span></span>'
        + '<a class="audio-ext-link" href="' + esc(au.url) + '" target="_blank" rel="noopener noreferrer" title="在听道主站打开">主站</a>'
        + '</div></div>';
    });
    return html + '</div>';
  }

  /** 资源库延伸阅读：每课补充的讲道摘要 + 原文链接（数据由 scripts/library/course_resources.py 生成 library-extra.js；没有就不显示） */
  function renderLibraryExtra(lesson) {
    var X = window.CourseLibraryExtra, list = X && X.lessons && X.lessons[lesson.n];
    if (!list || !list.length) return '';
    var html = '<section class="course-block"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.bulb
      + '<span>资源库延伸阅读</span></h3><span class="course-sec-step">讲道摘要 + 原文链接 · AI 整理，请以原文为准</span></div><div class="audio-grid">';
    list.forEach(function (x) {
      var link = x.url || x.tingdao || '#';
      html += '<a class="audio-card" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer"><div class="audio-meta"><span class="audio-speaker">'
        + esc(x.speaker + (x.date ? ' · ' + String(x.date).slice(0, 7) : '')) + '</span><span class="audio-title">' + esc(x.title) + '</span>'
        + '<span class="audio-sub">' + esc(x.thesis) + (x.ref ? '（' + esc(x.ref) + '）' : '') + '</span></div>'
        + '<div class="audio-actions"><span class="audio-ext-link">阅读原文</span>' + (x.hasAudio && x.tingdao ? '<span class="audio-ext-link">听到有音频</span>' : '') + '</div></a>';
    });
    html += '</div>' + renderLibraryTopics(list);
    return html + '</section>';
  }

  /** 本课相关的神学主题（取延伸阅读讲道里出现最多的几个）：点进听到的主题页；争议主题不在这里露出，主题名取自主题库 index.json */
  var libTopicIndex = null, libTopicLoading = false;
  function libTopicChips(ids) {
    var by = {};
    libTopicIndex.forEach(function (t) { by[t.id] = t; });
    return ids.map(function (id) { return by[id]; }).filter(function (t) { return t && !t.contested; }).slice(0, 6)
      .map(function (t) { return '<a class="related-chip" href="/#/topic/' + esc(t.id) + '">' + esc(t.zh) + '</a>'; }).join('');
  }
  function fillLibTopics() {
    var slots = document.querySelectorAll('[data-lib-topics]');
    for (var i = 0; i < slots.length; i++) {
      var html = libTopicChips(slots[i].getAttribute('data-lib-topics').split(','));
      if (html) { slots[i].innerHTML = html; slots[i].parentNode.hidden = false; }
    }
  }
  function renderLibraryTopics(list) {
    var n = {};
    list.forEach(function (x) { (x.topics || []).forEach(function (id) { n[id] = (n[id] || 0) + 1; }); });
    var ids = Object.keys(n).sort(function (a, b) { return n[b] - n[a]; }).slice(0, 12);
    if (!ids.length) return '';
    if (!libTopicIndex && !libTopicLoading) {
      libTopicLoading = true;
      fetch('https://td.askbible.me/library/topics/index.json').then(function (r) { return r.json(); }).then(function (j) { libTopicIndex = j.topics || []; fillLibTopics(); }).catch(function () {});
    }
    var inner = libTopicIndex ? libTopicChips(ids) : '';
    if (libTopicIndex && !inner) return '';
    return '<div class="library-topics"' + (inner ? '' : ' hidden') + '><span class="course-sec-step">相关神学主题（进主题库看综述）</span>'
      + '<div class="related-chips" data-lib-topics="' + esc(ids.join(',')) + '">' + inner + '</div></div>';
  }

  /** 课程总览「相关讲道」：按包配置的主题 id 取主题库 index.json + 篇数接口 /api/library/topics（与主站同一数据源，篇数实时）；争议主题不露出（与 libTopicChips 同一口径） */
  var relTopicData = null, relTopicLoading = false;
  function fillRelatedSermons() {
    if (!relTopicData) return;
    var counts = relTopicData.counts || {};
    var by = {};
    relTopicData.topics.forEach(function (t) { by[t.id] = t; });
    document.querySelectorAll('[data-related-sermons]').forEach(function (slot) {
      var ids = slot.getAttribute('data-related-sermons').split(',');
      var rows = ids.map(function (id) { return by[id]; }).filter(function (t) { return t && !t.contested; }).map(function (t) {
        var n = counts[t.id] || 0;
        return '<a class="related-sermon-row" href="/#/topic/' + esc(t.id) + '"><span class="rs-name">' + esc(t.zh) + '</span>'
          + '<span class="rs-count">' + (n ? n + ' 篇讲道' : '看主题综述') + '</span>' + ICONS.chevRight + '</a>';
      }).join('');
      if (rows) { slot.innerHTML = rows; var sec = slot.closest('.related-sermons'); if (sec) sec.hidden = false; }
    });
  }
  function loadRelatedSermons() {
    if (relTopicData || relTopicLoading) { fillRelatedSermons(); return; }
    relTopicLoading = true;
    Promise.all([
      fetch('https://td.askbible.me/library/topics/index.json').then(function (r) { return r.json(); }),
      fetch('https://td.askbible.me/api/library/topics').then(function (r) { return r.ok ? r.json() : { topics: [] }; }).catch(function () { return { topics: [] }; })
    ]).then(function (res) {
      var counts = {};
      (res[1].topics || []).forEach(function (t) { counts[t.id] = t.sermons; });
      relTopicData = { topics: (res[0] && res[0].topics) || [], counts: counts };
      fillRelatedSermons();
    }).catch(function () {});
  }
  function renderRelatedSermons(ctx) {
    var ids = (ctx.cfg && ctx.cfg.relatedTopics) || [];
    if (!ids.length) return '';
    loadRelatedSermons();
    return '<section class="course-block course-block-surface related-sermons" hidden><div class="course-sec-head"><h3 class="course-sec-title">'
      + ICONS.audio + '<span>相关讲道</span></h3><span class="course-sec-step">听到讲道库 · 点开主题看全部讲道</span></div>'
      + '<div class="related-sermon-rows" data-related-sermons="' + esc(ids.join(',')) + '"></div></section>';
  }

  function renderMethodologyLink() {
    return '<div class="overview-meth-row"><a class="overview-meth-link" href="/METHODOLOGY/"><span>了解这套专题课的编写方法论（索引库、防偏移机制与工作边界）</span>' + ICONS.chevRight + '</a></div>';
  }

  function renderOverview(ctx) {
    var cfg = ctx.cfg, META = ctx.META, LESSONS = ctx.LESSONS, state = ctx.state, ui = cfg.ui || {};
    var pos = META.positioning || {}, html = '';
    if (cfg.mode === 'portraits') {
      html += '<section class="course-block course-block-hl"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.compass + '<span>如何读这一卷人物志？</span></h3></div><p>' + esc(pos.overview) + '</p><ul class="flow-list">';
      (pos.steps || []).forEach(function (s) { html += '<li>' + esc(s) + '</li>'; });
      html += '</ul>' + renderMethodologyLink() + '</section><section class="course-block course-block-surface"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.layers + '<span>' + esc(ui.overviewIndexTitle || '') + '</span></h3><span class="course-sec-step">' + esc(ui.overviewIndexStep || '') + '</span></div><div class="overview-grid">';
      (META.volumes || []).forEach(function (vol) {
        html += '<div class="volume-card"><div class="volume-head"><span class="volume-badge">' + esc(vol.badge) + '</span><span class="read-time">' + esc(vol.subtitle) + '</span></div><h4 class="volume-title">' + esc(vol.title) + '</h4><div class="volume-anchor">' + esc(vol.summary) + '</div><div class="volume-person-grid">';
        LESSONS.filter(function (l) { return l.volumeId === vol.id; }).forEach(function (l) {
          var portraits = Array.isArray(l.portraits) && l.portraits.length
            ? l.portraits
            : [{ name: l.person, sprite: '' }];
          var stageHtml = '<span class="person-pill-stage' + (portraits.length > 1 ? ' is-duo' : '') + '">'
            + portraits.map(function (p) { return renderBust(p, 'portrait-figure-card', ''); }).join('')
            + '</span>';
          var doneTag = state.doneSet[l.n] ? '<span class="person-done-pill">' + esc(ui.doneBadge || '已读') + '</span>' : '';
          html += '<button class="person-pill-btn' + (state.doneSet[l.n] ? ' is-done' : '') + '" type="button" data-go-lesson="' + l.n + '">'
            + '<span class="person-pill-info">'
            + '<span class="person-pill-top"><span class="person-pill-name">' + l.n + '. ' + esc(l.person) + '</span>' + doneTag + '</span>'
            + '<span class="person-pill-ref">' + esc((l.scriptures || [])[0] || '') + '</span>'
            + '<span class="person-pill-tag">' + esc(l.tagline) + '</span>'
            + '</span>'
            + stageHtml
            + '</button>';
        });
        html += '</div></div>';
      });
      html += '</div></section><details id="drawer-leader" class="c-drawer"' + (state.leaderMode ? ' open' : '') + '><summary><span class="c-drawer-title">' + ICONS.chat + '<span>' + esc(ui.guardrailSummary || '') + '</span></span>' + ICONS.chevDown + '</summary><div class="c-drawer-body"><ul class="flow-list">';
      (META.guardrails || []).forEach(function (g) { html += '<li><strong>' + esc(g.title) + '</strong>：' + esc(g.detail) + '</li>'; });
      return html + '</ul></div></details>' + renderRelatedSermons(ctx);
    }
    html += '<section class="course-block course-block-hl"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.compass + '<span>' + esc(ui.overviewHowTitle || '') + '</span></h3></div><p>' + esc(pos.overview) + '</p><ul class="flow-list">';
    (pos.pillars || []).forEach(function (s) { html += '<li>' + esc(s) + '</li>'; });
    html += '</ul>' + renderMethodologyLink() + '</section><section class="course-block course-block-surface"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.layers + '<span>' + esc(ui.overviewIndexTitle || '') + '</span></h3><span class="course-sec-step">' + esc(ui.overviewIndexStep || '') + '</span></div><div class="overview-grid">';
    (META.modules || []).forEach(function (mod) {
      html += '<div class="camp-card"><div class="camp-head"><span class="camp-badge">' + esc(mod.badge) + '</span><span class="read-time">' + esc(mod.subtitle) + '</span></div><h4 class="camp-title">' + esc(mod.title) + '</h4><div class="camp-anchor">' + esc(mod.anchorSummary) + '</div><div class="camp-lesson-pills">';
      LESSONS.filter(function (l) { return l.module === mod.id; }).forEach(function (l) {
        html += '<button class="camp-lesson-btn' + (state.doneSet[l.n] ? ' is-done' : '') + '" type="button" data-go-lesson="' + l.n + '"><strong>第 ' + l.n + ' 课</strong> · ' + esc(l.title) + '</button>';
      });
      html += '</div></div>';
    });
    html += '</div></section><details id="drawer-leader" class="c-drawer"' + (state.leaderMode ? ' open' : '') + '><summary><span class="c-drawer-title">' + ICONS.chat + '<span>' + esc(ui.guardrailSummary || '') + '</span></span>' + ICONS.chevDown + '</summary><div class="c-drawer-body"><h4 class="action-label">' + esc(ui.meetingFlowHeading || '75 分钟聊天节拍') + '</h4><ul class="flow-list">';
    (META.meetingFlow || []).forEach(function (f) { html += '<li><strong>' + esc(f.step) + '（' + esc(f.duration) + '）</strong>：' + esc(f.detail) + '</li>'; });
    html += '</ul><h4 class="action-label">' + esc(ui.safetyHeading || '团契守则') + '</h4><ul class="flow-list">';
    (META.safetyPrinciples || []).forEach(function (s) { html += '<li><strong>' + esc(s.title) + '</strong>：' + esc(s.detail) + '</li>'; });
    return html + '</ul></div></details>' + renderRelatedSermons(ctx);
  }

  function renderScriptureSection(ctx, lesson, titleText) {
    var state = ctx.state, refs = lesson.scriptures || [];
    var html = '<section class="course-block"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.book + '<span>' + esc(titleText) + '</span></h3>'
      + '<button id="scripture-all-toggle" class="scripture-all-toggle" type="button">' + (state.scripturesOpen ? '收起经文' : '展开全部经文') + '</button></div><div id="scripture-chips" class="scripture-chips"' + (state.scripturesOpen ? ' hidden' : '') + '>';
    refs.forEach(function (ref) {
      html += '<button class="scripture-chip" type="button" data-ref="' + esc(ref) + '">' + ICONS.book + '<span>' + esc(ref) + '</span></button>';
    });
    html += '</div><div id="scripture-inline-slot"' + (state.scripturesOpen ? '' : ' hidden') + '><div class="scripture-inline-list">';
    refs.forEach(function (ref, idx) {
      html += '<div class="scripture-inline-box" id="scripture-box-' + idx + '"><div class="scripture-inline-head"><span>' + esc(ref) + '</span></div>'
        + '<div class="scripture-inline-verses" data-ref="' + esc(ref) + '">' + (state.cuvData ? ctx.formatScriptureHtml(ref) : '正在加载经文…') + '</div></div>';
    });
    html += '</div></div>';
    if (ctx.cfg.mode === 'life') {
      html += '<p class="observe-focus"><strong>共读抓手：</strong>' + esc(lesson.readFocus) + '</p>';
      html += renderRelatedBlock(lesson.relatedScriptures, '相关延伸经文（点选原地展开和合本）：');
    } else {
      html += renderRelatedBlock(lesson.relatedScriptures, '相关经文对照（点选原地展开和合本）：');
    }
    return html + '</section>';
  }

  function renderLesson(ctx, lesson) {
    var cfg = ctx.cfg, state = ctx.state, ui = cfg.ui || {};
    var html = '';
    if (cfg.mode === 'portraits') {
      var traits = lesson.traits || {}, p = ui.pronoun || '他';
      html += '<section class="course-block course-block-hl"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.user
        + '<span>一图看懂' + esc(p) + '的生命特点</span></h3><span class="course-sec-step">' + esc(lesson.era) + '</span></div><div class="trait-grid">'
        + '<div class="trait-card"><span class="trait-tag">' + esc(p) + '的特点与光亮</span><p>' + esc(traits.strengths) + '</p></div>'
        + '<div class="trait-card is-struggle"><span class="trait-tag">' + esc(p) + '的软弱与挣扎</span><p>' + esc(traits.struggles) + '</p></div>'
        + '<div class="trait-card is-god"><span class="trait-tag">神在' + esc(p) + '身上的作为</span><p>' + esc(traits.godWork) + '</p></div></div></section>';
      html += renderScriptureSection(ctx, lesson, '核心经文与相关经文（和合本直出）');
      html += '<section class="course-block course-block-surface"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.bulb
        + '<span>圣经观点解读</span></h3><span class="course-sec-step">' + esc(ui.step2Note || '以经文为根据 · 点时间节可本页直听') + '</span></div>'
        + renderInsightsHtml(lesson.insights, 'portraits') + '</section>';
      html += '<section class="course-block"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.chat
        + '<span>照见自己 · 3 道讨论题</span></h3><span class="course-sec-step">' + esc(ui.qStep || '适合个人默想或小组分享') + '</span></div><div class="q-list">';
      (lesson.questions || []).forEach(function (q, idx) {
        html += '<div class="q-card"><div class="q-head"><span class="q-num">第 ' + (idx + 1) + ' 题</span><span class="q-tag">' + esc(q.tag) + '</span></div><p>' + esc(q.ask) + '</p>';
        if (q.inclusive) html += '<p class="q-follow">不同人生阶段切口：' + esc(q.inclusive) + '</p>';
        html += '</div>';
      });
      html += '</div></section>';
      if (Array.isArray(lesson.audios) && lesson.audios.length) {
        html += '<section class="course-block course-block-hl"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.audio
          + '<span>相关讲道选听</span></h3><span class="course-sec-step">点一下直接本页播放</span></div>' + renderAudioCards(lesson.audios, cfg) + '</section>';
      }
      html += renderLibraryExtra(lesson);
      return html + '<details id="drawer-leader" class="c-drawer"' + (state.leaderMode ? ' open' : '') + '><summary><span class="c-drawer-title">'
        + ICONS.compass + '<span>历史背景与小组带领提醒</span></span>' + ICONS.chevDown + '</summary><div class="c-drawer-body"><p>' + esc(lesson.leaderTip) + '</p></div></details>';
    }
    var ice = lesson.icebreaker || {}, pickedKey = state.icePicks[lesson.n] || '';
    html += '<section class="course-block course-block-hl"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.spark
      + '<span>01 · 生活破冰三选一</span></h3><span class="course-sec-step">10 分钟 · 点选一项就能开口</span></div><p class="ice-prompt">' + esc(ice.prompt) + '</p><div class="ice-options">';
    (ice.options || []).forEach(function (opt) {
      html += '<button class="ice-opt' + (pickedKey === opt.key ? ' is-picked' : '') + '" type="button" data-ice-pick="' + esc(opt.key) + '"><span class="ice-key">' + esc(opt.key) + '</span><span>' + esc(opt.text) + '</span></button>';
    });
    html += '</div></section>';
    html += renderScriptureSection(ctx, lesson, '02 · 共读核心经文与相关经文（和合本直出）');
    var myth = lesson.mythBreaker || {};
    html += '<section class="course-block course-block-surface"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.bulb
      + '<span>03 · 圣经经文解读与常见误区解套</span></h3><span class="course-sec-step">10 分钟 · 圣经的观点</span></div>'
      + renderInsightsHtml(lesson.insights, 'life')
      + '<div class="myth-grid"><div class="myth-box"><span class="myth-tag">' + esc(ui.mythTag || '平时容易卡在') + '</span><p>' + esc(myth.myth) + '</p></div>'
      + '<div class="myth-box is-truth"><span class="myth-tag">圣经真实亮光</span><p>' + esc(myth.truth) + '</p></div></div></section>';
    html += '<section class="course-block"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.chat
      + '<span>04 · ' + esc(ui.qTitle || '3 道客厅生活讨论题') + '</span></h3><span class="course-sec-step">' + esc(ui.qStep || '35 分钟 · 照着聊不用念答案') + '</span></div><div class="q-list">';
    (lesson.questions || []).forEach(function (q, idx) {
      html += '<div class="q-card"><div class="q-head"><span class="q-num">第 ' + (idx + 1) + ' 题</span><span class="q-tag">' + esc(q.tag) + '</span></div><p>' + esc(q.ask) + '</p>';
      if (q.followUp) html += '<p class="q-follow">追问一句：' + esc(q.followUp) + '</p>';
      html += '</div>';
    });
    html += '</div>';
    if (lesson.inclusiveTip) html += '<div class="inclusive-box"><strong>' + esc(ui.inclusiveLabel || '同桌包容切口：') + '</strong>' + esc(lesson.inclusiveTip) + '</div>';
    html += '</section>';
    var exp = lesson.experiment || {};
    html += '<section class="course-block course-block-hl"><div class="course-sec-head"><h3 class="course-sec-title">' + ICONS.heart
      + '<span>05 · 本周 1 件小实验与延伸收听</span></h3><span class="course-sec-step">' + esc(ui.experimentStep || '10 分钟 · 温和落地') + '</span></div>'
      + '<div class="action-row"><div class="action-label">' + esc(ui.experimentLabel || '本周小实验（选一件能落地的试一周）') + '</div><p>' + esc(exp.action) + '</p></div>'
      + '<p class="observe-focus">散会前可按各自感动自由简短彼此代祷，不设固定套话。</p>';
    if (Array.isArray(lesson.audios) && lesson.audios.length) {
      html += '<div class="audio-section"><div class="action-label">' + esc(ui.audioHint || '延伸收听建议（点一下直接本页播放）') + '</div>' + renderAudioCards(lesson.audios, cfg) + '</div>';
    }
    var lg = lesson.leaderGuide || {};
    return html + '</section>' + renderLibraryExtra(lesson) + '<details id="drawer-leader" class="c-drawer"' + (state.leaderMode ? ' open' : '') + '><summary><span class="c-drawer-title">'
      + ICONS.compass + '<span>组长带组提醒与神学安全护栏</span></span>' + ICONS.chevDown + '</summary><div class="c-drawer-body"><p><strong>聚会怎么控场：</strong>' + esc(lg.tip) + '</p>'
      + '<div class="safety-box"><strong>' + esc(ui.guardrailLabel || '防伤害与真理底线：') + '</strong>' + esc(lg.guardrail) + '</div></div></details>';
  }

  function renderCatalog(ctx) {
    var cfg = ctx.cfg, META = ctx.META, LESSONS = ctx.LESSONS, state = ctx.state, ui = cfg.ui || {};
    var gHtml = '';
    LESSONS.forEach(function (l) {
      gHtml += '<button class="num-btn' + (state.doneSet[l.n] ? ' is-done' : '') + (state.current === l.n ? ' is-current' : '') + '" type="button" data-go-lesson="' + l.n + '">' + l.n + '</button>';
    });
    document.getElementById('catalog-grid').innerHTML = gHtml;
    var badge = ui.doneBadge || '已读', lHtml = '<button class="catalog-overview-btn" type="button" data-go-lesson="0">' + esc(ui.catalogOverviewBtn || '课程总览') + '</button>';
    if (cfg.mode === 'portraits') {
      (META.volumes || []).forEach(function (vol) {
        lHtml += '<div class="catalog-unit-box"><div class="catalog-unit-head">' + esc(vol.title) + '</div>';
        LESSONS.filter(function (l) { return l.volumeId === vol.id; }).forEach(function (l) {
          lHtml += '<button class="catalog-item-btn' + (state.current === l.n ? ' is-current' : '') + '" type="button" data-go-lesson="' + l.n + '"><span>' + l.n + '. ' + esc(l.person) + ' — ' + esc(l.title) + '</span>' + (state.doneSet[l.n] ? '<span class="volume-badge">' + esc(badge) + '</span>' : '') + '</button>';
        });
        lHtml += '</div>';
      });
    } else {
      (META.modules || []).forEach(function (mod) {
        lHtml += '<div class="catalog-unit-box"><div class="catalog-unit-head">' + esc(mod.badge) + ' · ' + esc(mod.title) + '</div>';
        LESSONS.filter(function (l) { return l.module === mod.id; }).forEach(function (l) {
          lHtml += '<button class="catalog-item-btn' + (state.current === l.n ? ' is-current' : '') + '" type="button" data-go-lesson="' + l.n + '"><span>第 ' + l.n + ' 课 · ' + esc(l.title) + '</span>' + (state.doneSet[l.n] ? '<span class="camp-badge">' + esc(badge) + '</span>' : '') + '</button>';
        });
        lHtml += '</div>';
      });
    }
    document.getElementById('catalog-list').innerHTML = lHtml;
  }

  function buildShareOutline(ctx) {
    var cfg = ctx.cfg, META = ctx.META, state = ctx.state, ui = cfg.ui || {};
    var l = ctx.getLessonByNum(state.current);
    if (state.current === 0 || !l) return (META.title || cfg.title || '') + '\n' + (ui.shareTagline || '') + '\n' + location.href;
    var lines = cfg.mode === 'portraits'
      ? ['【第 ' + l.n + ' 课 · ' + l.person + ' — ' + l.title + '】', '核心经文：' + (l.scriptures || []).join('、'), '相关经文：' + (l.relatedScriptures || []).join('、'), '特点与光亮：' + ((l.traits || {}).strengths || ''), '软弱与挣扎：' + ((l.traits || {}).struggles || ''), '神的作为：' + ((l.traits || {}).godWork || ''), '讨论题：']
      : ['【第 ' + l.n + ' 课 · ' + l.title + '】', '核心经文：' + (l.scriptures || []).join('、'), '相关经文：' + (l.relatedScriptures || []).join('、'), '破冰：' + ((l.icebreaker && l.icebreaker.prompt) || ''), '讨论题：'];
    (l.questions || []).forEach(function (q, idx) { lines.push((idx + 1) + '. ' + q.ask); });
    if (cfg.mode === 'life') lines.push('本周小实验：' + ((l.experiment && l.experiment.action) || ''));
    var note = (state.notes[l.n] || '').trim();
    if (note) lines.push('个人笔记：' + note);
    lines.push((cfg.mode === 'life' ? '小组链接：' : '课程链接：') + location.href);
    return lines.join('\n');
  }

  window.CourseRenderers = {
    ICONS: ICONS, PLAY_ICON: PLAY_ICON, esc: esc,
    renderShellChrome: renderShellChrome, renderLessonPortraits: renderLessonPortraits,
    renderOverview: renderOverview, renderLesson: renderLesson, fillRelatedSermons: fillRelatedSermons,
    renderCatalog: renderCatalog, buildShareOutline: buildShareOutline
  };
})();

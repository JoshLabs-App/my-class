(function () {
  'use strict';

  var RATES = [1, 1.25, 1.5, 2];
  var PLAY_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7.5 5.3a1 1 0 0 1 1.5-.86l10.2 6.7a1 1 0 0 1 0 1.72L9 19.56a1 1 0 0 1-1.5-.86z"/></svg>';
  var PAUSE_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>';

  var audio = new Audio();
  audio.preload = 'metadata';

  var posKey = 'course-audio-pos-v1';
  var rateKey = 'course-audio-rate-v1';
  var mapCache = null;
  var mapPromise = null;
  var currentTrack = null;
  var playbackRate = 1;
  var positions = {};
  var seeking = false;
  var pendingSeek = null;
  var lastSavedAt = 0;
  var eventsBound = false;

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

  function loadMap() {
    if (mapCache) return Promise.resolve(mapCache);
    if (mapPromise) return mapPromise;
    var av = document.documentElement.getAttribute('data-asset-v') || '';
    var url = 'audios-map.json' + (av ? ('?v=' + encodeURIComponent(av)) : '');
    mapPromise = fetch(url)
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { mapCache = j || {}; return mapCache; })
      .catch(function () { return {}; });
    return mapPromise;
  }

  function fmtTime(sec) {
    var s = Math.max(0, Math.floor(Number(sec) || 0));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var r = s % 60;
    var mm = m < 10 && h > 0 ? '0' + m : String(m);
    var rr = r < 10 ? '0' + r : String(r);
    return h > 0 ? (h + ':' + mm + ':' + rr) : (mm + ':' + rr);
  }

  function savePosition(force) {
    if (!currentTrack || !currentTrack.short) return;
    var now = Date.now();
    if (!force && now - lastSavedAt < 3000) return;
    lastSavedAt = now;
    var t = Math.floor(audio.currentTime || 0);
    if (t > 0) {
      positions[currentTrack.short] = t;
      writeLS(posKey, positions);
    }
  }

  function updateBarUI(statusOverride) {
    var bar = $('cp-player-bar');
    if (!bar) return;
    if (!currentTrack) {
      bar.hidden = true;
      document.body.classList.remove('has-player');
      return;
    }
    bar.hidden = false;
    document.body.classList.add('has-player');

    $('cp-title').textContent = currentTrack.title || '';
    $('cp-speaker').textContent = currentTrack.speaker || '';
    var ext = $('cp-ext-link');
    if (ext) ext.href = currentTrack.url || '#';

    var toggle = $('cp-toggle-btn');
    if (toggle) {
      var playing = !audio.paused && !audio.ended;
      toggle.innerHTML = playing ? PAUSE_SVG : PLAY_SVG;
      toggle.setAttribute('aria-label', playing ? '暂停播放' : '继续播放');
    }

    var rateBtn = $('cp-rate-btn');
    if (rateBtn) rateBtn.textContent = playbackRate + 'x';

    var dur = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (currentTrack.dur || 0);
    var cur = audio.currentTime || 0;
    var pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;

    if (statusOverride) {
      $('cp-time').textContent = statusOverride;
    } else if (dur > 0) {
      $('cp-time').textContent = fmtTime(cur) + ' / ' + fmtTime(dur);
    } else {
      $('cp-time').textContent = fmtTime(cur);
    }

    var range = $('cp-range');
    if (range && !seeking) range.value = pct.toFixed(1);
  }

  function syncCards() {
    document.querySelectorAll('.audio-card[data-audio-short]').forEach(function (card) {
      var sh = card.getAttribute('data-audio-short');
      var isCurrent = !!(currentTrack && currentTrack.short === sh);
      var isPlaying = isCurrent && !audio.paused && !audio.ended;
      card.classList.toggle('is-active', isCurrent);
      card.classList.toggle('is-playing', isPlaying);
      var pill = card.querySelector('.audio-go');
      if (pill) {
        pill.innerHTML = (isPlaying ? PAUSE_SVG : PLAY_SVG) + '<span>' + (isPlaying ? '暂停' : (isCurrent ? '继续' : '收听')) + '</span>';
      }
    });
    document.querySelectorAll('.insight-clip-btn[data-clip-short]').forEach(function (btn) {
      var sh = btn.getAttribute('data-clip-short');
      var secAttr = btn.getAttribute('data-clip-sec');
      var isCurrent = !!(currentTrack && currentTrack.short === sh && (secAttr === null || Number(currentTrack.seekSec) === Number(secAttr)));
      var isPlaying = isCurrent && !audio.paused && !audio.ended;
      btn.classList.toggle('is-active', isCurrent);
      btn.classList.toggle('is-playing', isPlaying);
    });
  }

  function applyEntryAndPlay(track, entry) {
    var src = entry && entry.src;
    if (!src) {
      updateBarUI('音频暂未收录直链，请点右侧“主站”收听');
      syncCards();
      return;
    }
    var hasSeek = typeof track.seekSec === 'number' && !isNaN(track.seekSec) && track.seekSec >= 0;
    var saved = Number(positions[track.short] || 0);
    var startAt = hasSeek ? track.seekSec : (saved > 5 ? saved : Number(entry.startSec || 0));
    currentTrack = {
      short: track.short,
      title: track.title,
      speaker: track.speaker,
      url: track.url,
      src: src,
      dur: Number(entry.dur || 0),
      seekSec: hasSeek ? track.seekSec : null
    };
    pendingSeek = startAt > 0 ? startAt : null;
    audio.src = src;
    audio.playbackRate = playbackRate;
    updateBarUI(hasSeek ? ('跳至 ' + fmtTime(track.seekSec) + ' 加载中…') : '加载音频中…');
    syncCards();

    var p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(function () {
        updateBarUI('轻点播放键开始收听');
        syncCards();
      });
    }
  }

  function playTrack(track) {
    if (!track || !track.short) return;
    var hasSeek = typeof track.seekSec === 'number' && !isNaN(track.seekSec) && track.seekSec >= 0;
    if (currentTrack && currentTrack.short === track.short && currentTrack.src) {
      if (hasSeek) {
        currentTrack.seekSec = track.seekSec;
        if (audio.readyState >= 1) {
          try { audio.currentTime = track.seekSec; } catch (e) {}
          pendingSeek = null;
        } else {
          pendingSeek = track.seekSec;
        }
        audio.playbackRate = playbackRate;
        audio.play().catch(function () {});
        updateBarUI('跳至 ' + fmtTime(track.seekSec));
        syncCards();
        return;
      }
      currentTrack.seekSec = null;
      if (audio.paused || audio.ended) {
        audio.playbackRate = playbackRate;
        audio.play().catch(function () {});
      } else {
        audio.pause();
        savePosition(true);
      }
      updateBarUI();
      syncCards();
      return;
    }

    if (mapCache) {
      applyEntryAndPlay(track, mapCache[track.short]);
    } else {
      currentTrack = { short: track.short, title: track.title, speaker: track.speaker, url: track.url, dur: 0 };
      updateBarUI('正在获取音频地址…');
      syncCards();
      loadMap().then(function (m) {
        if (!currentTrack || currentTrack.short !== track.short) return;
        applyEntryAndPlay(track, m[track.short]);
      });
    }
  }

  function closePlayer() {
    savePosition(true);
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    currentTrack = null;
    pendingSeek = null;
    updateBarUI();
    syncCards();
  }

  function bindBarEvents() {
    var toggle = $('cp-toggle-btn');
    if (!toggle || eventsBound) return;
    eventsBound = true;

    toggle.addEventListener('click', function () {
      if (!currentTrack) return;
      if (audio.paused || audio.ended) audio.play().catch(function () {});
      else { audio.pause(); savePosition(true); }
      updateBarUI();
      syncCards();
    });

    $('cp-back-btn').addEventListener('click', function () {
      if (!currentTrack) return;
      audio.currentTime = Math.max(0, (audio.currentTime || 0) - 15);
      savePosition(true);
      updateBarUI();
    });

    $('cp-fwd-btn').addEventListener('click', function () {
      if (!currentTrack) return;
      var max = isFinite(audio.duration) ? audio.duration : (audio.currentTime || 0) + 15;
      audio.currentTime = Math.min(max, (audio.currentTime || 0) + 15);
      savePosition(true);
      updateBarUI();
    });

    $('cp-rate-btn').addEventListener('click', function () {
      var idx = RATES.indexOf(playbackRate);
      playbackRate = RATES[(idx + 1) % RATES.length];
      audio.playbackRate = playbackRate;
      writeLS(rateKey, playbackRate);
      updateBarUI();
    });

    $('cp-close-btn').addEventListener('click', closePlayer);

    var range = $('cp-range');
    range.addEventListener('input', function () {
      seeking = true;
      var dur = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (currentTrack && currentTrack.dur || 0);
      if (dur > 0) $('cp-time').textContent = fmtTime((Number(range.value) / 100) * dur) + ' / ' + fmtTime(dur);
    });
    range.addEventListener('change', function () {
      seeking = false;
      var dur = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      if (dur > 0) {
        audio.currentTime = (Number(range.value) / 100) * dur;
        savePosition(true);
      }
      updateBarUI();
    });

    audio.addEventListener('loadedmetadata', function () {
      if (pendingSeek != null && isFinite(audio.duration) && pendingSeek < audio.duration - 2) {
        try { audio.currentTime = pendingSeek; } catch (e) {}
      }
      pendingSeek = null;
      audio.playbackRate = playbackRate;
      updateBarUI();
    });
    audio.addEventListener('playing', function () { updateBarUI(); syncCards(); });
    audio.addEventListener('pause', function () { savePosition(true); updateBarUI(); syncCards(); });
    audio.addEventListener('timeupdate', function () { savePosition(false); updateBarUI(); });
    audio.addEventListener('ended', function () {
      if (currentTrack && currentTrack.short) {
        delete positions[currentTrack.short];
        writeLS(posKey, positions);
      }
      updateBarUI('已听完');
      syncCards();
    });
    audio.addEventListener('error', function () {
      updateBarUI('直链加载受阻，点右方“主站”打开');
      syncCards();
    });
  }

  function init(cfg) {
    if (cfg && cfg.keys) {
      if (cfg.keys.audioPos) posKey = cfg.keys.audioPos;
      if (cfg.keys.audioRate) rateKey = cfg.keys.audioRate;
    }
    var savedPos = readLS(posKey, {});
    if (savedPos && typeof savedPos === 'object') positions = savedPos;
    var savedRate = Number(readLS(rateKey, 1));
    if (RATES.indexOf(savedRate) >= 0) playbackRate = savedRate;
    bindBarEvents();
    loadMap();
  }

  window.__TINGDAO_IS_PLAYING__ = function () {
    return !audio.paused && !audio.ended;
  };
  window.CoursePlayer = { init: init, playTrack: playTrack, syncCards: syncCards, closePlayer: closePlayer };
})();

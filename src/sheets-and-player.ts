// 听到（Tingdao）v2 底部弹层（登录 / 起名 / 记笔记 / 报错 / 分享）+ 迷你播放条 + 全屏播放页与拖拽进度同步

import { fullLessonTitle, lessonArtwork } from './audio-fsm.ts';
import { PROD_ORIGIN, avatarSlugFor, spName, speakerCoverSlug } from './catalog.ts';
import { absMedia } from './endpoints.ts';
import { likeLabel, onFeedRequireLogin } from './feeds.ts';
import { isNativeShell, shareImageViaNative, shareViaNative } from './native-bridge.ts';
import { $mini, $player, $sheet, $transcript, catalog, flushDirtyView, offlineUi, player, scheduleRender, store, sync, toast, ui } from './runtime.ts';
import { findOffline, offlineKey } from './store.ts';
import { generateNicknames } from './sync.ts';
import { TranscriptController, clock, copyToClipboard, esc } from './transcript.ts';
import type { LessonItem } from './types.ts';
import { cleanAudioUrl, shareText } from './share-text.ts';
import { canUseAskbibleLogin, restoreLoginSheet } from './email-login.ts';
import { transportHtml } from './transport.ts';
import { ICON, REPORT_KINDS, bookCover, card, cover, extRow, progressLine, row, setHtmlKeepImages, videoRowHtml } from './ui-kit.ts';

let scrubDrag: number | null = null;

export function altSwitchHtml(lesson: LessonItem): string {
  if (!lesson.audioAlts?.length) return '';
  const defLabel = lesson.audioLabel || '中文';
  const curAlt = player.activeAlt(lesson);
  const cur = curAlt?.label || defLabel;
  return `<div class="alt-switch" role="group" aria-label="音频版本">${[defLabel, ...lesson.audioAlts.map((a) => a.label)]
    .map((n) => `<button type="button" data-action="switch-alt" data-label="${esc(n)}" aria-pressed="${n === cur}"${n === cur ? ' class="on"' : ''}>${esc(n)}</button>`)
    .join('')}</div>${curAlt?.note ? `<p class="alt-note">${esc(curAlt.note)}</p>` : ''}`;
}

export function openSheet(innerHtml: string): void {
  const panel = $sheet.querySelector('.sheet-panel') as HTMLElement;
  panel.innerHTML = innerHtml;
  $sheet.hidden = false;
  document.body.style.overflow = 'hidden';
  history.pushState({ overlay: 'sheet' }, '');
}

export function closeSheet(fromPop = false): void {
  if ($sheet.hidden) return;
  $sheet.hidden = true;
  if ($player.hidden && !tscript.open) document.body.style.overflow = '';
  if (!fromPop && history.state?.overlay === 'sheet') history.back();
}

const sheetHead = (title: string, right = '<span class="sheet-link"></span>', left = '取消'): string =>
  `<div class="sheet-head"><button class="sheet-link" type="button" data-action="close-sheet">${left}</button><div class="nav-title">${title}</div>${right}</div>`;

export function openLoginSheet(): void {
  openSheet(
    sheetHead('登录同步') +
      `<p class="lead">登录后，收听进度、收藏金句与笔记会在手机与电脑间实时增量同步。</p>` +
      `<div class="stack">` +
      (canUseAskbibleLogin()
        ? `<button class="btn" type="button" data-action="askbible-login">用「寻到」登录</button><p class="hint">寻到已登录的话，点一下就好，不用收邮件。</p>`
        : '') +
      `<input id="login-email" class="field" type="email" inputmode="email" autocomplete="email" placeholder="输入邮箱地址" />` +
      `<button class="btn" type="button" data-action="email-login">发送登录邮件</button>` +
      `<p class="hint">不用设密码，在邮件里点确认就能登录。</p>` +
      `<div id="login-pick" class="login-pick" hidden><div class="login-pick-num"></div><p class="hint">在邮件里点「确认登录」，再点这个数字</p></div>` +
      `<input id="login-code" class="field" type="text" inputmode="numeric" maxlength="6" placeholder="或者输入邮件里的 6 位验证码" hidden />` +
      `<button class="btn" type="button" data-action="email-verify" hidden>验证并登录</button>` +
      `<p id="login-status" class="hint"></p>` +
      `</div>`,
  );
  restoreLoginSheet();
}

onFeedRequireLogin(openLoginSheet);

export const namePicker = { list: [] as string[], firstTime: false };
export async function openNameSheet(firstTime = false): Promise<void> {
  namePicker.firstTime = firstTime;
  namePicker.list = await generateNicknames(6, (xs) => sync.checkTakenNames(xs));
  renderNameSheet();
}

export function renderNameSheet(): void {
  const curName = sync.user?.nick || store.s.displayName || '';
  const chips = namePicker.list.map((n) => `<button class="chip outline name-pick" type="button" data-action="pick-name" data-v="${esc(n)}">${esc(n)}</button>`).join('');
  openSheet(
    sheetHead(namePicker.firstTime ? '选个听友名字' : '修改公开名字', `<button class="sheet-link strong" type="button" data-action="save-name">确定</button>`, namePicker.firstTime ? '稍后' : '取消') +
      `<p class="hint">这个名字会显示在「听友动态」和文字版修订署名里，点选一个或自己写：</p>` +
      `<div class="name-picks">${chips}<button class="chip outline" type="button" data-action="reroll-names">换一组</button></div>` +
      `<input id="name-input" class="field" maxlength="16" placeholder="输入名字（最多 16 字）" value="${esc(curName)}" />`,
  );
}

export function openNoteSheet(): void {
  const cur = player.current;
  if (!cur) return;
  const at = Math.max(0, player.time - 5);
  $sheet.dataset.noteLesson = cur.id;
  $sheet.dataset.noteAt = String(at);
  openSheet(
    sheetHead(`记一句 · ${clock(at)}`, `<button class="sheet-link strong" type="button" data-action="save-note">保存</button>`) +
      `<textarea id="note-text" class="field" maxlength="2000" placeholder="写下此刻的感动或要点（以后点时间直接跳回这里听）"></textarea>`,
  );
  setTimeout(() => document.getElementById('note-text')?.focus(), 40);
}

export const reportController = {
  ctx: null as { lesson: LessonItem; at: number; segS: number | null; quote: string; tkey: string | null; seg?: number } | null,
  fromPlayer(): void {
    const cur = player.current;
    if (!cur) return;
    const at = player.time || 0;
    const key = tscript.keyFor(cur);
    const segs = key ? tscript.ready.get(key) : null;
    let seg: { s: number; t: string } | null = null;
    if (Array.isArray(segs)) {
      for (const x of segs) if (x.s <= Math.max(0, at - 3)) seg = x;
    }
    this.open({ lesson: cur, at, segS: seg?.s ?? null, quote: seg?.t || '', tkey: key });
  },
  open(ctx: { lesson: LessonItem; at: number; segS: number | null; quote: string; tkey: string | null; seg?: number }): void {
    this.ctx = ctx;
    const q = ctx.quote ? `<blockquote class="report-q">${esc(ctx.quote)}</blockquote>` : `<p class="report-q none">播放到 ${clock(ctx.at)} 的位置</p>`;
    const fix = ctx.seg != null ? `<button class="btn report-fix" type="button" data-action="report-edit">字写错了？直接改，改完大家马上看到${ICON.chev}</button><p class="hint report-or">需要重新生成音频的问题，点类型交给我们：</p>` : '';
    openSheet(
      sheetHead(`报错 · ${clock(ctx.at)}`) +
        q +
        fix +
        `<input id="report-note" class="field" maxlength="500" placeholder="补一句说明（可不填）" />` +
        `<div class="report-kinds">${REPORT_KINDS.map(([k, label]) => `<button class="report-kind" type="button" data-action="report-send" data-v="${k}">${label}</button>`).join('')}</div>` +
        `<p class="hint">点一个类型即提交，不用登录，音频不暂停</p>`,
    );
  },
  async send(kind: string): Promise<void> {
    const c = this.ctx;
    if (!c) return;
    const note = String((document.getElementById('report-note') as HTMLInputElement | null)?.value || '');
    closeSheet();
    try {
      await sync.submitSpotReport({ lessonId: c.lesson.id, kind, note, at: c.at, tkey: c.tkey, segS: c.segS, quote: c.quote });
      toast('已收到，谢谢！');
    } catch {
      toast('提交未成功，请稍后再试');
    }
  },
};

export const tscript = new TranscriptController({
  el: $transcript,
  player,
  store,
  sync,
  toast,
  onRequireLogin: openLoginSheet,
  onOpenReport: (ctx) => reportController.open(ctx),
  onClose: flushDirtyView,
  icons: ICON,
});

export const shareSheet = {
  ctx: null as { title: string; url: string; audio: string; speaker: string } | null,
  open(lesson: LessonItem): void {
    const shareLink = catalog.shortShareUrl('l', lesson.key, PROD_ORIGIN) || `${PROD_ORIGIN}/?l=${lesson.key}`;
    this.ctx = { title: fullLessonTitle(lesson), url: shareLink, audio: player.resolveSrc(lesson), speaker: spName(lesson.speakerName) };
    const canSystemShare = isNativeShell() || typeof navigator.share === 'function';
    openSheet(
      `<div class="sheet-head"><button class="sheet-link" type="button" data-action="close-sheet">取消</button><div class="nav-title">分享这一课</div><span class="sheet-link"></span></div>` +
        `<div class="share-opts" id="share-card">` +
        (canSystemShare ? `<button class="btn" type="button" data-action="share-pick" data-v="system">${ICON.share} 系统分享…</button>` : '') +
        `<button class="btn ${canSystemShare ? 'ghost' : ''}" type="button" data-action="share-pick" data-v="text">复制分享文字</button>` +
        `</div>`,
    );
    const host = $sheet.querySelector('#share-card') as HTMLElement;
    const book = catalog.bookByArg(lesson.bookKey);
    // 二维码分享图：按需懒加载，不占首屏包；加载失败时保留上面的复制按钮
    import('/app/share-card.js?v=__SHARE_V__')
      .then((m: { mountShare: (h: HTMLElement, i: unknown) => void }) =>
        m.mountShare(host, {
          lesson,
          shortUrl: shareLink,
          activeUrl: this.ctx!.audio,
          bookDesc: book?.desc,
          bookCover: book?.cover,
          avatarUrl: absMedia(avatarSlugFor(lesson.teacher) || avatarSlugFor(lesson.speakerName) || ''),
          speakerFull: spName(lesson.speakerName),
          speakerSlug: speakerCoverSlug(lesson.teacher) || speakerCoverSlug(lesson.speakerName) || undefined,
          absMedia,
          toast,
          copy: copyToClipboard,
          shareImage: (dataUrl: string, filename: string) => shareImageViaNative(dataUrl, filename),
        }),
      )
      .catch(() => {});
  },
  async pick(v: string): Promise<void> {
    const c = this.ctx;
    if (!c) return;
    closeSheet();
    const audio = c.audio ? cleanAudioUrl(new URL(c.audio, location.href).href) : '';
    const text = shareText(c.title, c.speaker, audio, c.url);
    if (v === 'system') {
      if (shareViaNative(text)) return;
      try {
        await navigator.share({ title: c.title, text });
      } catch {}
      return;
    }
    if (await copyToClipboard(text)) toast('已复制，粘贴到微信发给朋友');
  },
};

export function renderMini(): void {
  const c = player.current;
  $mini.hidden = !c;
  if (!c) return;
  const v = player.duration > 0 ? player.time / player.duration : store.fraction(c.id);
  const timeStr = player.duration > 0 ? `${clock(player.time)} / ${clock(player.duration)}` : '';
  const b = catalog.booksByKey.get(c.bookKey);
  const fallback = b ? bookCover(b, 48) : cover(c.bookInitial || '听', 48, c.bookCategory || '新约');
  const art = lessonArtwork(c);
  const thumb = art
    ? `<img class="mini-art${art.wide ? ' wide' : ''}" src="${esc(art.src)}" alt="" decoding="async" onerror="this.outerHTML=this.dataset.fb" data-fb="${esc(fallback)}" />`
    : fallback;

  setHtmlKeepImages(
    $mini,
    `<div class="mini-body" data-action="open-player" role="button" tabindex="0" aria-label="打开播放页">` +
      `${thumb}` +
      `<div class="mini-text"><div class="mini-title">${esc(fullLessonTitle(c))}</div><div class="mini-sub">${esc(c.teacher)}</div></div>` +
      transportHtml({ style: 'mini', playing: player.isPlaying, buffering: player.isBuffering, icons: ICON }) +
      `</div>` +
      `<div class="mini-foot"><div id="mini-progress">${progressLine(v)}</div><span class="mini-time">${timeStr}</span></div>`,
  );
}

export function renderPlayerOverlay(): void {
  const c = player.current;
  if (!c) {
    closePlayerOverlay();
    return;
  }
  const fav = store.isFavorite(c.id);
  const liked = sync.likes.has(c.id);
  const next = player.nextLesson;
  tscript.probe(c, scheduleRender);
  const rateStr = player.rate === 1 || player.rate === 1.5 ? `${player.rate.toFixed(1)}×` : `${player.rate.toFixed(2)}×`;
  const tool = (icon: string, caption: string, action: string, extra = '', attrs = '') =>
    `<button class="tool ${extra}" type="button" data-action="${action}"${action === 'next' && !next ? ' disabled' : ''}${attrs}><span class="tool-icon">${icon}</span><span>${caption}</span></button>`;

  let foot = '';
  if (player.loadFailed) foot = `<p class="player-note warn">这课音频暂时打不开，请检查网络后再试</p>`;
  else if (player.isIntroPlaying) foot = `<p class="player-note">正在播放来源声明，随后开始正课（拖动进度条可跳过）</p>`;
  else if (player.isBuffering) foot = `<p class="player-note">正在加载音频…</p>`;
  else if (next && store.s.autoNext) foot = `<p class="player-note">听完自动播放 ${esc(next.title)}</p>`;

  const notes = store.notesFor(c.id);
  let studyRows = '';
  const goBtn = (href: string, title: string, caption: string, icon: string) =>
    row({ action: 'player-go', data: `data-href="${esc(href)}"`, title, caption, lead: `<div class="lead-icon">${icon}</div>`, trail: ICON.chev });
  if (c.guide) studyRows += goBtn(`#/guide/${c.key}`, c.guide.title, c.guide.caption, ICON.doc);
  if (c.id.startsWith('sx-')) studyRows += goBtn(`#/theology/lesson/${c.id.slice(3).replace(/~guide$/, '')}`, '回到神学课页', '要点、讲稿、闪卡、自测', ICON.doc);
  if (c.fileUrl) studyRows += extRow(c.fileUrl, ICON.doc, `${c.pdfLabel || '讲章'} PDF`, '讲义');
  if (c.videoUrl) studyRows += videoRowHtml(c, ui.videoKey, false, false);
  if (notes.length) studyRows += goBtn('#/notes', '我的笔记', `${notes.length} 条`, ICON.pencil);

  const credit = c.source ? `<button class="player-credit" type="button" data-action="open-transcript" data-id="${c.key}">合成配音，非讲员本人 · 原讲道 © ${esc(c.source.org)}</button>` : '';
  const hasTs = tscript.has(c);
  const dlK = offlineKey(c.id, player.alt);
  const dlPct = offlineUi.active.get(dlK);
  const dlDone = Boolean(findOffline(c.id, player.alt));
  const dlBtn = c.audioUrl
    ? tool(
        dlPct != null ? ICON.spinner : dlDone ? ICON.downloadDone : ICON.download,
        dlPct != null ? (dlPct > 0 ? `${dlPct}%` : '下载中') : dlDone ? '已下载' : '下载',
        'dl',
        dlDone ? 'filled' : '',
        ` data-v="${esc(dlPct != null ? `cancel|${dlK}` : dlDone ? `rm|${dlK}` : 'add')}"`,
      )
    : '';
  const topMid = hasTs
    ? `<div class="player-seg"><span class="on">播放器</span><button type="button" data-action="open-transcript" data-id="${c.key}">文稿同屏</button></div>`
    : `<div class="nav-title">${esc(`${c.bookName} · ${c.idx} / ${c.seriesCount || 1}`)}</div>`;

  setHtmlKeepImages(
    $player,
    `<div class="player-inner">
      <div class="player-top"><button class="icon-btn" type="button" data-action="close-player" aria-label="收起">${ICON.down}</button><div class="player-top-mid">${topMid}</div><button class="icon-btn" type="button" data-action="share-current" aria-label="分享">${ICON.share}</button></div>
      <div class="player-cover">${c.cover ? `<img class="player-wide" src="${esc(absMedia(c.cover))}" alt="" decoding="async" onerror="this.outerHTML=this.dataset.fb" data-fb="${esc(cover(c.bookInitial, 216, c.bookCategory, c.bookName))}" />` : cover(c.bookInitial, 216, c.bookCategory, c.bookName)}</div>
      <h2 class="player-title">${esc(fullLessonTitle(c))}</h2>
      <p class="player-sub">${esc([`${c.bookName} · ${c.idx}/${c.seriesCount || 1}`, c.teacher, c.day].filter(Boolean).join(' · '))}</p>
      ${altSwitchHtml(c)}
      <div class="scrub"><div class="scrub-tip" id="scrub-tip" hidden>0:00</div><div class="scrub-track" id="scrub" role="slider" tabindex="0" aria-label="播放进度"><div class="bar"><i id="scrub-fill"></i></div><div class="knob" id="scrub-knob"></div></div><div class="scrub-times"><span id="t-cur"></span><span id="t-left"></span></div></div>
      ${transportHtml({ style: 'full', playing: player.isPlaying, buffering: player.isBuffering, icons: ICON })}
      <div class="tools">${tool(rateStr, '倍速', 'rate')}${tool(ICON.pencilLine, '记一句', 'note')}${tool(ICON.thumb, likeLabel(c.id), 'like-current', liked ? 'filled' : '')}${tool(ICON.heart, '收藏', 'fav-current', fav ? 'filled' : '')}${tool(ICON.nextEnd, '下一课', 'next')}</div>
      <div class="tools tools-2" style="--n:${2 + (hasTs ? 1 : 0) + (c.originalAudioUrl ? 1 : 0) + (c.audioUrl ? 1 : 0)}">${hasTs ? tool(ICON.doc, '文字版', 'open-transcript', '', ` data-id="${c.key}"`) : ''}${dlBtn}${tool(ICON.autoNext, `连播 ${store.s.autoNext ? '开' : '关'}`, 'auto-next', store.s.autoNext ? '' : 'off', ` role="switch" aria-checked="${store.s.autoNext}"`)}${c.originalAudioUrl ? tool(ICON.wave, player.line === 'original' ? '官网原音频' : '降噪版', 'switch-line', '', ' aria-label="切换音频线路"') : ''}${tool(ICON.flag, '报错', 'report-here')}</div>
      ${foot}
      ${studyRows ? `<div class="player-study"><h3 class="player-study-title">本课学习</h3>${card(studyRows)}</div>` : ''}
      ${credit}
    </div>`,
  );
  updateTimeUi();
}

export function updateTimeUi(): void {
  const d = player.duration;
  const v = scrubDrag ?? (d > 0 ? Math.min(player.time / d, 1) : 0);
  const fill = document.getElementById('scrub-fill');
  if (fill) {
    fill.style.width = `${v * 100}%`;
    const knob = document.getElementById('scrub-knob');
    if (knob) knob.style.left = `${v * 100}%`;
    const curEl = document.getElementById('t-cur');
    if (curEl) curEl.textContent = clock(v * d || 0);
    const leftEl = document.getElementById('t-left');
    if (leftEl) leftEl.textContent = d > 0 ? `-${clock(Math.max(0, d - v * d))}` : '--:--';
    const tip = document.getElementById('scrub-tip');
    if (tip) {
      if (scrubDrag != null && d > 0) {
        tip.hidden = false;
        tip.textContent = clock(v * d);
      } else {
        tip.hidden = true;
      }
    }
    document.getElementById('scrub')?.setAttribute('aria-valuenow', String(Math.round(v * 100)));
  }
  const heroCard = document.querySelector<HTMLElement>('.hero-resume[data-resume-id]');
  if (heroCard && player.current && heroCard.dataset.resumeId === player.current.id && d > 0) {
    const frac = Math.min(Math.max(player.time / d, 0), 1);
    const hf = document.getElementById('hero-prog-fill');
    if (hf) hf.style.width = `${(frac * 100).toFixed(1)}%`;
    const hs = document.getElementById('hero-prog-status');
    const p = store.progress(player.current.id);
    if (hs) {
      hs.textContent = p?.finished
        ? '已听完 · 可随时重温'
        : `已听 ${Math.floor(frac * 100)}% · 剩余 ${Math.max(1, Math.floor((d - player.time) / 60))} 分钟`;
    }
  }
  const mp = document.querySelector<HTMLElement>('#mini-progress i');
  if (mp && d > 0) mp.style.width = `${Math.min(player.time / d, 1) * 100}%`;
  const mt = document.querySelector<HTMLElement>('.mini-time');
  if (mt && d > 0) mt.textContent = `${clock(player.time)} / ${clock(d)}`;
  if ('mediaSession' in navigator && d > 0 && navigator.mediaSession.setPositionState) {
    try {
      navigator.mediaSession.setPositionState({ duration: d, position: Math.min(player.time, d), playbackRate: player.rate });
    } catch {}
  }
  tscript.syncActive();
  tscript.syncBar();
}

export function openPlayerOverlay(): void {
  if (!player.current) return;
  renderPlayerOverlay();
  $player.hidden = false;
  document.body.style.overflow = 'hidden';
  history.pushState({ overlay: 'player' }, '');
}

export function closePlayerOverlay(fromPop = false): void {
  if ($player.hidden) return;
  $player.hidden = true;
  if (ui.videoKey) {
    ui.videoKey = '';
    ui.videoPinned = false;
  }
  if (!tscript.open && $sheet.hidden) document.body.style.overflow = '';
  if (!fromPop && history.state?.overlay === 'player') history.back();
  flushDirtyView();
}

// 进度条拖拽（确保释放全部临时监听器，防内存泄漏）
$player.addEventListener('pointerdown', (e: PointerEvent) => {
  const track = (e.target as HTMLElement | null)?.closest?.('#scrub') as HTMLElement | null;
  if (!track) return;
  const rect = track.getBoundingClientRect();
  const ratioAt = (x: number) => Math.min(Math.max((x - rect.left) / rect.width, 0), 1);
  track.setPointerCapture(e.pointerId);
  track.classList.add('dragging');
  scrubDrag = ratioAt(e.clientX);
  updateTimeUi();
  const move = (ev: PointerEvent) => {
    scrubDrag = ratioAt(ev.clientX);
    updateTimeUi();
  };
  const up = () => {
    track.removeEventListener('pointermove', move);
    track.removeEventListener('pointerup', up);
    track.removeEventListener('pointercancel', up);
    track.removeEventListener('lostpointercapture', up);
    track.classList.remove('dragging');
    if (scrubDrag != null && player.duration > 0) player.seek(scrubDrag * player.duration);
    scrubDrag = null;
    updateTimeUi();
  };
  track.addEventListener('pointermove', move);
  track.addEventListener('pointerup', up, { once: true });
  track.addEventListener('pointercancel', up, { once: true });
  track.addEventListener('lostpointercapture', up, { once: true });
});

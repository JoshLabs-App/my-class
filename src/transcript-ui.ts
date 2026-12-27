// 文字版 UI 交互引擎（按需懒加载，不占主包首屏体积）
// 负责完整文稿渲染、双语成对高亮、长按/双击金句收藏与众包错字修订表单。

import { fullLessonTitle } from './audio-fsm.ts';
import { clock, copyToClipboard, esc, renderSourceNote, splitSentences, type SegItem, type TranscriptController } from './transcript.ts';
import { transportHtml } from './transport.ts';

function fixFormHtml(seg: SegItem): string {
  return `<div class="tscript-fix" role="dialog" aria-label="报错字"><div class="tscript-inner">
    <div class="player-top"><button class="text-btn" type="button" data-action="tscript-fix-close">关闭</button><div class="nav-title">报错字</div><button class="text-btn strong" type="button" data-action="tscript-fix-submit">提交</button></div>
    <p class="tscript-sub">这段话是：</p>
    <div class="tscript-was">${esc(seg.t)}</div>
    <p class="tscript-sub">改成正确的：</p>
    <textarea id="tscript-fix-text" maxlength="2000" rows="8">${esc(seg.t)}</textarea>
    <p class="tscript-sub">提交后马上生效，大家看到的这一段会换成你改的，并在下面写上你的名字和版本号。</p>
  </div></div>`;
}

export function barHtml(ctrl: TranscriptController): string {
  const l = ctrl.lesson;
  if (!l) return '';
  const cur = ctrl.player.isCurrent(l);
  const playing = cur && ctrl.player.isPlaying;
  const d = cur ? ctrl.player.duration : 0;
  const frac = d > 0 ? ctrl.player.time / d : ctrl.store.fraction(l.id);
  const topBtn = ctrl.segs
    ? `<button class="tscript-close tscript-top" type="button" data-action="tscript-top" aria-label="${ctrl.atTop ? '回到当前位置' : '回到顶部'}">${ctrl.atTop ? '当前' : '顶部'}</button>`
    : '<span></span>';
  return (
    `<div class="tscript-bar-inner">` +
    `<div class="tscript-bar-prog"><div id="tscript-progress"><div class="progress"><i style="width:${Math.min(Math.max(frac, 0), 1) * 100}%"></i></div></div><span class="tscript-time">${d > 0 ? `${clock(ctrl.player.time)} / ${clock(d)}` : ''}</span></div>` +
    `<div class="tscript-bar-row">` +
    `<button class="tscript-close" type="button" data-action="close-transcript">关闭</button>` +
    transportHtml({ style: 'bar', playing, buffering: cur && ctrl.player.isBuffering, skipEnabled: cur, toggleAction: 'tscript-toggle', icons: ctrl.icons }) +
    `${topBtn}</div></div>`
  );
}

export function renderTranscript(ctrl: TranscriptController, segs: SegItem[] | 'loading' | null): void {
  const l = ctrl.lesson;
  if (!l) return;
  ctrl.rawSegs = Array.isArray(segs) ? segs : null;
  ctrl.segs = Array.isArray(segs) ? ctrl.mergeEdits(segs) : null;
  ctrl.activeIdx = -1;

  let body: string;
  if (segs === 'loading') body = `<p class="tscript-note">正在取文字版…</p>`;
  else if (!ctrl.segs) body = `<p class="tscript-note">这一课还没有文字版。</p>`;
  else {
    const isEn = (t: string) => !/[\u4e00-\u9fff]/.test(t);
    ctrl.mate = ctrl.segs.map(() => -1);
    ctrl.segs.forEach((x, i) => {
      const y = ctrl.segs![i + 1];
      if (y && ctrl.mate[i] < 0 && isEn(x.t) && !isEn(y.t)) {
        ctrl.mate[i] = i + 1;
        ctrl.mate[i + 1] = i;
      }
    });
    const cls = (x: SegItem, i: number) =>
      (x.h ? ' head' : '') + (isEn(x.t) ? ' en' : '') + (ctrl.mate[i] > i ? ' pair-a' : ctrl.mate[i] >= 0 ? ' pair-b' : '');
    const marked = ctrl.store.markSet(l.id);
    const sents = (x: SegItem) =>
      splitSentences(x.t)
        .map(([a, b], k) => {
          const raw = x.t.slice(a, b);
          const core = raw.trimEnd();
          const isMarked = marked.has(`${Math.round(x.s * 10)}|${raw.trim()}`);
          return `<span class="tscript-s${isMarked ? ' mk' : ''}" data-k="${k}">${esc(core).replace(
            /https?:\/\/[^\s<]+/g,
            (u) => `<a class="tscript-a" href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`,
          )}</span>${raw.slice(core.length)}`;
        })
        .join('');
    body =
      `<div class="tscript-list${ctrl.follow ? ' follow' : ''}${ctrl.fixMode ? ' fixing' : ''}" id="tscript-list">` +
      ctrl.segs
        .map(
          (x, i) =>
            `<button class="tscript-line${cls(x, i)}" type="button" data-action="tscript-seek" data-i="${i}" data-t="${x.s}"><span class="tscript-at">${clock(x.s)}</span><span class="tscript-t">${sents(x)}</span>${x.by ? `<span class="tscript-by">${esc(x.by)} 修订 · v${x.v}</span>` : ''}</button>`,
        )
        .join('') +
      `</div>`;
  }

  const subText =
    l.edition === '译本朗读'
      ? '原讲道的中文译本，配音为生成的语音，仅供参考，内容以原文为准'
      : l.bookCategory === '笔记'
        ? '听到编辑按原讲道整理的要点笔记，不是讲员本人的讲话，内容以原文为准'
        : '由本课录音整理，可能有个别字词出入';

  ctrl.el.innerHTML = `<div class="tscript-inner">
    <div class="player-top"><button class="icon-btn" type="button" data-action="close-transcript" aria-label="收起">${ctrl.icons.down}</button><div class="nav-title">文字版</div><span class="icon-btn"></span></div>
    <h2 class="tscript-title">${esc(fullLessonTitle(l))}</h2>
    <p class="tscript-sub">${subText}${ctrl.segs ? '；双击或长按一句可收藏并复制，再来一次取消' : ''}</p>
    ${ctrl.segs ? `<button class="line-switch" type="button" role="switch" aria-checked="${ctrl.follow}" data-action="tscript-follow">跟读（跟着播放高亮，点段落跳播）：<b>${ctrl.follow ? '开' : '关'}</b></button>` : ''}
    ${ctrl.segs ? `<button class="line-switch" type="button" role="switch" aria-checked="${ctrl.fixMode}" data-action="tscript-fixmode">报错（打开后点有问题的那一句）：<b>${ctrl.fixMode ? '开' : '关'}</b></button>` : ''}
    ${body}
    ${renderSourceNote(l)}
  </div><div class="tscript-bar" id="tscript-bar">${barHtml(ctrl)}</div>${
    ctrl.fixing >= 0 && ctrl.segs?.[ctrl.fixing] ? fixFormHtml(ctrl.segs[ctrl.fixing]) : ''
  }`;
  syncActive(ctrl);
}

export function syncActive(ctrl: TranscriptController): void {
  if (!ctrl.open || !ctrl.segs || !ctrl.player.isCurrent(ctrl.lesson)) return;
  const list = document.getElementById('tscript-list');
  if (!list) return;
  const t = ctrl.player.time;
  let lo = 0;
  let hi = ctrl.segs.length - 1;
  let i = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (ctrl.segs[m].s <= t) {
      i = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  if (i === ctrl.activeIdx) return;
  const toggleRow = (k: number, on: boolean) => {
    if (k < 0) return;
    list.children[k]?.classList.toggle('on', on);
    const mateIdx = ctrl.mate[k] ?? -1;
    if (mateIdx >= 0) list.children[mateIdx]?.classList.toggle('on', on);
  };
  toggleRow(ctrl.activeIdx, false);
  ctrl.activeIdx = i;
  const activeEl = list.children[i] as HTMLElement | undefined;
  if (!activeEl) return;
  toggleRow(i, true);
  if (ctrl.follow && !ctrl.atTop) activeEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

export function markAt(ctrl: TranscriptController, target: HTMLElement | null): void {
  if (!ctrl.open || !ctrl.segs || ctrl.fixMode || !ctrl.lesson || !target) return;
  const line = target.closest('.tscript-line') as HTMLElement | null;
  const span = line && ((target.closest('.tscript-s') || line.querySelector('.tscript-s')) as HTMLElement | null);
  const seg = line ? ctrl.segs[Number(line.dataset.i)] : null;
  if (!span || !seg) return;
  const k = Number(span.dataset.k);
  const range = splitSentences(seg.t)[k];
  const q = range ? seg.t.slice(range[0], range[1]).trim() : '';
  if (!q) return;
  const on = ctrl.store.toggleMark(ctrl.lesson.id, seg.s, k, q);
  span.classList.toggle('mk', on);
  if (!on) {
    ctrl.toast('已取消收藏这一句');
    return;
  }
  ctrl.toast('已收藏这一句');
  void copyToClipboard(q).then((ok) => {
    if (ok) ctrl.toast('已收藏这一句，也复制好了');
    else ctrl.copyLater = q;
  });
}

export function bindTranscriptLongPress(ctrl: TranscriptController): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let sx = 0;
  let sy = 0;
  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  ctrl.el.addEventListener('pointerdown', (e: PointerEvent) => {
    cancel();
    ctrl.copyLater = null;
    ctrl.pressed = false;
    const t = e.target as HTMLElement | null;
    if (e.button > 0 || !t?.closest('.tscript-line') || t.closest('a.tscript-a')) return;
    sx = e.clientX;
    sy = e.clientY;
    timer = setTimeout(() => {
      timer = null;
      ctrl.pressed = true;
      markAt(ctrl, t);
      navigator.vibrate?.(12);
    }, 450);
  });
  ctrl.el.addEventListener('pointermove', (e: PointerEvent) => {
    if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) cancel();
  });
  ctrl.el.addEventListener('pointerup', () => {
    cancel();
    const q = ctrl.copyLater;
    ctrl.copyLater = null;
    if (q) void copyToClipboard(q).then((ok) => ok && ctrl.toast('已收藏这一句，也复制好了'));
  });
  ctrl.el.addEventListener('pointercancel', cancel);
  ctrl.el.addEventListener('scroll', cancel, { passive: true });
  ctrl.el.addEventListener('dblclick', (e: MouseEvent) => {
    const t = e.target as HTMLElement | null;
    if (!t?.closest('.tscript-line')) return;
    if (ctrl.seekTimer) clearTimeout(ctrl.seekTimer);
    markAt(ctrl, t);
  });
  ctrl.el.addEventListener('contextmenu', (e: MouseEvent) => {
    const t = e.target as HTMLElement | null;
    if (t?.closest('.tscript-line') && (timer || ctrl.pressed)) e.preventDefault();
  });
}

export async function submitFix(ctrl: TranscriptController): Promise<void> {
  const seg = ctrl.segs?.[ctrl.fixing];
  const l = ctrl.lesson;
  const input = document.getElementById('tscript-fix-text') as HTMLTextAreaElement | null;
  const text = String(input?.value || '').trim();
  if (!seg || !l) return;
  if (!text || text === seg.t) {
    ctrl.toast('还没有改动');
    return;
  }
  try {
    await ctrl.sync.submitTranscriptEdit({
      lessonId: l.id,
      key: ctrl.keyFor(l) || '',
      s: seg.s,
      was: seg.t,
      body: text,
      name: String(ctrl.store.s.displayName || '').trim(),
    });
    ctrl.edits = await ctrl.sync.fetchTranscriptEdits(l.id);
    ctrl.fixing = -1;
    if (ctrl.open && ctrl.lesson?.id === l.id) renderTranscript(ctrl, ctrl.rawSegs);
    ctrl.toast('已改好，谢谢！');
  } catch (err: unknown) {
    const m = err instanceof Error ? err.message : '';
    ctrl.toast(m.includes('最多') ? m : '提交未成功，请稍后再试');
  }
}

export function reportAt(ctrl: TranscriptController, idx: number, target: HTMLElement | null): void {
  const seg = ctrl.segs?.[idx];
  const l = ctrl.lesson;
  if (!seg || !l) return;
  const span = target?.closest?.('.tscript-s') as HTMLElement | null;
  const range = splitSentences(seg.t)[span ? Number(span.dataset.k) : 0];
  const quote = (range ? seg.t.slice(range[0], range[1]) : seg.t).trim();
  ctrl.onOpenReport({ lesson: l, at: seg.s, segS: seg.s, quote, tkey: ctrl.keyFor(l), seg: idx });
}

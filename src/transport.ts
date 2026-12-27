// 全站唯一的「后退 / 播放暂停 / 前进」控件（多处共用同一个组件，JOSHUA 2026-12-05）。
// 迷你播放条、播放页、文字版底栏都调它；场景差异只靠参数。不依赖别的模块，图标由调用方传进来。

export type TransportStyle = 'mini' | 'bar' | 'full';

export interface TransportOpts {
  style: TransportStyle;
  playing: boolean;
  buffering?: boolean;
  /** 跳转键能不能点（文字版：不是当前在播的课就灰掉） */
  skipEnabled?: boolean;
  /** 播放键的 data-action：迷你条和播放页用 toggle，文字版用 tscript-toggle（没在播时先开播这一课） */
  toggleAction?: string;
  icons: Record<string, string>;
}

export function transportHtml(o: TransportOpts): string {
  const label = o.playing ? '暂停' : '播放';
  const glyph = o.buffering ? o.icons.spinner : o.playing ? o.icons.pause : o.icons.play;
  const act = o.toggleAction ?? 'toggle';
  if (o.style === 'full') {
    return (
      `<div class="transport"><button class="skip skip-pill" type="button" data-action="back15" aria-label="后退 15 秒">-15s</button>` +
      `<button class="play-big" type="button" data-action="${act}" aria-label="${label}">${glyph}</button>` +
      `<button class="skip skip-pill" type="button" data-action="fwd30" aria-label="前进 30 秒">+30s</button></div>`
    );
  }
  const off = o.skipEnabled === false ? ' disabled' : '';
  const wrap = o.style === 'mini' ? 'mini-controls' : 'tscript-ctrls';
  const playCls = o.style === 'mini' ? 'icon-btn mini-play' : 'tscript-play';
  return (
    `<div class="${wrap}">` +
    `<button class="icon-btn skip" type="button" data-action="back15" aria-label="后退 15 秒"${off}>${o.icons.back15}</button>` +
    `<button class="${playCls}" type="button" data-action="${act}" aria-label="${label}">${glyph}</button>` +
    `<button class="icon-btn skip" type="button" data-action="fwd15" aria-label="前进 15 秒"${off}>${o.icons.fwd15}</button>` +
    `</div>`
  );
}

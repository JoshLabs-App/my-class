// 分享图（二维码直指音频）——按需懒加载包，打包到 dist/app/share-card.js，不进首屏 JS 预算。
import { encodeQr } from './qr.ts';
import { AUDIO_HOST, cleanAudioUrl, shareText } from './share-text.ts';
export { cleanAudioUrl };
export { encodeQr };
import { SHARE_POSTER_PALETTE as C } from './theme-palette.ts';
import type { LessonItem } from './types.ts';

export interface ShareInput {
  lesson: LessonItem;
  shortUrl: string;
  activeUrl: string;
  bookDesc?: string;
  bookCover?: string;
  avatarUrl?: string;
  speakerFull?: string;
  speakerSlug?: string;
  coverUrl?: string;
  absMedia: (u: string) => string;
  toast: (m: string) => void;
  copy: (t: string) => Promise<boolean>;
  shareImage?: (dataUrl: string, filename: string) => boolean;
}

export interface Track { label: string; url: string; dur?: number; overseas?: boolean }

const SELF_HOST = /(^|\.)askbible\.me$/i; // 自家域名（td-audio / td / td-media），大陆微信可直达
const BAD_HOSTS = ['audio.desiringgod.org']; // 返回 binary/octet-stream，微信扫码会变成下载
const W = 1080;
const PAD = 64;
const SANS = '-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const SERIF = '"TingdaoTitle", "Songti SC", "Noto Serif CJK SC", "Noto Serif SC", serif';
const CAT_BG: Record<string, string> = { 旧约: 'old', 新约: 'new', 主日: 'sunday', 系列: 'topic', 专题: 'topic' };

const hostOf = (url: string): string => { try { return new URL(url).hostname; } catch { return ''; } };
export const isOverseas = (url: string): boolean => !SELF_HOST.test(hostOf(url));
const stripV = (u: string): string => u.replace(/\?v=[\w-]+$/, '');

/** 同课各音轨：清洗直链、去重、自家镜像优先、标签互不重复。 */
export function buildTracks(l: LessonItem): { tracks: Track[]; dropped: string[] } {
  const raw: Track[] = [{ label: l.audioLabel || l.edition || '音频', url: cleanAudioUrl(l.audioUrl), dur: l.audioDur }];
  for (const a of l.audioAlts || []) raw.push({ label: a.label, url: cleanAudioUrl(a.audioUrl), dur: a.dur });
  if (l.originalAudioUrl) raw.push({ label: '原始录音', url: cleanAudioUrl(l.originalAudioUrl) });
  const seen = new Set<string>();
  const kept: Track[] = [], dropped: string[] = [];
  for (const t of raw) {
    if (!t.url || seen.has(t.url)) continue;
    seen.add(t.url);
    if (BAD_HOSTS.includes(hostOf(t.url))) { dropped.push(t.label); continue; }
    kept.push({ ...t, overseas: isOverseas(t.url) });
  }
  const tracks = [...kept.filter((t) => !t.overseas), ...kept.filter((t) => t.overseas)];
  const used = new Set<string>();
  for (const t of tracks) {
    let lab = t.label;
    if (used.has(lab)) lab = `${t.label}（${t.overseas ? '外链' : '自家'}）`;
    for (let n = 2; used.has(lab); n++) lab = `${t.label}（${n}）`;
    used.add(lab);
    t.label = lab;
  }
  return { tracks, dropped };
}

/** 默认选中：用户正在听的非默认版本照旧；否则优先自家镜像。 */
export function defaultTrackIndex(tracks: Track[], activeUrl: string, l: LessonItem): number {
  const act = stripV(cleanAudioUrl(activeUrl));
  const idxAct = tracks.findIndex((t) => stripV(t.url) === act);
  if (idxAct >= 0 && act !== stripV(cleanAudioUrl(l.audioUrl))) return idxAct;
  const own = tracks.findIndex((t) => !t.overseas);
  return own >= 0 ? own : Math.max(0, idxAct);
}

const durText = (sec?: number): string => {
  if (!sec) return '';
  const m = Math.max(1, Math.round(sec / 60));
  const NB = '\u00a0'; // 数字与单位用不换行空格绑定
  return m >= 60 ? `${Math.floor(m / 60)}${NB}小时${m % 60 ? ` ${m % 60}${NB}分钟` : ''}` : `${m}${NB}分钟`;
};

const NO_HEAD = '，。、；：？！）」』》”’,.;:?!)]%';
const NO_TAIL = '（「『《“‘([';
function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const tokens = text.replace(/[ \t\r\n]+/g, ' ').trim().match(/[0-9]+\u00a0(?:小时|分钟)|[A-Za-z0-9][A-Za-z0-9.:'\-/%_·]*|[\s\S]/g) || [];
  const lines: string[] = [];
  let cur = '', i = 0;
  for (; i < tokens.length; i++) {
    const t = tokens[i];
    if (ctx.measureText(cur + t).width <= maxW || !cur) { cur += t; continue; }
    if (NO_HEAD.includes(t[0])) { cur += t; continue; }
    if (NO_TAIL.includes(cur[cur.length - 1]) && cur.length > 1) {
      tokens.splice(i, 0, cur[cur.length - 1]);
      lines.push(cur.slice(0, -1).trimEnd());
      cur = '';
      if (lines.length === maxLines) break;
      i--;
      continue;
    }
    lines.push(cur.trimEnd());
    cur = t === ' ' ? '' : t;
    if (lines.length === maxLines) break;
  }
  if (lines.length === maxLines) {
    let last = lines[maxLines - 1];
    if (i < tokens.length || cur) {
      while (last && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1);
      lines[maxLines - 1] = last.replace(/[，。、；：\s]+$/, '') + '…';
    }
    return lines;
  }
  if (cur.trim()) lines.push(cur.trim());
  return lines;
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 跨域图一律 fetch(cors) → Blob → ImageBitmap，不碰页面里没带 crossorigin 的 <img> 缓存，杜绝画布污染。 */
async function loadBitmap(url: string | undefined): Promise<ImageBitmap | null> {
  if (!url) return null;
  const once = async (cache: RequestCache): Promise<ImageBitmap | null> => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 3000);
    try {
      const res = await fetch(url, { mode: 'cors', credentials: 'omit', cache, signal: ctl.signal });
      if (!res.ok) return null;
      return await createImageBitmap(await res.blob());
    } catch { return null; } finally { clearTimeout(timer); }
  };
  return (await once('default')) || (await once('reload'));
}

function drawCover(ctx: CanvasRenderingContext2D, img: ImageBitmap, x: number, y: number, w: number, h: number, r: number): void {
  ctx.save();
  rr(ctx, x, y, w, h, r);
  ctx.clip();
  const k = Math.max(w / img.width, h / img.height);
  ctx.drawImage(img, x + (w - img.width * k) / 2, y + (h - img.height * k) / 2, img.width * k, img.height * k);
  ctx.restore();
}

async function withTimeout(p: Promise<unknown>, ms: number): Promise<void> {
  await Promise.race([p.catch(() => {}), new Promise((r) => setTimeout(r, ms))]);
}

async function introText(i: ShareInput): Promise<string> {
  const l = i.lesson;
  const clean = (s: string) => s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`>#]/g, '').replace(/\s+/g, ' ').trim();
  if (l.guide?.caption) return clean(l.guide.caption);
  if (l.noteMd) {
    try {
      const res = await fetch('/' + l.noteMd.replace(/^\/+/, ''));
      if (res.ok) {
        const m = /##\s*核心\s*\n+([^\n]+)/.exec(await res.text());
        if (m) return clean(m[1]);
      }
    } catch {}
  }
  if (i.bookDesc) return clean(i.bookDesc);
  const o = l.source?.orig;
  const parts = [
    o?.t ? `原讲道：${o.t}` : '',
    [o?.s || i.speakerFull || l.teacherName, l.source?.org, o?.d || l.day].filter(Boolean).join(' · '),
    l.seriesCount > 1 ? `《${l.bookName}》第 ${l.idx} / ${l.seriesCount} 讲` : `《${l.bookName}》`,
  ];
  return parts.filter(Boolean).join('　');
}

interface Rendered { canvas: HTMLCanvasElement; dataUrl: string; blob: Blob }

const GENERIC_TITLE = /^第\s*\d+\s*[课讲章]\s*$/;

/** 讲员台前封面：左侧暗区按本课内容排字（品牌 / 书卷 / 标题 / 讲员 / 机构），右侧人物不遮挡。 */
function drawSpeakerHero(ctx: CanvasRenderingContext2D, bm: ImageBitmap, i: ShareInput, track: Track | null, x: number, y: number, w: number, h: number): void {
  const l = i.lesson;
  drawCover(ctx, bm, x, y, w, h, 24);
  ctx.save();
  rr(ctx, x, y, w, h, 24);
  ctx.clip();
  const g = ctx.createLinearGradient(x, 0, x + w * 0.6, 0);
  g.addColorStop(0, C.heroShade0); g.addColorStop(0.7, C.heroShadeMid); g.addColorStop(1, C.heroShadeEnd);
  ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  const tx = x + w * 0.06, tw = w * 0.44;
  const generic = GENERIC_TITLE.test(l.title.trim());
  const title = generic ? l.bookName : l.title.replace(/\s*·\s*$/, '');
  const label = generic ? l.title.trim() : l.seriesCount > 1 ? `${l.bookName} · 第 ${l.idx} 课` : l.bookName;
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  ctx.fillStyle = C.heroBrand; ctx.font = `700 24px ${SANS}`;
  ctx.fillText(wrap(ctx, `听到 · ${track?.label || '圣经讲道'}`, tw, 1)[0] || '听到', tx, y + h * 0.1);
  ctx.fillStyle = C.heroLabel; ctx.font = `26px ${SANS}`;
  const tag = ctx.measureText(label).width > tw && l.seriesCount > 1 ? `第 ${l.idx} 课` : label;
  ctx.fillText(wrap(ctx, tag, tw, 1)[0] || '', tx, y + h * 0.1 + 44);
  let size = 46, lines: string[] = [];
  for (const sz of [46, 40, 34]) {
    size = sz; ctx.font = `700 ${sz}px ${SERIF}`;
    lines = wrap(ctx, title, tw, 3);
    if (!lines.some((t) => t.endsWith('…'))) break;
  }
  ctx.fillStyle = C.heroTitle; ctx.font = `700 ${size}px ${SERIF}`;
  const lh = Math.round(size * 1.32), top = y + h * 0.3;
  lines.forEach((t, k) => ctx.fillText(t, tx, top + size + k * lh));
  const name = i.speakerSlug === 'gaolu' ? '高路牧师' : (i.speakerFull || l.teacherName).replace(/[（(][^）)]*[）)]/g, '').trim();
  ctx.fillStyle = C.heroSpeaker; ctx.font = `28px ${SANS}`;
  ctx.fillText(wrap(ctx, name, tw, 1)[0] || '', tx, y + h - 84);
  const org = l.source?.org || '';
  if (org) { ctx.fillStyle = C.heroOrg; ctx.font = `22px ${SANS}`; ctx.fillText(wrap(ctx, org, tw, 1)[0] || '', tx, y + h - 46); }
  ctx.restore();
}

/** 讲员台前图改版时递增版本号（只给改过图的讲员加），避免 immutable 缓存返回旧图。 */
const SPEAKER_COVER_VER: Record<string, string> = { gaolu: '20261225' };
const speakerCoverUrl = (slug: string, ext: string): string => `/covers/speakers/${slug}.${ext}${SPEAKER_COVER_VER[slug] ? `?v=${SPEAKER_COVER_VER[slug]}` : ''}`;

async function render(i: ShareInput, track: Track | null, intro: string): Promise<Rendered> {
  const l = i.lesson;
  await withTimeout(Promise.all([document.fonts.load('700 40px TingdaoTitle'), document.fonts.load('700 100px TingdaoCover', l.bookInitial)]), 1200);
  const hasLessonCover = Boolean(l.cover);
  const bg = CAT_BG[l.bookCategory] || 'topic';
  const [heroBm, spBm, bookBm, avBm, catBm] = await Promise.all([
    hasLessonCover ? loadBitmap(i.absMedia(l.cover!)) : Promise.resolve(null),
    !hasLessonCover && i.speakerSlug
      ? loadBitmap(speakerCoverUrl(i.speakerSlug, 'webp')).then((bm) => bm || loadBitmap(speakerCoverUrl(i.speakerSlug, 'jpg')))
      : Promise.resolve(null),
    !hasLessonCover && i.bookCover ? loadBitmap(i.absMedia(i.bookCover)) : Promise.resolve(null),
    loadBitmap(i.avatarUrl),
    loadBitmap(`/app/cover-${bg}.jpg`),
  ]);
  const stage = hasLessonCover ? 'lesson' : spBm ? 'speaker' : 'square';
  const wide = stage !== 'square';

  const mk = (h: number) => {
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = h;
    return cv;
  };
  const probe = mk(10).getContext('2d')!;
  const inner = W - PAD * 2;
  probe.font = `700 52px ${SERIF}`;
  const titleW = wide ? inner : inner - 280;
  const title = stage === 'speaker' ? [] : wrap(probe, l.title.replace(/\s*·\s*$/, ''), titleW, wide ? 2 : 4);
  probe.font = `28px ${SANS}`;
  const introLines = wrap(probe, intro, inner - 72, 4);

  const heroH = wide ? Math.round((inner * 9) / 16) : 240;
  const titleH = title.length * 68;
  const headBlock = stage === 'speaker' ? heroH : wide ? heroH + 36 + titleH : Math.max(heroH, 40 + titleH + 40);

  // 底部：二维码 + 说明（说明文字严格收在二维码框宽度内，不越右边距）
  const qr = encodeQr(track ? track.url : i.shortUrl);
  const scale = Math.max(4, Math.floor(300 / (qr.size + 8)));
  const box = (qr.size + 8) * scale;
  const qx = W - PAD - box;
  probe.font = `700 22px ${SANS}`;
  const cap = track ? `微信扫码直听 · ${track.label}${track.dur ? ` · ${durText(track.dur)}` : ''}` : '扫码打开课程网页';
  const capLines = wrap(probe, cap, box, 3);
  const bottomH = Math.max(230, box + 34 + capLines.length * 30 + 6);

  const H = 64 + 60 + 28 + headBlock + 28 + 52 + 36 + (introLines.length * 46 + 56) + 44 + 2 + 44 + bottomH + 64;
  const cv = mk(H);
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = C.cream;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';

  let y = 64;
  ctx.fillStyle = C.ink; ctx.font = `700 34px ${SERIF}`;
  ctx.fillText('听到', PAD, y + 34);
  ctx.fillStyle = C.muted; ctx.font = `24px ${SANS}`;
  ctx.fillText('圣经讲道音频', PAD + 84, y + 33);
  ctx.textAlign = 'right';
  ctx.fillText([l.bookCategory === '笔记' ? '笔记' : '', l.bookName].filter(Boolean).join(' · ').slice(0, 18), W - PAD, y + 33);
  ctx.textAlign = 'left';
  y += 60 + 28;

  const drawTitle = (x: number, ty: number) => {
    ctx.fillStyle = C.ink; ctx.font = `700 52px ${SERIF}`;
    title.forEach((t, k) => ctx.fillText(t, x, ty + 52 + k * 68));
  };
  if (stage === 'speaker') {
    drawSpeakerHero(ctx, spBm!, i, track, PAD, y, inner, heroH);
    y += heroH;
  } else if (stage === 'lesson') {
    if (heroBm) drawCover(ctx, heroBm, PAD, y, inner, heroH, 24);
    else { ctx.fillStyle = C.soft; rr(ctx, PAD, y, inner, heroH, 24); ctx.fill(); }
    y += heroH + 36;
    drawTitle(PAD, y - 8);
    y += titleH;
  } else {
    const S = 240;
    ctx.save();
    rr(ctx, PAD, y, S, S, S * 0.21);
    ctx.clip();
    if (bookBm) drawCover(ctx, bookBm, PAD, y, S, S, 0);
    else {
      if (catBm) drawCover(ctx, catBm, PAD, y, S, S, 0); else { ctx.fillStyle = C.soft; ctx.fillRect(PAD, y, S, S); }
      ctx.fillStyle = C.stampInk; ctx.textAlign = 'center';
      ctx.font = `700 ${Math.round(S * 0.42)}px TingdaoCover, ${SERIF}`;
      ctx.fillText(l.bookInitial, PAD + S / 2, y + S * 0.52);
      ctx.fillRect(PAD + S / 2 - S * 0.08, y + S * 0.6, S * 0.16, 2);
      ctx.font = `${Math.round(S * 0.07)}px ${SANS}`;
      ctx.fillText(l.bookName.slice(0, 8), PAD + S / 2, y + S * 0.74);
      ctx.textAlign = 'left';
    }
    ctx.restore();
    ctx.strokeStyle = C.stampBorder; ctx.lineWidth = 2;
    rr(ctx, PAD, y, S, S, S * 0.21); ctx.stroke();
    drawTitle(PAD + 280, y + Math.max(0, (S - titleH) / 2) - 8);
    y += headBlock;
  }
  y += 28;

  // 讲员 · 日期 · 版本 · 时长
  let x = PAD;
  if (avBm) {
    ctx.save(); ctx.beginPath(); ctx.arc(x + 24, y + 24, 24, 0, Math.PI * 2); ctx.clip();
    drawCover(ctx, avBm, x, y, 48, 48, 0); ctx.restore();
    x += 64;
  }
  ctx.fillStyle = C.brown; ctx.font = `28px ${SANS}`;
  const meta = [i.speakerFull || l.teacherName, l.day, track ? [track.label, durText(track.dur)].filter(Boolean).join(' ') : ''].filter(Boolean).join(' · ');
  ctx.fillText(wrap(ctx, meta, W - PAD - x, 1)[0] || '', x, y + 34);
  y += 52 + 36;

  // 简介
  const boxH = introLines.length * 46 + 56;
  ctx.fillStyle = C.paper; rr(ctx, PAD, y, inner, boxH, 20); ctx.fill();
  ctx.strokeStyle = C.line; ctx.lineWidth = 2; rr(ctx, PAD, y, inner, boxH, 20); ctx.stroke();
  ctx.fillStyle = C.bar; ctx.fillRect(PAD, y + 20, 6, boxH - 40);
  ctx.fillStyle = C.brown; ctx.font = `28px ${SANS}`;
  introLines.forEach((t, k) => ctx.fillText(t, PAD + 40, y + 28 + 34 + k * 46));
  y += boxH + 44;

  ctx.fillStyle = C.line; ctx.fillRect(PAD, y, inner, 2);
  y += 2 + 44;

  // 底部：左 听到短址（纯文字，浏览器打开）；右 单个二维码直指音频
  ctx.fillStyle = C.qrPaper; rr(ctx, qx, y, box, box, 16); ctx.fill();
  ctx.strokeStyle = C.line; rr(ctx, qx, y, box, box, 16); ctx.stroke();
  ctx.fillStyle = C.ink;
  for (let r = 0; r < qr.size; r++) for (let c = 0; c < qr.size; c++) if (qr.dark(c, r)) ctx.fillRect(qx + (c + 4) * scale, y + (r + 4) * scale, scale, scale);
  ctx.textAlign = 'center'; ctx.fillStyle = C.bar; ctx.font = `700 22px ${SANS}`;
  capLines.forEach((t, k) => ctx.fillText(t, qx + box / 2, y + box + 34 + k * 30));
  ctx.textAlign = 'left';

  ctx.fillStyle = C.ink; ctx.font = `700 30px ${SERIF}`;
  ctx.fillText('听到 · TINGDAO', PAD, y + 36);
  ctx.fillStyle = C.muted; ctx.font = `24px ${SANS}`;
  ctx.fillText('全套课程与文字版（浏览器打开）：', PAD, y + 82);
  const shown = i.shortUrl.replace(/^https?:\/\//, '');
  ctx.font = `700 36px ${SANS}`;
  const sw = Math.min(ctx.measureText(shown).width + 48, qx - PAD - 24);
  ctx.fillStyle = C.soft; rr(ctx, PAD, y + 104, sw, 68, 34); ctx.fill();
  ctx.fillStyle = C.ink; ctx.fillText(shown, PAD + 24, y + 150);
  ctx.fillStyle = C.muted; ctx.font = `22px ${SANS}`;
  wrap(ctx, '信道是从听道而来（罗 10:17）', qx - PAD - 24, 1).forEach((t) => ctx.fillText(t, PAD, y + 214));

  const blob: Blob = await new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('toBlob'))), 'image/png'));
  return { canvas: cv, dataUrl: cv.toDataURL('image/png'), blob };
}

const isWeChat = (): boolean => /MicroMessenger/i.test(navigator.userAgent);
const coarse = (): boolean => matchMedia('(pointer:coarse)').matches;
const escH = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** 在分享弹层里挂载：版本提示 + 切换胶囊 + 预览图 + 保存 / 复制按钮。返回销毁函数。 */
export function mountShare(host: HTMLElement, i: ShareInput): () => void {
  const { tracks, dropped } = buildTracks(i.lesson);
  let sel = defaultTrackIndex(tracks, i.activeUrl, i.lesson);
  let tick = 0, alive = true, last: Rendered | null = null, file: File | null = null;
  const introP = introText(i);
  const name = `听到-${i.lesson.title.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)}.png`;
  const curTrack = (): Track | null => tracks[sel] || null;

  host.innerHTML =
    `<div class="share-pick"></div><div class="share-hint"></div>` +
    `<div class="share-stage"><span class="share-wait">生成中…</span></div>` +
    `<div class="share-opts"><button class="btn" type="button" data-k="save">${i.shareImage ? '分享 / 保存图片' : '保存图片'}</button>` +
    `<button class="btn ghost" type="button" data-k="img" hidden>复制图片</button>` +
    `<button class="btn ghost" type="button" data-k="text">复制分享文字</button></div>`;
  const pick = host.querySelector('.share-pick') as HTMLElement;
  const hint = host.querySelector('.share-hint') as HTMLElement;
  const stage = host.querySelector('.share-stage') as HTMLElement;
  const q = (k: string) => host.querySelector(`[data-k="${k}"]`) as HTMLButtonElement;
  q('img').hidden = !((window as unknown as { ClipboardItem?: unknown }).ClipboardItem && typeof navigator.clipboard?.write === 'function') || coarse();

  const paintPick = () => {
    const note = dropped.length ? `「${dropped.join('、')}」的外链在微信内会变成下载，已改用本课主音频。` : '';
    const t = curTrack();
    if (!tracks.length) pick.innerHTML = '';
    else if (tracks.length === 1) pick.innerHTML = `<div class="share-lead">二维码直达音频：<b>${escH(tracks[0].label)}</b></div>`;
    else pick.innerHTML = `<div class="share-lead">请选择要生成直接音频二维码的版本：</div><div class="share-chips">${tracks.map((x, k) => `<button class="chip${k === sel ? ' on' : ''}" type="button" data-t="${k}">${escH(x.label)}${x.dur ? ` · ${durText(x.dur)}` : ''}${x.overseas ? ' · 海外源' : ''}</button>`).join('')}</div>`;
    const mp4 = t && /\.mp4(\?|$)/i.test(t.url) ? '该版本是 MP4 文件，微信内会以视频方式打开播放。' : '';
    const far = t?.overseas ? `这个版本来自海外外链源，国内微信扫码可能较慢或受限${tracks.some((x) => !x.overseas) ? '，建议优先选自家版本' : ''}。` : '';
    hint.textContent = !tracks.length ? '本课暂无音频，二维码将打开课程网页。' : [note, far, mp4].filter(Boolean).join(' ');
  };

  const draw = async () => {
    const my = ++tick;
    paintPick();
    stage.innerHTML = '<span class="share-wait">生成中…</span>';
    try {
      const r = await render(i, curTrack(), await introP);
      if (!alive || my !== tick) return;
      last = r;
      file = new File([r.blob], name, { type: 'image/png' });
      stage.innerHTML = `<img class="share-img" alt="分享图" src="${r.dataUrl}" />`;
      if (isWeChat()) hint.textContent = (hint.textContent ? hint.textContent + ' ' : '') + '长按上方图片，保存到相册或发给朋友。';
    } catch {
      if (alive && my === tick) stage.innerHTML = '<span class="share-wait">分享图生成失败，请改用下方复制链接。</span>';
    }
  };

  const onClick = (e: Event) => {
    const el = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!el) return;
    if (el.dataset.t != null) { sel = Number(el.dataset.t); void draw(); return; }
    const k = el.dataset.k;
    if (k === 'text') {
      const title = i.lesson.title.startsWith('第') ? `${i.lesson.bookName} ${i.lesson.title}` : i.lesson.title;
      void i.copy(shareText(title, i.speakerFull, curTrack()?.url || '', i.shortUrl)).then((ok) => ok && i.toast('已复制，粘贴到微信发给朋友'));
    }
    else if (k === 'img' && last) {
      const CI = (window as unknown as { ClipboardItem: new (o: Record<string, Blob>) => unknown }).ClipboardItem;
      void navigator.clipboard.write([new CI({ 'image/png': last.blob }) as ClipboardItem]).then(() => i.toast('图片已复制，可直接粘贴到微信'), () => i.toast('复制图片失败，请改用保存图片'));
    } else if (k === 'save') {
      if (!last || !file) { i.toast('图片还在生成，请稍候'); return; }
      if (isWeChat()) { i.toast('请长按上方图片，保存或发给微信好友'); return; }
      if (i.shareImage?.(last.dataUrl, name)) return;
      // 同步手势栈内直接用已缓存的 File 调系统分享（iOS Safari 的「存储图像」）
      if (coarse() && navigator.canShare?.({ files: [file] })) {
        navigator.share({ files: [file], title: i.lesson.title }).catch((er: Error) => { if (er?.name !== 'AbortError') i.toast('保存失败，请长按图片'); });
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(last.blob);
      a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
  };
  host.addEventListener('click', onClick);
  void draw();
  return () => { alive = false; host.removeEventListener('click', onClick); };
}

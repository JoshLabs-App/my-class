// 分享文字（三端同一格式，iOS ShareText.swift / 安卓 ShareText.kt 照抄）：
// MP3 直链放第一行——国内微信里网站可能打不开，音频链接点开就能听；课程网址作备用。
export function shareText(title: string, speaker: string | undefined, audio: string, page: string): string {
  const head = `《${title}》${speaker ? ` — ${speaker}` : ''}`;
  return [head, audio ? `点开直接听：${audio}` : '', `完整课程（文字稿 / 笔记）：${page}`].filter(Boolean).join('\n');
}

export const AUDIO_HOST = 'https://td-audio.askbible.me/';

/** 清洗音频直链：相对路径锁官方域名，去 #片段 / &quot; 脏尾，保留已有 %2F。 */
export function cleanAudioUrl(raw: string | undefined | null): string {
  let s = String(raw || '').trim().replace(/&quot;.*$/i, '').replace(/#.*$/, '').replace(/["'\s]+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = AUDIO_HOST + s.replace(/^\/+/, '').replace(/\?v=[\w-]+$/, '');
  try {
    const u = new URL(s);
    if (/\.r2\.dev$/i.test(u.hostname)) return AUDIO_HOST + u.pathname.replace(/^\/+/, '');
    return u.href;
  } catch { return ''; }
}

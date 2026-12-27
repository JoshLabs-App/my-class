// 听到（Tingdao）边缘同步公共底座：常量、课程 ID 规范化、CORS/JSON 响应、WebCrypto 哈希与动态流追加

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_COOLDOWN_MS = 40 * 1000;
export const MAX_OTP_ATTEMPTS = 5;
export const REMINDER_HOUR = 20;
export const PUSH_TTL_SECONDS = 6 * 3600;

const OLD_LESSON_ID = /^(?:https?:\/\/|audio\/)[^?#]*?\.(?:mp3|m4a|mp4|aac|wav|ogg)(?:#TRPLINKPROCESSED)?/i;

function audioStem(u) {
  if (!u) return '';
  const p = String(u).split(/[?#]/)[0];
  const file = p.slice(p.lastIndexOf('/') + 1);
  let name = file;
  try {
    name = decodeURIComponent(file);
  } catch {}
  return name.replace(/\.(mp3|m4a|aac|wav|ogg)$/i, '');
}

export function canonLessonId(id) {
  const s = String(id || '').trim();
  const m = OLD_LESSON_ID.exec(s);
  return m ? audioStem(m[0]) + s.slice(m[0].length) : s;
}

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export function json(data, status = 200, extraHeaders = null) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
      ...(extraHeaders || {}),
    },
  });
}

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomHex(byteLength = 32) {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateOtpCode() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(buf[0] % 1000000).padStart(6, '0');
}

export function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function b64urlEncode(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function appendActivity(
  env,
  { kind, lessonId = null, atSec = null, quote = null, actorNick = null, createdAt = Date.now() },
) {
  try {
    await env.DB.prepare(
      'INSERT INTO activity_events (kind, lesson_id, at_sec, quote, actor_nick, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
      .bind(kind, lessonId, atSec, quote ? String(quote).slice(0, 200) : null, actorNick || null, createdAt)
      .run();
    // 顺手裁剪超过 500 条的历史动态，保持表极小极快
    await env.DB.prepare(
      'DELETE FROM activity_events WHERE id <= (SELECT id FROM activity_events ORDER BY id DESC LIMIT 1 OFFSET 500)',
    ).run();
  } catch (err) {
    console.error('[activity] 写入失败', err?.message || err);
  }
}

export function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

/** 管理员名单：ADMIN_EMAIL 可写多个，用英文逗号隔开，大小写不敏感（D-364）。 */
export function isAdminEmail(env, email) {
  const me = normalizeEmail(email);
  if (!me) return false;
  return String(env?.ADMIN_EMAIL || 'hello@askbible.me')
    .split(',')
    .map((x) => normalizeEmail(x))
    .filter(Boolean)
    .includes(me);
}

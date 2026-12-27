// 听到 · 邮件「确认登录」+ 确认页三选一配对数字（JoshLabs 标准，Cabinet-X D-266 样板移植，2026-12-01）
// send-code 照旧发 6 位码兜底，同时建等待记录：原窗口拿 pendingId + 两位数 pick；
// 邮件按钮 → /api/auth/confirm#t=<linkToken>；确认页点对 → approved；原窗口拿 pendingId 轮询 verify-code 换会话（只一次）。
// 库里只存两个码的 SHA-256；10 分钟有效；点错整条作废；同邮箱重发旧记录作废。

const TTL_MS = 10 * 60_000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const TABLE = `CREATE TABLE IF NOT EXISTS email_link_logins (
  pending_hash TEXT PRIMARY KEY, link_hash TEXT NOT NULL UNIQUE, email TEXT NOT NULL,
  pick INTEGER NOT NULL, choices TEXT NOT NULL, device TEXT, status TEXT NOT NULL DEFAULT 'pending',
  expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`;

const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const randomToken = () => b64(crypto.getRandomValues(new Uint8Array(32)));
const digest = async (v) => b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))));
const randomInt = (max) => crypto.getRandomValues(new Uint32Array(1))[0] % max;

/** 三个不同的两位数（10–99），其中一个是要点的 */
export function pickNumbers() {
  const set = new Set();
  while (set.size < 3) set.add(10 + randomInt(90));
  const choices = [...set];
  return { pick: choices[randomInt(3)], choices };
}

/** 发起登录那台设备：系统 · 浏览器/App · 城市 */
export function describeDevice(req, platform) {
  const ua = req.headers.get('user-agent') ?? '';
  const os = /iPhone|iPad/.test(ua) || platform === 'ios' ? 'iOS' : /Android/.test(ua) || platform === 'android' ? 'Android'
    : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = platform === 'ios' || platform === 'android' ? '听到 App' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome'
    : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  const city = req.cf?.city ?? '';
  return [os, browser, city].filter(Boolean).join(' · ').slice(0, 80);
}

export async function createEmailLink(db, email, device, now = Date.now()) {
  const pendingId = randomToken();
  const linkToken = randomToken();
  const { pick, choices } = pickNumbers();
  await db.prepare(TABLE).run();
  await db.batch([
    db.prepare('DELETE FROM email_link_logins WHERE expires_at < ?').bind(now - TTL_MS),
    db.prepare("UPDATE email_link_logins SET status = 'void' WHERE email = ? AND status = 'pending'").bind(email),
    db.prepare(`INSERT INTO email_link_logins (pending_hash, link_hash, email, pick, choices, device, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(await digest(pendingId), await digest(linkToken), email, pick, JSON.stringify(choices), device, now + TTL_MS, now),
  ]);
  return { pendingId, linkToken, pick };
}

async function rowByLink(db, token) {
  if (!TOKEN.test(String(token || ''))) return null;
  const hash = await digest(token);
  const row = await db.prepare('SELECT email, pick, choices, device, status, expires_at, created_at FROM email_link_logins WHERE link_hash = ?')
    .bind(hash).first().catch(() => null);
  return row ? { ...row, link_hash: hash } : null;
}

/** 确认页数据：不给 pick */
export async function linkInfo(db, token, now = Date.now()) {
  const row = await rowByLink(db, token);
  if (!row || row.status !== 'pending' || Number(row.expires_at) < now) return { state: row?.status === 'approved' || row?.status === 'used' ? 'done' : 'expired' };
  const email = String(row.email).replace(/^(.).*?(@.*)$/, '$1***$2');
  return { state: 'pending', choices: JSON.parse(row.choices), device: row.device ?? '', createdAt: Number(row.created_at), email };
}

export async function confirmLink(db, token, pick, now = Date.now()) {
  const row = await rowByLink(db, token);
  if (!row || row.status !== 'pending' || Number(row.expires_at) < now) return 'expired';
  const right = Number(pick) === Number(row.pick);
  const res = await db.prepare("UPDATE email_link_logins SET status = ? WHERE link_hash = ? AND status = 'pending'")
    .bind(right ? 'approved' : 'void', row.link_hash).run();
  if ((res.meta?.changes ?? 0) !== 1) return 'expired';
  return right ? 'ok' : 'wrong';
}

/** 原窗口轮询：确认了返回 {email} 并标 used（只发一次会话） */
export async function pollLink(db, pendingId, now = Date.now()) {
  if (!TOKEN.test(String(pendingId || ''))) return 'expired';
  const hash = await digest(pendingId);
  const row = await db.prepare('SELECT email, status, expires_at FROM email_link_logins WHERE pending_hash = ?')
    .bind(hash).first().catch(() => null);
  if (!row || Number(row.expires_at) < now) return 'expired';
  if (row.status === 'pending') return 'pending';
  if (row.status !== 'approved') return 'expired';
  const res = await db.prepare("UPDATE email_link_logins SET status = 'used' WHERE pending_hash = ? AND status = 'approved'").bind(hash).run();
  return (res.meta?.changes ?? 0) === 1 ? { email: row.email } : 'expired';
}

/** 6 位码兜底登录成功后，同邮箱的等待记录作废 */
export async function voidPendingLinks(db, email) {
  await db.prepare("UPDATE email_link_logins SET status = 'void' WHERE email = ? AND status IN ('pending','approved')").bind(email).run().catch(() => {});
}

/** 删账号时清掉该邮箱的登录确认记录（表可能还没建，忽略） */
export async function deleteEmailLinks(db, email) {
  await db.prepare('DELETE FROM email_link_logins WHERE email = ?').bind(email).run().catch(() => {});
}

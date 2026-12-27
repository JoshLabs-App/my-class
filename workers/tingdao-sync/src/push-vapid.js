// 听到（Tingdao）Web Push 每日提醒订阅与 WebCrypto VAPID 每小时定时推送模块

import { PUSH_TTL_SECONDS, REMINDER_HOUR, b64urlEncode, json } from './shared.js';

export async function handlePushSubscribe(request, env) {
  const body = await request.json();
  const endpoint = String(body.endpoint || '').trim();
  const p256dh = String(body.p256dh || '').trim();
  const auth = String(body.auth || '').trim();
  if (!endpoint || !p256dh || !auth) return json({ error: '缺少推送订阅参数' }, 400);
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO push_subs (endpoint, p256dh, auth, tz_offset, fail_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       tz_offset = excluded.tz_offset,
       fail_count = 0,
       updated_at = excluded.updated_at`,
  )
    .bind(endpoint, p256dh, auth, Number(body.tzOffset) || 0, now, now)
    .run();
  return json({ ok: true });
}

export async function handlePushUnsubscribe(request, env) {
  const body = await request.json();
  const endpoint = String(body.endpoint || '').trim();
  if (endpoint) {
    await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(endpoint).run();
  }
  return json({ ok: true });
}

export async function importVapidKey(jwkString) {
  const jwk = JSON.parse(jwkString);
  return crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
}

export async function signVapidHeader(endpoint, privateKey, publicKey, subject) {
  const audience = new URL(endpoint).origin;
  const enc = (obj) => b64urlEncode(new TextEncoder().encode(JSON.stringify(obj)));
  const signingInput = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: subject,
  })}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(signingInput));
  return `vapid t=${signingInput}.${b64urlEncode(sig)}, k=${publicKey}`;
}

export async function dispatchHourlyPush(env, targetLocalHour = REMINDER_HOUR) {
  if (!env.VAPID_PRIVATE_JWK || !env.VAPID_PUBLIC_KEY) return { skipped: 'missing_vapid' };
  const allSubs = await env.DB.prepare('SELECT endpoint, tz_offset, last_sent_day, fail_count FROM push_subs LIMIT 500').all();
  const nowMs = Date.now();
  const due = (allSubs.results || []).filter((sub) => {
    // tz_offset = -getTimezoneOffset()（例如北京 UTC+8 为 +480，美东 UTC-5 为 -300）
    const localMs = nowMs + Number(sub.tz_offset || 0) * 60_000;
    const localDate = new Date(localMs);
    const localDay = localDate.toISOString().slice(0, 10);
    return localDate.getUTCHours() === targetLocalHour && sub.last_sent_day !== localDay;
  });
  if (!due.length) return { due: 0, sent: 0 };

  const privateKey = await importVapidKey(env.VAPID_PRIVATE_JWK);
  let sent = 0;
  for (const sub of due) {
    const localDay = new Date(nowMs + Number(sub.tz_offset || 0) * 60_000).toISOString().slice(0, 10);
    let status = 0;
    try {
      const auth = await signVapidHeader(
        sub.endpoint,
        privateKey,
        env.VAPID_PUBLIC_KEY,
        env.VAPID_SUBJECT || 'mailto:hello@askbible.me',
      );
      const res = await fetch(sub.endpoint, {
        method: 'POST',
        headers: { Authorization: auth, TTL: String(PUSH_TTL_SECONDS), 'Content-Length': '0', Urgency: 'normal' },
      });
      status = res.status;
    } catch {}

    if (status >= 200 && status < 300) {
      sent++;
      await env.DB.prepare('UPDATE push_subs SET last_sent_day = ?, fail_count = 0 WHERE endpoint = ?')
        .bind(localDay, sub.endpoint)
        .run();
    } else if (status === 404 || status === 410 || Number(sub.fail_count) >= 5) {
      await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(sub.endpoint).run();
    } else {
      await env.DB.prepare('UPDATE push_subs SET fail_count = fail_count + 1 WHERE endpoint = ?').bind(sub.endpoint).run();
    }
  }
  return { due: due.length, sent };
}

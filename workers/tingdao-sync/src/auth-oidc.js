// 听到（Tingdao）边缘认证：只留邮箱登录（2026-12-01 去掉 Google / Apple），邮箱验证码 + 确认链接会话与听友昵称模块

import { confirmLink, createEmailLink, deleteEmailLinks, describeDevice, linkInfo, pollLink, voidPendingLinks } from './email-link-login.js';
import {
  MAX_OTP_ATTEMPTS,
  OTP_COOLDOWN_MS,
  OTP_TTL_MS,
  appendActivity,
  generateOtpCode,
  isValidEmail,
  json,
  normalizeEmail,
  randomHex,
  sha256Hex,
} from './shared.js';

export async function sendOtpEmail(env, email, code, confirmUrl = '') {
  if (!env.RESEND_API_KEY) {
    if (env.DEV_MODE === '1') return { sent: true, dev: true, devCode: code };
    throw new Error('邮件服务尚未配置密钥');
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.FROM_EMAIL || '听到 <hello@cabinetx.app>',
      to: [email],
      subject: confirmUrl || !code ? '登录听到：点「确认登录」' : `听到登录验证码：${code}`,
      html: `
        <div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;max-width:440px;margin:24px auto;padding:24px;border:1px solid #eadcc5;border-radius:14px;background:#fef8e9;color:#2c1d0e;">
          <h2 style="margin:0 0 12px;font-size:18px;">听到 · 账号登录验证</h2>
          ${confirmUrl ? `<p style="margin:0 0 16px;color:#6b4f35;font-size:14px;">点下面的按钮，再点和你登录屏幕上一样的数字，原来的窗口会自动登进（10 分钟内有效）。</p>
          <p style="margin:0 0 20px;text-align:center;"><a href="${confirmUrl}" style="display:inline-block;padding:14px 32px;background:#532d18;color:#fffaf0;border-radius:10px;font-size:17px;font-weight:700;text-decoration:none;">确认登录</a></p>
          ${code ? `<p style="margin:0 0 8px;color:#8c7158;font-size:13px;">或者输入验证码：</p>` : ''}` : `<p style="margin:0 0 16px;color:#6b4f35;font-size:14px;">请在听到 App 或网页中输入以下 6 位数字验证码完成同步登录（10 分钟内有效）：</p>`}
          ${code ? `<div style="font-size:32px;font-weight:700;letter-spacing:6px;padding:14px 18px;background:#fffaf0;border-radius:10px;text-align:center;color:#532d18;border:1px solid #e5d2b5;">${code}</div>` : ''}
          <p style="margin:16px 0 0;color:#8c7158;font-size:12px;">信道是从听道而来，听道是从神的话语而来。（罗 10:17）</p>
        </div>
      `,
    }),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 180);
    throw new Error(`验证码发送失败 (${res.status}): ${detail}`);
  }
  return { sent: true };
}

const PASSPORT_ORIGIN = 'https://sync.askbible.me';

async function callPassport(env, path, init = {}) {
  // 返回 null 只表示「没接通行证」（本机开发）；接了却连不上会抛错，由调用方决定
  if (env.DEV_MODE === '1' && !env.ASKBIBLE_SYNC) return null;
  const req = new Request(`${PASSPORT_ORIGIN}${path}`, init);
  if (env.ASKBIBLE_SYNC && typeof env.ASKBIBLE_SYNC.fetch === 'function') {
    return env.ASKBIBLE_SYNC.fetch(req);
  }
  return fetch(req);
}

async function bindPassportTokenToLocalUser(env, ctx, { email, rawToken, deviceId, platform }) {
  const now = Date.now();
  const cleanEmail = normalizeEmail(email);
  let user = await env.DB.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').bind(cleanEmail).first();
  let isNewUser = false;
  if (!user) {
    isNewUser = true;
    const uid = crypto.randomUUID();
    await env.DB.prepare(
      'INSERT INTO users (id, email, apple_sub, nick, created_at, last_seen_at) VALUES (?, ?, NULL, NULL, ?, ?)',
    )
      .bind(uid, cleanEmail, now, now)
      .run();
    user = { id: uid, email: cleanEmail, nick: null, created_at: now };
    ctx?.waitUntil?.(appendActivity(env, { kind: 'join', createdAt: now }));
  } else {
    await env.DB.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').bind(now, user.id).run();
  }
  const tokenHash = await sha256Hex(rawToken);
  await env.DB.prepare(
    'INSERT OR REPLACE INTO sessions (token_hash, user_id, device_id, platform, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(tokenHash, user.id, String(deviceId || 'passport').slice(0, 64), String(platform || 'web').slice(0, 16), now, now)
    .run();
  return {
    token: rawToken,
    tokenHash,
    isNewUser,
    user: {
      id: user.id,
      email: user.email || cleanEmail,
      nick: user.nick || null,
      createdAt: Number(user.created_at || now),
    },
  };
}

export async function authenticate(request, env) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const rawToken = auth.slice(7).trim();
  if (rawToken.length < 32) return null;
  const tokenHash = await sha256Hex(rawToken);

  // 个人 MCP PAT（td_mcp_ 前缀）：支持只读/提案权限隔离与独立吊销
  if (rawToken.startsWith('td_mcp_')) {
    const pat = await env.DB.prepare(
      `SELECT t.id, t.user_id, t.scope, t.last_used_at, u.email, u.nick, u.created_at
       FROM mcp_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ? AND t.revoked_at IS NULL`,
    )
      .bind(tokenHash)
      .first();
    if (!pat) return null;
    const now = Date.now();
    if (now - Number(pat.last_used_at || 0) > 300_000) {
      await env.DB.prepare('UPDATE mcp_tokens SET last_used_at = ? WHERE id = ?').bind(now, pat.id).run();
    }
    return {
      tokenHash,
      tokenId: pat.id,
      userId: pat.user_id,
      email: pat.email || null,
      nick: pat.nick || null,
      deviceId: 'mcp-pat',
      platform: 'mcp',
      authKind: 'mcp_token',
      scope: pat.scope === 'read' ? 'read' : 'propose',
      createdAt: Number(pat.created_at || 0),
    };
  }

  const row = await env.DB.prepare(
    `SELECT s.token_hash, s.user_id, s.device_id, s.platform, s.last_seen_at, u.email, u.nick, u.created_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
  )
    .bind(tokenHash)
    .first();
  if (!row) {
    // 统一通行证回源核验：AskBible / 看到 / 查到 / 诗歌签发的会话首次访问听到时自动绑定本地账号
    try {
      const pRes = await callPassport(env, '/v1/auth/session', {
        method: 'GET',
        headers: { Authorization: `Bearer ${rawToken}`, Accept: 'application/json' },
      });
      if (pRes && pRes.ok) {
        const pData = await pRes.json().catch(() => null);
        if (pData?.ok && pData.user?.email) {
          const bound = await bindPassportTokenToLocalUser(env, null, {
            email: pData.user.email,
            rawToken,
            deviceId: 'passport-sso',
            platform: 'sso',
          });
          return {
            tokenHash: bound.tokenHash,
            userId: bound.user.id,
            email: bound.user.email,
            nick: bound.user.nick,
            deviceId: 'passport-sso',
            platform: 'sso',
            authKind: 'session',
            scope: 'full',
            createdAt: bound.user.createdAt,
          };
        }
      }
    } catch {
      // ignore passport lookup errors
    }
    return null;
  }
  const now = Date.now();
  if (now - Number(row.last_seen_at || 0) > 300_000) {
    await env.DB.batch([
      env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').bind(now, tokenHash),
      env.DB.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').bind(now, row.user_id),
    ]);
  }
  return {
    tokenHash,
    userId: row.user_id,
    email: row.email || null,
    nick: row.nick || null,
    deviceId: row.device_id || '',
    platform: row.platform || 'web',
    authKind: 'session',
    scope: 'full',
    createdAt: Number(row.created_at || 0),
  };
}

export async function issueSessionForUser(env, ctx, { email, appleSub, deviceId, platform }) {
  const now = Date.now();
  let user = null;
  if (appleSub) {
    user = await env.DB.prepare('SELECT * FROM users WHERE apple_sub = ?').bind(appleSub).first();
  }
  if (!user && email) {
    user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  }

  let isNewUser = false;
  if (!user) {
    isNewUser = true;
    const uid = crypto.randomUUID();
    await env.DB.prepare(
      'INSERT INTO users (id, email, apple_sub, nick, created_at, last_seen_at) VALUES (?, ?, ?, NULL, ?, ?)',
    )
      .bind(uid, email || null, appleSub || null, now, now)
      .run();
    user = { id: uid, email: email || null, nick: null, created_at: now };
    ctx?.waitUntil?.(appendActivity(env, { kind: 'join', createdAt: now }));
  } else {
    await env.DB.prepare(
      'UPDATE users SET last_seen_at = ?, email = COALESCE(email, ?), apple_sub = COALESCE(apple_sub, ?) WHERE id = ?',
    )
      .bind(now, email || null, appleSub || null, user.id)
      .run();
  }

  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  await env.DB.prepare(
    'INSERT INTO sessions (token_hash, user_id, device_id, platform, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(tokenHash, user.id, String(deviceId || '').slice(0, 64), String(platform || 'web').slice(0, 16), now, now)
    .run();

  return {
    token: rawToken,
    isNewUser,
    user: {
      id: user.id,
      email: user.email || null,
      nick: user.nick || null,
      createdAt: Number(user.created_at || now),
    },
  };
}

export async function handleAuthSendCode(request, env) {
  const body = await request.json();
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) return json({ error: '请输入有效的邮箱地址' }, 400);

  // 生产环境统一委托给 askbible-sync（邮件点确认即种下 .askbible.me 根域 SSO Cookie）
  const pRes = await callPassport(env, '/v1/auth/otp/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': request.headers.get('User-Agent') || '',
    },
    body: JSON.stringify({
      email,
      app: 'tingdao',
      link: body.link === true,
      back: body.back === true,
      locale: 'zh-CN',
    }),
  }).catch(() => new Response(null, { status: 503 }));
  if (pRes) {
    const pData = await pRes.json().catch(() => ({}));
    if (!pRes.ok || !pData.ok) {
      return json({ error: pData.error || '发送失败，请稍候再试' }, pRes.status || 400);
    }
    return json({
      ok: true,
      expiresInSec: pData.expiresInSec || OTP_TTL_MS / 1000,
      pendingId: pData.pendingId,
      pick: pData.pick,
    });
  }

  const now = Date.now();
  const existing = await env.DB.prepare('SELECT created_at FROM otp_codes WHERE email = ?').bind(email).first();
  if (existing && now - Number(existing.created_at) < OTP_COOLDOWN_MS) {
    return json({ error: '发送太频繁，请稍候再试' }, 429);
  }

  // 新客户端带 link:true → 邮件里不放验证码（JOSHUA 2026-12-02，同 AskBible D-295）；库里存猜不中的非数字串占冷却位，旧版 App 照旧发码
  const linkOnly = body.link === true;
  const code = linkOnly ? `x-${crypto.randomUUID()}` : generateOtpCode();
  const codeHash = await sha256Hex(`${email}:${code}`);
  await env.DB.prepare(
    'INSERT OR REPLACE INTO otp_codes (email, code_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, 0, ?)',
  )
    .bind(email, codeHash, now + OTP_TTL_MS, now)
    .run();

  const link = await createEmailLink(env.DB, email, describeDevice(request, body.platform), now);
  const confirmUrl = `${new URL(request.url).origin}/api/auth/confirm#t=${link.linkToken}`;
  const res = await sendOtpEmail(env, email, linkOnly ? null : code, confirmUrl);
  return json({
    ok: true,
    expiresInSec: OTP_TTL_MS / 1000,
    pendingId: link.pendingId,
    pick: link.pick,
    ...(res.dev ? { ...(res.devCode ? { devCode: res.devCode } : {}), devLinkToken: link.linkToken } : {}),
  });
}

export async function handleAuthVerifyCode(request, env, ctx) {
  const body = await request.json();
  // 优先向 askbible-sync 通行证核验邮件确认或验证码
  const pRes = await callPassport(env, '/v1/auth/otp/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(body.pendingId ? { pendingId: String(body.pendingId) } : {}),
      ...(body.email ? { email: normalizeEmail(body.email) } : {}),
      ...(body.code ? { code: String(body.code).replace(/\s+/g, '') } : {}),
      deviceId: body.deviceId,
      platform: body.platform || 'web',
    }),
  }).catch(() => new Response(null, { status: 503 }));

  if (pRes) {
    if (body.pendingId && !body.code) {
      if (pRes.status === 409) return json({ error: 'link_pending' }, 409);
      // 通行证一时出错不等于链接失效，让客户端接着问
      if (pRes.status >= 500 || pRes.status === 429) return json({ error: 'passport_unavailable' }, 503);
      if (!pRes.ok) return json({ error: 'link_login_expired' }, 401);
      const pData = await pRes.json().catch(() => null);
      if (pData?.ok && pData.sessionToken && pData.user?.email) {
        const bound = await bindPassportTokenToLocalUser(env, ctx, {
          email: pData.user.email,
          rawToken: pData.sessionToken,
          deviceId: body.deviceId,
          platform: body.platform,
        });
        return json({ ok: true, email: bound.user.email, token: bound.token, isNewUser: bound.isNewUser, user: bound.user });
      }
      return json({ error: 'link_login_expired' }, 401);
    }
    if (pRes.ok) {
      const pData = await pRes.json().catch(() => null);
      if (pData?.ok && pData.sessionToken && pData.user?.email) {
        const bound = await bindPassportTokenToLocalUser(env, ctx, {
          email: pData.user.email,
          rawToken: pData.sessionToken,
          deviceId: body.deviceId,
          platform: body.platform,
        });
        return json({ ok: true, token: bound.token, isNewUser: bound.isNewUser, user: bound.user });
      }
    }
    // 若生产验证码在通行证侧未命中，继续回落检查本库切换瞬态遗留的 otp_codes
  }

  if (body.pendingId && !body.code) {
    const r = await pollLink(env.DB, String(body.pendingId));
    if (r === 'pending') return json({ error: 'link_pending' }, 409);
    if (r === 'expired') return json({ error: 'link_login_expired' }, 401);
    await env.DB.prepare('DELETE FROM otp_codes WHERE email = ?').bind(r.email).run();
    const issued = await issueSessionForUser(env, ctx, { email: r.email, deviceId: body.deviceId, platform: body.platform });
    return json({ ok: true, email: r.email, ...issued });
  }
  const email = normalizeEmail(body.email);
  const code = String(body.code || '').replace(/\s+/g, '');
  if (!isValidEmail(email) || !/^\d{6}$/.test(code)) {
    return json({ error: '请输入 6 位数字验证码' }, 400);
  }

  const row = await env.DB.prepare('SELECT * FROM otp_codes WHERE email = ?').bind(email).first();
  const now = Date.now();
  if (!row || Number(row.expires_at) < now) {
    return json({ error: '验证码已过期，请重新获取' }, 400);
  }
  if (Number(row.attempts) >= MAX_OTP_ATTEMPTS) {
    return json({ error: '尝试次数过多，请重新获取验证码' }, 429);
  }

  const expectedHash = await sha256Hex(`${email}:${code}`);
  if (expectedHash !== row.code_hash) {
    await env.DB.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE email = ?').bind(email).run();
    return json({ error: '验证码不正确' }, 400);
  }

  await env.DB.prepare('DELETE FROM otp_codes WHERE email = ?').bind(email).run();
  await voidPendingLinks(env.DB, email);
  const issued = await issueSessionForUser(env, ctx, {
    email,
    deviceId: body.deviceId,
    platform: body.platform,
  });
  return json({ ok: true, ...issued });
}

export async function handleAuthLogout(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const me = await authenticate(request, env);
  if (me) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(me.tokenHash).run();
  }
  if (auth.startsWith('Bearer ')) {
    await callPassport(env, '/v1/auth/logout', {
      method: 'POST',
      headers: { Authorization: auth },
    }).catch(() => {});
  }
  return json({ ok: true });
}

export async function handleDeleteAccount(request, env) {
  const me = await authenticate(request, env);
  if (!me) return json({ error: '未登录' }, 401);
  if (me.tokenId) return json({ error: 'AI 密钥不能删除账号，请在 App 内操作' }, 403);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM lesson_progress WHERE user_id = ?').bind(me.userId),
    env.DB.prepare('DELETE FROM favorites WHERE user_id = ?').bind(me.userId),
    env.DB.prepare('DELETE FROM sentence_marks WHERE user_id = ?').bind(me.userId),
    env.DB.prepare('DELETE FROM notes WHERE user_id = ?').bind(me.userId),
    env.DB.prepare('DELETE FROM theology_items WHERE user_id = ?').bind(me.userId),
    env.DB.prepare('DELETE FROM likes WHERE user_id = ?').bind(me.userId),
    env.DB.prepare('DELETE FROM mcp_proposals WHERE user_id = ?').bind(me.userId),
    env.DB.prepare('DELETE FROM mcp_tokens WHERE user_id = ?').bind(me.userId),
    env.DB.prepare('DELETE FROM spot_feedback WHERE user_id = ?').bind(me.userId),
    // 文字稿修订和听友动态是公开内容：留内容、去掉是谁（隐私政策第 4 节）
    env.DB.prepare("UPDATE transcript_edits SET user_id = NULL, editor_name = '听友' WHERE user_id = ?").bind(me.userId),
    env.DB.prepare('UPDATE activity_events SET actor_nick = NULL WHERE actor_nick = ?').bind(me.nick || ''),
    env.DB.prepare('DELETE FROM otp_codes WHERE email = ?').bind(normalizeEmail(me.email)),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(me.userId),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(me.userId),
  ]);
  await deleteEmailLinks(env.DB, normalizeEmail(me.email));
  return json({ ok: true });
}

export async function handleNickCheck(request, env) {
  const body = await request.json();
  const names = Array.isArray(body.names)
    ? body.names.map((n) => String(n || '').trim().toLowerCase()).filter(Boolean).slice(0, 30)
    : [];
  if (!names.length) return json({ taken: [] });
  const placeholders = names.map(() => '?').join(',');
  const res = await env.DB.prepare(`SELECT nick FROM users WHERE lower(nick) IN (${placeholders})`)
    .bind(...names)
    .all();
  return json({ taken: (res.results || []).map((r) => r.nick) });
}

export async function handleNickUpdate(request, env) {
  const me = await authenticate(request, env);
  if (!me) return json({ error: '未登录' }, 401);
  const body = await request.json();
  const nick = String(body.nick || '').trim().slice(0, 16);
  if (!nick) return json({ error: '名字不能为空' }, 400);
  const clash = await env.DB.prepare('SELECT id FROM users WHERE lower(nick) = lower(?) AND id <> ?')
    .bind(nick, me.userId)
    .first();
  if (clash) return json({ error: '这个名字已被其他听友使用，换一个吧' }, 409);
  await env.DB.prepare('UPDATE users SET nick = ? WHERE id = ?').bind(nick, me.userId).run();
  // 动态里的旧昵称跟着改，删账号时才能按当前昵称全部去掉
  if (me.nick && me.nick !== nick) {
    await env.DB.prepare('UPDATE activity_events SET actor_nick = ? WHERE actor_nick = ?').bind(nick, me.nick).run();
  }
  return json({ ok: true, nick });
}

export async function handleAuthLinkInfo(request, env) {
  const body = await request.json().catch(() => ({}));
  return json(await linkInfo(env.DB, String(body.token || '')));
}

export async function handleAuthLinkConfirm(request, env) {
  const body = await request.json().catch(() => ({}));
  return json({ result: await confirmLink(env.DB, String(body.token || ''), Number(body.pick)) });
}

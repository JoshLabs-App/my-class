// 听到 MCP 端内管理接口：提案收件箱查询/审批、个人 PAT 列表/创建/吊销（从 mcp-core.js 原样搬出）。

import { authenticate } from './auth-oidc.js';
import { json, randomHex, sha256Hex } from './shared.js';

// ── 端内提案收件箱（查询 & 1秒审批）─────────────────────────────────────────────
export async function handleMcpProposalsList(request, env) {
  const user = await authenticate(request, env);
  if (!user) return json({ error: 'Unauthorized' }, 401);
  const rows = await env.DB.prepare(
    `SELECT id, tool_name, lesson_id, payload_json, summary, status, created_at, decided_at
     FROM mcp_proposals WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 30`,
  )
    .bind(user.userId)
    .all();
  return json({
    proposals: (rows.results || []).map((r) => ({
      id: r.id,
      toolName: r.tool_name,
      lessonId: r.lesson_id,
      payload: JSON.parse(r.payload_json || '{}'),
      summary: r.summary,
      status: r.status,
      createdAt: Number(r.created_at),
    })),
  });
}

export async function handleMcpProposalDecide(request, env) {
  const user = await authenticate(request, env);
  if (!user) return json({ error: 'Unauthorized' }, 401);
  const body = await request.json().catch(() => ({}));
  const proposalId = String(body.id || '').trim();
  const action = body.action === 'approve' ? 'approve' : body.action === 'reject' ? 'reject' : '';
  if (!proposalId || !action) return json({ error: 'Missing id or valid action (approve|reject)' }, 400);

  const row = await env.DB.prepare('SELECT * FROM mcp_proposals WHERE id = ? AND user_id = ? AND status = ?')
    .bind(proposalId, user.userId, 'pending')
    .first();
  if (!row) return json({ error: 'Proposal not found or already decided' }, 404);

  const now = Date.now();
  if (action === 'reject') {
    await env.DB.prepare('UPDATE mcp_proposals SET status = ?, decided_at = ? WHERE id = ?')
      .bind('rejected', now, proposalId)
      .run();
    return json({ ok: true, id: proposalId, status: 'rejected' });
  }

  const payload = JSON.parse(row.payload_json || '{}');
  if (row.tool_name === 'propose_note') {
    const noteId = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO notes (id, user_id, lesson_id, time_sec, text_body, created_at, deleted_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
      ).bind(noteId, user.userId, row.lesson_id, Number(payload.timeSec) || 0, String(payload.text || ''), now, now),
      env.DB.prepare('UPDATE mcp_proposals SET status = ?, decided_at = ? WHERE id = ?').bind('approved', now, proposalId),
    ]);
    return json({ ok: true, id: proposalId, status: 'approved', noteId });
  }

  if (row.tool_name === 'propose_bookmark') {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO favorites (user_id, lesson_id, t_sec, removed, updated_at)
         VALUES (?, ?, ?, 0, ?)
         ON CONFLICT(user_id, lesson_id) DO UPDATE SET t_sec = excluded.t_sec, removed = 0, updated_at = excluded.updated_at`,
      ).bind(user.userId, row.lesson_id, Number(payload.timeSec) || 0, now),
      env.DB.prepare('UPDATE mcp_proposals SET status = ?, decided_at = ? WHERE id = ?').bind('approved', now, proposalId),
    ]);
    return json({ ok: true, id: proposalId, status: 'approved' });
  }

  if (row.tool_name === 'propose_playlist') {
    const lessons = Array.isArray(payload.lessons) ? payload.lessons : [];
    const stmts = lessons.slice(0, 15).map((l) =>
      env.DB.prepare(
        `INSERT INTO favorites (user_id, lesson_id, t_sec, removed, updated_at)
         VALUES (?, ?, 0, 0, ?)
         ON CONFLICT(user_id, lesson_id) DO UPDATE SET removed = 0, updated_at = excluded.updated_at`,
      ).bind(user.userId, String(l.id || l.key || ''), now),
    );
    stmts.push(env.DB.prepare('UPDATE mcp_proposals SET status = ?, decided_at = ? WHERE id = ?').bind('approved', now, proposalId));
    await env.DB.batch(stmts);
    return json({ ok: true, id: proposalId, status: 'approved', queueUrl: payload.queueUrl || null });
  }

  if (row.tool_name === 'propose_transcript_edit') {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO transcript_edits (lesson_id, tkey, s_sec, was_text, body_text, version, user_id, editor_name, platform, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, 'mcp', ?)`,
      ).bind(
        row.lesson_id,
        row.lesson_id,
        Number(payload.sSec) || 0,
        String(payload.wasText || ''),
        String(payload.bodyText || ''),
        user.userId,
        user.nick || '听友',
        now,
      ),
      env.DB.prepare('UPDATE mcp_proposals SET status = ?, decided_at = ? WHERE id = ?').bind('approved', now, proposalId),
    ]);
    return json({ ok: true, id: proposalId, status: 'approved' });
  }

  return json({ error: 'Unsupported proposal tool' }, 400);
}

// ── 个人可吊销 MCP PAT 密钥管理（仅限主登录 Session 操作，防 PAT 自我提权）────────
export async function handleMcpTokensList(request, env) {
  const user = await authenticate(request, env);
  if (!user || user.authKind === 'mcp_token') return json({ error: 'Unauthorized' }, 401);
  const rows = await env.DB.prepare(
    `SELECT id, token_prefix, label, scope, created_at, last_used_at
     FROM mcp_tokens WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 20`,
  )
    .bind(user.userId)
    .all();
  return json({
    tokens: (rows.results || []).map((r) => ({
      id: r.id,
      prefix: r.token_prefix,
      label: r.label,
      scope: r.scope,
      createdAt: Number(r.created_at),
      lastUsedAt: r.last_used_at ? Number(r.last_used_at) : null,
    })),
  });
}

export async function handleMcpTokenCreate(request, env) {
  const user = await authenticate(request, env);
  if (!user || user.authKind === 'mcp_token') return json({ error: 'Unauthorized' }, 401);
  const body = await request.json().catch(() => ({}));
  const label = String(body.label || '我的 AI 助手').trim().slice(0, 40) || '我的 AI 助手';
  const scope = body.scope === 'read' ? 'read' : 'propose';

  const id = crypto.randomUUID();
  const rawToken = `td_mcp_${randomHex(24)}`;
  const tokenHash = await sha256Hex(rawToken);
  const prefix = `${rawToken.slice(0, 14)}…`;
  const now = Date.now();

  await env.DB.prepare(
    `INSERT INTO mcp_tokens (id, user_id, token_hash, token_prefix, label, scope, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, user.userId, tokenHash, prefix, label, scope, now)
    .run();

  return json({ ok: true, id, token: rawToken, prefix, label, scope, createdAt: now });
}

export async function handleMcpTokenRevoke(request, env) {
  const user = await authenticate(request, env);
  if (!user || user.authKind === 'mcp_token') return json({ error: 'Unauthorized' }, 401);
  const body = await request.json().catch(() => ({}));
  const tokenId = String(body.id || '').trim();
  if (!tokenId) return json({ error: 'Missing token id' }, 400);
  const now = Date.now();
  await env.DB.prepare('UPDATE mcp_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL')
    .bind(now, tokenId, user.userId)
    .run();
  return json({ ok: true, id: tokenId, revokedAt: now });
}

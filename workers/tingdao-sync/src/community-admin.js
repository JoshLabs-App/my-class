// 听到（Tingdao）文字版众包修订、定位报错与管理员后台统计/回撤模块

import { authenticate } from './auth-oidc.js';
import { appendActivity, canonLessonId, isAdminEmail, json, todayStr } from './shared.js';

export async function handleGetTranscriptEdits(url, env) {
  const lid = canonLessonId(url.searchParams.get('lessonId') || '');
  if (!lid) return json({ edits: [] });
  const res = await env.DB.prepare(
    `SELECT id, s_sec AS s, body_text AS body, version, editor_name
     FROM transcript_edits
     WHERE lesson_id = ? AND reverted_at IS NULL
     ORDER BY version ASC`,
  )
    .bind(lid)
    .all();
  return json({ edits: res.results || [] });
}

export async function handlePostTranscriptEdits(request, env, ctx) {
  const me = await authenticate(request, env);
  if (!me) return json({ error: '请先登录后修订文字' }, 401);
  const body = await request.json();
  const lid = canonLessonId(body.lessonId);
  const tkey = String(body.tkey || body.key || '').trim();
  const sSec = Math.round((Number(body.s) || 0) * 10) / 10;
  const wasText = String(body.was || '').slice(0, 2000);
  const bodyText = String(body.body || '').trim().slice(0, 2000);
  if (!lid || !tkey || !bodyText) return json({ error: '参数不完整' }, 400);

  const now = Date.now();
  const dayUsed = await env.DB.prepare(
    'SELECT COUNT(*) AS c FROM transcript_edits WHERE user_id = ? AND lesson_id = ? AND created_at > ?',
  )
    .bind(me.userId, lid, now - 86_400_000)
    .first();
  if (Number(dayUsed?.c || 0) >= 10) {
    return json({ error: '同一课每天最多提交 10 条修订' }, 429);
  }

  const maxVer = await env.DB.prepare(
    'SELECT COALESCE(MAX(version), 0) AS v FROM transcript_edits WHERE lesson_id = ? AND s_sec = ?',
  )
    .bind(lid, sSec)
    .first();
  const nextVer = Number(maxVer?.v || 0) + 1;
  const editorName = me.nick || String(body.name || '').trim().slice(0, 16) || '听友';

  await env.DB.prepare(
    `INSERT INTO transcript_edits (lesson_id, tkey, s_sec, was_text, body_text, version, user_id, editor_name, platform, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(lid, tkey, sSec, wasText, bodyText, nextVer, me.userId, editorName, String(body.platform || 'web'), now)
    .run();

  ctx?.waitUntil?.(
    appendActivity(env, {
      kind: 'edit',
      lessonId: lid,
      atSec: sSec,
      quote: bodyText.slice(0, 120),
      actorNick: editorName,
      createdAt: now,
    }),
  );
  return json({ ok: true, version: nextVer, editorName });
}

export async function handlePostFeedback(request, env) {
  const me = await authenticate(request, env);
  const body = await request.json();
  const lid = canonLessonId(body.lessonId);
  const kind = String(body.kind || 'other').slice(0, 24);
  if (!lid) return json({ error: '缺少课程 ID' }, 400);
  await env.DB.prepare(
    `INSERT INTO spot_feedback (user_id, email, lesson_id, kind, body_text, at_sec, tkey, seg_s, quote, platform, app_version, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)`,
  )
    .bind(
      me?.userId || null,
      me?.email || null,
      lid,
      kind,
      String(body.note || '').trim().slice(0, 500),
      Math.round((Number(body.at) || 0) * 10) / 10,
      body.tkey ? String(body.tkey) : null,
      body.segS != null ? Math.round(Number(body.segS) * 10) / 10 : null,
      body.quote ? String(body.quote).slice(0, 2000) : null,
      String(body.platform || 'web').slice(0, 16),
      body.version ? String(body.version).slice(0, 32) : null,
      Date.now(),
    )
    .run();
  return json({ ok: true });
}

export async function handleGetFeedback(request, url, env) {
  const me = await authenticate(request, env);
  if (!me) return json({ rows: [] });
  const lid = canonLessonId(url.searchParams.get('lessonId') || '');
  if (!lid) return json({ rows: [] });
  const isAdm = isAdminEmail(env, me.email) && url.searchParams.get('all') === '1';
  const res = isAdm
    ? await env.DB.prepare(
        `SELECT id, lesson_id, kind, status, platform AS app, email, body_text AS body, created_at
         FROM spot_feedback WHERE lesson_id = ? ORDER BY created_at DESC LIMIT 200`,
      )
        .bind(lid)
        .all()
    : await env.DB.prepare(
        `SELECT id, lesson_id, kind, status, platform AS app, email, body_text AS body, created_at
         FROM spot_feedback WHERE lesson_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 50`,
      )
        .bind(lid, me.userId)
        .all();
  return json({ rows: res.results || [] });
}

export async function handleAdminFeedbackSummary(request, url, env) {
  const me = await authenticate(request, env);
  if (!me || !isAdminEmail(env, me.email)) return json({ rows: [] });
  const onlyOpen = url.searchParams.get('onlyOpen') !== '0';
  const res = await env.DB.prepare(
    `SELECT lesson_id,
            COUNT(*) AS total,
            SUM(CASE WHEN status IN ('new', 'doing') THEN 1 ELSE 0 END) AS open_count,
            MAX(created_at) AS latest
     FROM spot_feedback
     GROUP BY lesson_id
     ${onlyOpen ? 'HAVING open_count > 0' : ''}
     ORDER BY latest DESC
     LIMIT 200`,
  ).all();
  return json({ rows: res.results || [] });
}

export async function handleAdminFeedbackStatus(request, env) {
  const me = await authenticate(request, env);
  if (!me || !isAdminEmail(env, me.email)) return json({ error: '无管理员权限' }, 403);
  const body = await request.json();
  const fid = Number(body.id) || 0;
  const status = ['new', 'doing', 'done', 'wontfix'].includes(body.status) ? body.status : 'done';
  const resolvedAt = status === 'new' || status === 'doing' ? null : Date.now();
  await env.DB.prepare('UPDATE spot_feedback SET status = ?, resolved_at = ? WHERE id = ?')
    .bind(status, resolvedAt, fid)
    .run();
  return json({ ok: true });
}

export async function handleAdminTranscriptEdits(request, env) {
  const me = await authenticate(request, env);
  if (!me || !isAdminEmail(env, me.email)) return json({ edits: [] });
  const res = await env.DB.prepare(
    `SELECT e.id, e.lesson_id, e.s_sec AS s, e.was_text AS was, e.body_text AS body,
            e.version, e.editor_name, e.platform AS app, e.created_at, e.reverted_at, u.email
     FROM transcript_edits e
     LEFT JOIN users u ON u.id = e.user_id
     ORDER BY e.created_at DESC
     LIMIT 200`,
  ).all();
  return json({ edits: res.results || [] });
}

export async function handleAdminTranscriptRevert(request, env) {
  const me = await authenticate(request, env);
  if (!me || !isAdminEmail(env, me.email)) return json({ error: '无管理员权限' }, 403);
  const body = await request.json();
  const eid = Number(body.id) || 0;
  await env.DB.prepare('UPDATE transcript_edits SET reverted_at = ? WHERE id = ?').bind(Date.now(), eid).run();
  return json({ ok: true });
}

export async function handleAdminStats(request, env) {
  const me = await authenticate(request, env);
  if (!me || !isAdminEmail(env, me.email)) {
    return json({ stats: null });
  }
  const today = todayStr();
  const day7 = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const ms7 = Date.now() - 7 * 86_400_000;
  const [vToday, v7d, pToday, p7d, pTotal, uTotal, uNew, uAct, rOpen, e7d] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS c FROM daily_visits WHERE day = ?').bind(today),
    env.DB.prepare('SELECT COUNT(DISTINCT device_id) AS c FROM daily_visits WHERE day > ?').bind(day7),
    env.DB.prepare('SELECT COALESCE(SUM(plays), 0) AS c FROM daily_plays WHERE day = ?').bind(today),
    env.DB.prepare('SELECT COALESCE(SUM(plays), 0) AS c FROM daily_plays WHERE day > ?').bind(day7),
    env.DB.prepare('SELECT COALESCE(SUM(plays), 0) AS c FROM daily_plays'),
    env.DB.prepare('SELECT COUNT(*) AS c FROM users'),
    env.DB.prepare('SELECT COUNT(*) AS c FROM users WHERE created_at > ?').bind(ms7),
    env.DB.prepare('SELECT COUNT(*) AS c FROM users WHERE last_seen_at > ?').bind(ms7),
    env.DB.prepare("SELECT COUNT(*) AS c FROM spot_feedback WHERE status IN ('new', 'doing')"),
    env.DB.prepare('SELECT COUNT(*) AS c FROM transcript_edits WHERE created_at > ? AND reverted_at IS NULL').bind(ms7),
  ]);
  const val = (r) => Number(r.results?.[0]?.c || 0);
  return json({
    stats: {
      visitors_today: val(vToday),
      visitors_7d: val(v7d),
      plays_today: val(pToday),
      plays_7d: val(p7d),
      plays_total: val(pTotal),
      users_total: val(uTotal),
      users_new_7d: val(uNew),
      users_active_7d: val(uAct),
      reports_open: val(rOpen),
      edits_7d: val(e7d),
    },
  });
}

// 听到（Tingdao）行级 LWW 增量同步、听友动态流、点赞热度与主题统计模块

import { authenticate } from './auth-oidc.js';
import { appendActivity, canonLessonId, json, todayStr } from './shared.js';

export async function handleSync(request, env, ctx) {
  const me = await authenticate(request, env);
  if (!me) return json({ error: '未登录' }, 401);
  const body = await request.json();
  const since = Math.max(0, Number(body.since) || 0);
  const now = Date.now();
  const stmts = [];
  const newActivities = [];

  // (a) 播放进度：单课级比较 updated_at，completed 取 MAX 永不回退
  for (const p of Array.isArray(body.progress) ? body.progress.slice(0, 2000) : []) {
    const lid = canonLessonId(p.lessonId);
    if (!lid) continue;
    const pos = Math.max(0, Number(p.position) || 0);
    const dur = Math.max(0, Number(p.duration) || 0);
    const fin = p.finished ? 1 : 0;
    const upAt = Math.min(now + 60_000, Math.max(1, Number(p.lastPlayed || p.updatedAt) || now));
    stmts.push(
      env.DB.prepare(
        `INSERT INTO lesson_progress (user_id, lesson_id, pos_sec, duration_sec, completed, completed_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, lesson_id) DO UPDATE SET
           pos_sec = CASE WHEN excluded.updated_at >= lesson_progress.updated_at THEN excluded.pos_sec ELSE lesson_progress.pos_sec END,
           duration_sec = MAX(lesson_progress.duration_sec, excluded.duration_sec),
           completed = MAX(lesson_progress.completed, excluded.completed),
           completed_at = COALESCE(lesson_progress.completed_at, excluded.completed_at),
           updated_at = MAX(lesson_progress.updated_at, excluded.updated_at)`,
      ).bind(me.userId, lid, pos, dur, fin, fin ? upAt : null, upAt),
    );
  }

  // (b) 课程收藏
  for (const f of Array.isArray(body.favorites) ? body.favorites.slice(0, 1000) : []) {
    const lid = canonLessonId(f.lessonId);
    if (!lid) continue;
    const rem = f.removed ? 1 : 0;
    const upAt = Math.min(now + 60_000, Math.max(1, Number(f.at) || now));
    const tSec = f.t != null ? Number(f.t) : null;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO favorites (user_id, lesson_id, t_sec, removed, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, lesson_id) DO UPDATE SET
           t_sec = CASE WHEN excluded.updated_at >= favorites.updated_at THEN excluded.t_sec ELSE favorites.t_sec END,
           removed = CASE WHEN excluded.updated_at >= favorites.updated_at THEN excluded.removed ELSE favorites.removed END,
           updated_at = MAX(favorites.updated_at, excluded.updated_at)`,
      ).bind(me.userId, lid, tSec, rem, upAt),
    );
    if (!rem && now - upAt < 120_000) {
      newActivities.push({ kind: 'fav', lessonId: lid, actorNick: me.nick, createdAt: upAt });
    }
  }

  // (c) 按句金句收藏
  for (const m of Array.isArray(body.marks) ? body.marks.slice(0, 1500) : []) {
    const lid = canonLessonId(m.lessonId);
    const mk = String(m.key || `${Math.round((Number(m.s) || 0) * 10)}:${Number(m.i) || 0}`);
    if (!lid || !mk) continue;
    const rem = m.removed ? 1 : 0;
    const upAt = Math.min(now + 60_000, Math.max(1, Number(m.at) || now));
    const quote = String(m.q || '').slice(0, 500);
    stmts.push(
      env.DB.prepare(
        `INSERT INTO sentence_marks (user_id, lesson_id, mark_key, s_sec, sent_idx, quote, removed, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, lesson_id, mark_key) DO UPDATE SET
           quote = CASE WHEN excluded.updated_at >= sentence_marks.updated_at AND excluded.removed = 0 THEN excluded.quote ELSE sentence_marks.quote END,
           removed = CASE WHEN excluded.updated_at >= sentence_marks.updated_at THEN excluded.removed ELSE sentence_marks.removed END,
           updated_at = MAX(sentence_marks.updated_at, excluded.updated_at)`,
      ).bind(me.userId, lid, mk, Number(m.s) || 0, Number(m.i) || 0, quote, rem, upAt),
    );
    if (!rem && quote && now - upAt < 120_000) {
      newActivities.push({ kind: 'mark', lessonId: lid, atSec: Number(m.s) || 0, quote, actorNick: me.nick, createdAt: upAt });
    }
  }

  // (d) 带时间点笔记
  for (const n of Array.isArray(body.notes) ? body.notes.slice(0, 1000) : []) {
    const nid = String(n.id || '').toLowerCase();
    if (!nid) continue;
    const lid = canonLessonId(n.lessonId || '');
    const delAt = n.deleted != null ? Number(n.deleted) || now : null;
    const crAt = Number(n.created) || now;
    const upAt = Math.max(crAt, delAt || 0);
    stmts.push(
      env.DB.prepare(
        `INSERT INTO notes (id, user_id, lesson_id, time_sec, text_body, created_at, deleted_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           deleted_at = COALESCE(notes.deleted_at, excluded.deleted_at),
           text_body = CASE WHEN excluded.deleted_at IS NULL AND notes.deleted_at IS NULL THEN excluded.text_body ELSE notes.text_body END,
           updated_at = MAX(notes.updated_at, excluded.updated_at)
         WHERE notes.user_id = excluded.user_id`,
      ).bind(nid, me.userId, lid, Number(n.time) || 0, String(n.text || '').slice(0, 4000), crAt, delAt, upAt),
    );
  }

  // (e) 神学页学习进度（D-316）：键值行，按 updated_at 后写胜出
  for (const t of Array.isArray(body.theology) ? body.theology.slice(0, 3000) : []) {
    const k = String(t?.k || '').slice(0, 80);
    if (!/^(done:|quiz:|last$)/.test(k)) continue;
    const upAt = Math.min(now + 60_000, Math.max(1, Number(t.at) || now));
    stmts.push(
      env.DB.prepare(
        `INSERT INTO theology_items (user_id, k, v, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, k) DO UPDATE SET
           v = CASE WHEN excluded.updated_at >= theology_items.updated_at THEN excluded.v ELSE theology_items.v END,
           updated_at = MAX(theology_items.updated_at, excluded.updated_at)`,
      ).bind(me.userId, k, String(t.v ?? '').slice(0, 600), upAt),
    );
  }

  // 分批执行 D1 batch（每批上限 80 条语句，稳妥高速）
  for (let i = 0; i < stmts.length; i += 80) {
    await env.DB.batch(stmts.slice(i, i + 80));
  }

  if (newActivities.length) {
    ctx?.waitUntil?.(
      Promise.all(newActivities.slice(0, 3).map((ev) => appendActivity(env, ev))),
    );
  }

  const [progRes, favRes, markRes, noteRes, likeRes, userRow, theoRes] = await env.DB.batch([
    env.DB.prepare(
      'SELECT lesson_id, pos_sec, duration_sec, completed, updated_at FROM lesson_progress WHERE user_id = ? AND updated_at >= ?',
    ).bind(me.userId, since),
    env.DB.prepare(
      'SELECT lesson_id, t_sec, removed, updated_at FROM favorites WHERE user_id = ? AND updated_at >= ?',
    ).bind(me.userId, since),
    env.DB.prepare(
      'SELECT lesson_id, mark_key, s_sec, sent_idx, quote, removed, updated_at FROM sentence_marks WHERE user_id = ? AND updated_at >= ?',
    ).bind(me.userId, since),
    env.DB.prepare(
      'SELECT id, lesson_id, time_sec, text_body, created_at, deleted_at, updated_at FROM notes WHERE user_id = ? AND updated_at >= ?',
    ).bind(me.userId, since),
    env.DB.prepare('SELECT lesson_id FROM likes WHERE user_id = ?').bind(me.userId),
    env.DB.prepare('SELECT nick FROM users WHERE id = ?').bind(me.userId),
    env.DB.prepare('SELECT k, v, updated_at FROM theology_items WHERE user_id = ? AND updated_at >= ?').bind(me.userId, since),
  ]);

  return json({
    ok: true,
    serverTime: now,
    nick: userRow.results?.[0]?.nick || null,
    likes: (likeRes.results || []).map((r) => r.lesson_id),
    progress: (progRes.results || []).map((r) => ({
      lessonId: r.lesson_id,
      position: r.pos_sec,
      duration: r.duration_sec,
      finished: Boolean(r.completed),
      lastPlayed: r.updated_at,
    })),
    favorites: (favRes.results || []).map((r) => ({
      lessonId: r.lesson_id,
      t: r.t_sec,
      removed: Boolean(r.removed),
      at: r.updated_at,
    })),
    marks: (markRes.results || []).map((r) => ({
      lessonId: r.lesson_id,
      key: r.mark_key,
      s: r.s_sec,
      i: r.sent_idx,
      q: r.quote,
      removed: Boolean(r.removed),
      at: r.updated_at,
    })),
    theology: (theoRes?.results || []).map((r) => ({ k: r.k, v: r.v, at: r.updated_at })),
    notes: (noteRes.results || []).map((r) => ({
      id: r.id,
      lessonId: r.lesson_id,
      time: r.time_sec,
      text: r.text_body,
      created: r.created_at,
      deleted: r.deleted_at,
    })),
  });
}

export async function handleGetActivity(url, env) {
  const limit = Math.min(80, Math.max(5, Number(url.searchParams.get('limit')) || 40));
  const cutoff = Date.now() - 30 * 86_400_000;
  const rows = await env.DB.prepare(
    `SELECT kind, lesson_id, at_sec AS s, quote AS q, actor_nick AS who, created_at AS at
     FROM activity_events
     WHERE created_at > ?
     ORDER BY created_at DESC
     LIMIT ?`,
  )
    .bind(cutoff, limit)
    .all();
  return json(
    { events: rows.results || [] },
    200,
    { 'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=300' },
  );
}

export async function handlePlay(request, env, ctx) {
  const body = await request.json();
  const lid = canonLessonId(body.lessonId);
  if (!lid) return json({ error: '缺少课程 ID' }, 400);
  const now = Date.now();
  const day = todayStr();
  await env.DB.prepare(
    `INSERT INTO daily_plays (lesson_id, day, plays, last_at) VALUES (?, ?, 1, ?)
     ON CONFLICT(lesson_id, day) DO UPDATE SET plays = daily_plays.plays + 1, last_at = excluded.last_at`,
  )
    .bind(lid, day, now)
    .run();
  ctx?.waitUntil?.(appendActivity(env, { kind: 'play', lessonId: lid, createdAt: now }));
  return json({ ok: true });
}

export async function handleVisit(request, env) {
  const body = await request.json();
  const device = String(body.device || '').trim();
  const platform = ['ios', 'android', 'web'].includes(body.platform) ? body.platform : 'web';
  if (device.length >= 8 && device.length <= 64) {
    await env.DB.prepare('INSERT OR IGNORE INTO daily_visits (day, device_id, platform) VALUES (?, ?, ?)')
      .bind(todayStr(), device, platform)
      .run();
  }
  return json({ ok: true });
}

export async function handleLike(request, env, ctx) {
  const me = await authenticate(request, env);
  if (!me) return json({ error: '请先登录' }, 401);
  const body = await request.json();
  const lid = canonLessonId(body.lessonId);
  if (!lid) return json({ error: '缺少课程 ID' }, 400);
  const now = Date.now();
  if (body.on) {
    await env.DB.prepare('INSERT OR IGNORE INTO likes (user_id, lesson_id, created_at) VALUES (?, ?, ?)')
      .bind(me.userId, lid, now)
      .run();
    ctx?.waitUntil?.(appendActivity(env, { kind: 'like', lessonId: lid, actorNick: me.nick, createdAt: now }));
  } else {
    await env.DB.prepare('DELETE FROM likes WHERE user_id = ? AND lesson_id = ?').bind(me.userId, lid).run();
  }
  const cnt = await env.DB.prepare('SELECT COUNT(*) AS c FROM likes WHERE lesson_id = ?').bind(lid).first();
  return json({ ok: true, likes: Number(cnt?.c || 0) });
}

export async function handleStatsHot(url, env) {
  const days = Math.min(90, Math.max(1, Number(url.searchParams.get('days')) || 30));
  const minDay = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const [playsRes, likesRes, favsRes] = await env.DB.batch([
    env.DB.prepare('SELECT lesson_id, SUM(plays) AS plays FROM daily_plays WHERE day >= ? GROUP BY lesson_id').bind(minDay),
    env.DB.prepare('SELECT lesson_id, COUNT(*) AS likes FROM likes GROUP BY lesson_id'),
    env.DB.prepare('SELECT lesson_id, COUNT(*) AS favs FROM favorites WHERE removed = 0 GROUP BY lesson_id'),
  ]);
  const merged = new Map();
  const ensure = (id) => {
    if (!merged.has(id)) merged.set(id, { lesson_id: id, plays: 0, likes: 0, favs: 0 });
    return merged.get(id);
  };
  for (const r of playsRes.results || []) ensure(r.lesson_id).plays = Number(r.plays || 0);
  for (const r of likesRes.results || []) ensure(r.lesson_id).likes = Number(r.likes || 0);
  for (const r of favsRes.results || []) ensure(r.lesson_id).favs = Number(r.favs || 0);
  return json(
    { rows: [...merged.values()] },
    200,
    { 'Cache-Control': 'public, max-age=120, s-maxage=300, stale-while-revalidate=900' },
  );
}

export async function handleHomeFeed(url, env) {
  const days = Math.min(90, Math.max(1, Number(url.searchParams.get('days')) || 30));
  const hotLimit = Math.min(160, Math.max(20, Number(url.searchParams.get('hotLimit')) || 120));
  const now = Date.now();
  const actCutoff = now - 30 * 86_400_000;
  const topCutoff = now - 7 * 86_400_000;
  const minDay = new Date(now - days * 86_400_000).toISOString().slice(0, 10);
  const [actRes, topRes, playsRes, likesRes, favsRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT kind, lesson_id, at_sec AS s, quote AS q, actor_nick AS who, created_at AS at
       FROM activity_events
       WHERE created_at > ?
       ORDER BY created_at DESC
       LIMIT 25`,
    ).bind(actCutoff),
    env.DB.prepare(
      'SELECT lesson_id, COUNT(*) AS likes FROM likes WHERE created_at > ? GROUP BY lesson_id ORDER BY likes DESC LIMIT 10',
    ).bind(topCutoff),
    env.DB.prepare('SELECT lesson_id, SUM(plays) AS plays FROM daily_plays WHERE day >= ? GROUP BY lesson_id').bind(minDay),
    env.DB.prepare('SELECT lesson_id, COUNT(*) AS likes FROM likes GROUP BY lesson_id'),
    env.DB.prepare('SELECT lesson_id, COUNT(*) AS favs FROM favorites WHERE removed = 0 GROUP BY lesson_id'),
  ]);
  const merged = new Map();
  const ensure = (id) => {
    if (!merged.has(id)) merged.set(id, { lesson_id: id, plays: 0, liked: 0 });
    return merged.get(id);
  };
  for (const r of playsRes.results || []) ensure(r.lesson_id).plays = Number(r.plays || 0);
  for (const r of likesRes.results || []) ensure(r.lesson_id).liked += Number(r.likes || 0);
  for (const r of favsRes.results || []) ensure(r.lesson_id).liked += Number(r.favs || 0);
  const hot = [...merged.values()]
    .sort((a, b) => b.plays + 3 * b.liked - (a.plays + 3 * a.liked))
    .slice(0, hotLimit);
  return json(
    {
      events: actRes.results || [],
      topLikes: topRes.results || [],
      hot,
    },
    200,
    { 'Cache-Control': 'public, max-age=60, s-maxage=120, stale-while-revalidate=600' },
  );
}

export async function handleStatsTopLikes(url, env) {
  const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 10));
  const days = Number(url.searchParams.get('days')) || 0;
  const res =
    days > 0
      ? await env.DB.prepare(
          'SELECT lesson_id, COUNT(*) AS likes FROM likes WHERE created_at > ? GROUP BY lesson_id ORDER BY likes DESC LIMIT ?',
        )
          .bind(Date.now() - days * 86_400_000, limit)
          .all()
      : await env.DB.prepare(
          'SELECT lesson_id, COUNT(*) AS likes FROM likes GROUP BY lesson_id ORDER BY likes DESC LIMIT ?',
        )
          .bind(limit)
          .all();
  return json(
    { rows: res.results || [] },
    200,
    { 'Cache-Control': 'public, max-age=120, s-maxage=300, stale-while-revalidate=900' },
  );
}

export async function handleStatsLessons(request, env) {
  const body = await request.json();
  const ids = Array.isArray(body.ids) ? body.ids.map(canonLessonId).filter(Boolean).slice(0, 100) : [];
  if (!ids.length) return json({ rows: [] });
  const ph = ids.map(() => '?').join(',');
  const [lRes, fRes] = await env.DB.batch([
    env.DB.prepare(`SELECT lesson_id, COUNT(*) AS likes FROM likes WHERE lesson_id IN (${ph}) GROUP BY lesson_id`).bind(...ids),
    env.DB.prepare(`SELECT lesson_id, COUNT(*) AS favs FROM favorites WHERE removed = 0 AND lesson_id IN (${ph}) GROUP BY lesson_id`).bind(...ids),
  ]);
  const map = new Map(ids.map((id) => [id, { lesson_id: id, likes: 0, favs: 0 }]));
  for (const r of lRes.results || []) if (map.has(r.lesson_id)) map.get(r.lesson_id).likes = Number(r.likes || 0);
  for (const r of fRes.results || []) if (map.has(r.lesson_id)) map.get(r.lesson_id).favs = Number(r.favs || 0);
  return json({ rows: [...map.values()] });
}

export async function handleGetTopics(env) {
  const res = await env.DB.prepare('SELECT word, clicks FROM topic_clicks ORDER BY clicks DESC').all();
  return json(
    { rows: res.results || [] },
    200,
    { 'Cache-Control': 'public, max-age=120, s-maxage=300, stale-while-revalidate=900' },
  );
}

export async function handleTopicClick(request, env) {
  const body = await request.json();
  const word = String(body.word || '').trim().slice(0, 16);
  if (word) {
    await env.DB.prepare(
      `INSERT INTO topic_clicks (word, clicks, updated_at) VALUES (?, 1, ?)
       ON CONFLICT(word) DO UPDATE SET clicks = topic_clicks.clicks + 1, updated_at = excluded.updated_at`,
    )
      .bind(word, Date.now())
      .run();
  }
  return json({ ok: true });
}

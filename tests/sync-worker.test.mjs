import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { handleApiRequest } from '../workers/tingdao-sync/src/core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL = fs.readFileSync(path.resolve(__dirname, '../workers/tingdao-sync/schema.sql'), 'utf8');

function createMockD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA_SQL);

  const makeStmt = (sql, bound = []) => ({
    bind(...args) {
      return makeStmt(sql, args);
    },
    async first() {
      const st = sqlite.prepare(sql);
      return st.get(...bound) ?? null;
    },
    async all() {
      const st = sqlite.prepare(sql);
      return { results: st.all(...bound) };
    },
    async run() {
      const st = sqlite.prepare(sql);
      const info = st.run(...bound);
      return { success: true, meta: { changes: info.changes } };
    },
  });

  return {
    prepare: (sql) => makeStmt(sql),
    async batch(stmts) {
      const out = [];
      for (const s of stmts) {
        if (sqlStartsSelect(s)) out.push(await s.all());
        else out.push(await s.run());
      }
      return out;
    },
    _sqlite: sqlite,
  };
}

function sqlStartsSelect(stmtObj) {
  return true;
}

function createHarness() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA_SQL);
  const pending = [];

  const makeStmt = (sql, bound = []) => ({
    _sql: sql,
    bind(...args) {
      return makeStmt(sql, args);
    },
    async first() {
      return sqlite.prepare(sql).get(...bound) ?? null;
    },
    async all() {
      return { results: sqlite.prepare(sql).all(...bound) };
    },
    async run() {
      const info = sqlite.prepare(sql).run(...bound);
      return { success: true, meta: { changes: info.changes } };
    },
  });

  const env = {
    DEV_MODE: '1',
    ADMIN_EMAIL: 'hello@askbible.me',
    DB: {
      prepare: (sql) => makeStmt(sql),
      async batch(stmts) {
        const out = [];
        for (const s of stmts) {
          if (/^\s*SELECT\b/i.test(s._sql)) out.push(await s.all());
          else out.push(await s.run());
        }
        return out;
      },
    },
  };

  const ctx = {
    waitUntil(p) {
      pending.push(p);
    },
  };

  async function call(method, route, body = null, token = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await handleApiRequest(
      new Request(`https://td.askbible.me${route}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
      ctx,
    );
    await Promise.all(pending.splice(0));
    return { status: res.status, data: await res.json() };
  }

  return { call, sqlite };
}

test('6位邮箱验证码登录、昵称唯一性、多设备并发 LWW 增量同步不丢进度与听友动态流全链路', async () => {
  const { call, sqlite } = createHarness();

  // 1. 发送与校验 6 位验证码（含大小写归一化）
  const rSend = await call('POST', '/api/auth/send-code', { email: 'Hello@AskBible.me' });
  assert.equal(rSend.status, 200);
  assert.match(rSend.data.devCode, /^\d{6}$/);

  const rVer = await call('POST', '/api/auth/verify-code', {
    email: 'hello@askbible.me',
    code: rSend.data.devCode,
    deviceId: 'iphone-15',
    platform: 'ios',
  });
  assert.equal(rVer.status, 200);
  const tokenA = rVer.data.token;
  assert.ok(tokenA.length >= 64);

  // 2. 设置公开听友昵称
  const rNick = await call('POST', '/api/nick', { nick: '清晨的麦穗' }, tokenA);
  assert.equal(rNick.status, 200);
  assert.equal(rNick.data.nick, '清晨的麦穗');

  // 3. 手机端 A 推送两堂课进度 + 金句收藏
  const now = Date.now();
  const s1 = await call(
    'POST',
    '/api/sync',
    {
      since: 0,
      progress: [
        { lessonId: 'https://old.example/audio/john-01.m4a第1课2026-01-01高路', position: 1800, duration: 1800, finished: true, lastPlayed: now - 2000 },
        { lessonId: 'romans-02', position: 950, duration: 2400, finished: false, lastPlayed: now - 500 },
      ],
      marks: [{ lessonId: 'romans-02', s: 120.4, i: 0, q: '信道是从听道而来', at: now - 300 }],
    },
    tokenA,
  );
  assert.equal(s1.status, 200);
  // 旧网址前缀自动规范化为 john-01...
  assert.ok(s1.data.progress.some((p) => p.lessonId === 'john-01第1课2026-01-01高路' && p.finished));

  // 4. 电脑端旧标签页 B 推入过期的旧进度 + 新课进度 —— 绝不能覆盖手机端较新的 950s 和已听完状态！
  const s2 = await call(
    'POST',
    '/api/sync',
    {
      since: 0,
      progress: [
        { lessonId: 'john-01第1课2026-01-01高路', position: 30, duration: 1800, finished: false, lastPlayed: now - 9000 },
        { lessonId: 'romans-02', position: 100, duration: 2400, finished: false, lastPlayed: now - 8000 },
        { lessonId: 'psalm-23', position: 420, duration: 1500, finished: false, lastPlayed: now },
      ],
    },
    tokenA,
  );
  const pJohn = s2.data.progress.find((x) => x.lessonId.startsWith('john-01'));
  const pRom = s2.data.progress.find((x) => x.lessonId === 'romans-02');
  const pPsa = s2.data.progress.find((x) => x.lessonId === 'psalm-23');
  assert.equal(pJohn.finished, true, '已听完状态永不回退');
  assert.equal(pJohn.position, 1800, '旧时间戳不能覆盖新位置');
  assert.equal(pRom.position, 950, '另一台设备的旧进度不能冲掉 950 秒');
  assert.equal(pPsa.position, 420, '新课独立并入');

  // 5. 点赞、播放计数、文字版众包修订与听友动态流
  await call('POST', '/api/like', { lessonId: 'romans-02', on: true }, tokenA);
  await call('POST', '/api/play', { lessonId: 'psalm-23' });
  const rEdit = await call(
    'POST',
    '/api/transcript-edits',
    { lessonId: 'romans-02', tkey: 'romans-02', s: 45.2, was: '原句', body: '修订后句子' },
    tokenA,
  );
  assert.equal(rEdit.data.version, 1);

  const act = await call('GET', '/api/activity?limit=20');
  const kinds = new Set(act.data.events.map((e) => e.kind));
  for (const k of ['join', 'mark', 'like', 'play', 'edit']) {
    assert.ok(kinds.has(k), `听友动态流包含 ${k} 事件`);
  }

  // 6. 管理员统计（管理员可见）
  const adm = await call('GET', '/api/admin/stats', null, tokenA);
  assert.equal(adm.data.stats.users_total, 1);
  assert.equal(adm.data.stats.plays_today, 1);
  assert.equal(adm.data.stats.edits_7d, 1);

  // 7. 删除账号清空全部个人数据
  const uid = sqlite.prepare('SELECT id FROM users').get().id;
  sqlite.prepare("INSERT INTO mcp_proposals (id, user_id, tool_name, lesson_id, payload_json, created_at) VALUES ('p1', ?, 'propose_note', 'romans-02', '{}', 1)").run(uid);
  sqlite.prepare("INSERT INTO mcp_tokens (id, user_id, token_hash, created_at) VALUES ('t1', ?, 'h', 1)").run(uid);
  sqlite.prepare("INSERT INTO spot_feedback (user_id, lesson_id, kind, created_at) VALUES (?, 'romans-02', 'bug', 1)").run(uid);
  const del = await call('DELETE', '/api/account', null, tokenA);
  assert.equal(del.data.ok, true);
  const afterDel = await call('POST', '/api/sync', { since: 0 }, tokenA);
  assert.equal(afterDel.status, 401);
  // 隐私政策写明的：修订和动态留内容、去掉是谁；其余按账号或邮箱全删
  const n = (sql) => sqlite.prepare(sql).get().n;
  for (const t of ['users', 'sessions', 'lesson_progress', 'favorites', 'sentence_marks', 'notes', 'likes', 'mcp_proposals', 'mcp_tokens', 'spot_feedback', 'otp_codes']) {
    assert.equal(n(`SELECT count(*) n FROM ${t}`), 0, `${t} 已清空`);
  }
  assert.equal(n("SELECT count(*) n FROM transcript_edits WHERE user_id IS NULL AND editor_name = '听友'"), 1);
  assert.equal(n("SELECT count(*) n FROM activity_events WHERE actor_nick = '清晨的麦穗'"), 0);
});

test('邮件确认登录：三选一配对、点对轮询登进且只一次、点错作废、重发旧链接失效、验证码兜底、乱码不报错', async () => {
  const { pickNumbers } = await import('../workers/tingdao-sync/src/email-link-login.js');
  for (let i = 0; i < 50; i++) {
    const { pick, choices } = pickNumbers();
    assert.equal(new Set(choices).size, 3);
    assert.ok(choices.includes(pick));
    for (const n of choices) assert.ok(n >= 10 && n <= 99);
  }
  const { call } = createHarness();
  const send = async (email = 'listener@example.com') => (await call('POST', '/api/auth/send-code', { email })).data;

  // 确认页能开
  const page = await handleApiRequest(new Request('https://td.askbible.me/api/auth/confirm'), { DB: null }, {});
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await page.text(), /\/api\/auth\/link-confirm/);

  // 只打开（link-info）不确认 → 轮询仍 409；info 不含 pick
  const s1 = await send();
  assert.match(s1.pendingId, /^[A-Za-z0-9_-]{43}$/);
  const info = await call('POST', '/api/auth/link-info', { token: s1.devLinkToken });
  assert.equal(info.data.state, 'pending');
  assert.ok(info.data.choices.includes(s1.pick));
  assert.ok(!('pick' in info.data));
  assert.equal(info.data.email, 'l***@example.com');
  assert.equal((await call('POST', '/api/auth/verify-code', { pendingId: s1.pendingId })).status, 409);

  // 点对 → 轮询登进，只一次
  assert.equal((await call('POST', '/api/auth/link-confirm', { token: s1.devLinkToken, pick: s1.pick })).data.result, 'ok');
  assert.equal((await call('POST', '/api/auth/link-info', { token: s1.devLinkToken })).data.state, 'done');
  const ok = await call('POST', '/api/auth/verify-code', { pendingId: s1.pendingId, deviceId: 'mac', platform: 'web' });
  assert.equal(ok.status, 200);
  assert.ok(ok.data.token.length >= 64);
  assert.equal(ok.data.email, 'listener@example.com');
  assert.equal((await call('POST', '/api/auth/verify-code', { pendingId: s1.pendingId })).status, 401);

  // 点错 → 作废
  const s2 = await send('b@example.com');
  const wrong = [10, 11, 12, 98, 99].find((n) => n !== s2.pick);
  assert.equal((await call('POST', '/api/auth/link-confirm', { token: s2.devLinkToken, pick: wrong })).data.result, 'wrong');
  assert.equal((await call('POST', '/api/auth/link-confirm', { token: s2.devLinkToken, pick: s2.pick })).data.result, 'expired');
  assert.equal((await call('POST', '/api/auth/verify-code', { pendingId: s2.pendingId })).status, 401);

  // 重发 → 旧链接失效；验证码兜底照常，且兜底后链接作废
  const s3 = await send('c@example.com');
  // 绕过 40 秒冷却：直接改 created_at
  const h = createHarness();
  const a = (await h.call('POST', '/api/auth/send-code', { email: 'd@example.com' })).data;
  h.sqlite.exec("UPDATE otp_codes SET created_at = 0");
  const b = (await h.call('POST', '/api/auth/send-code', { email: 'd@example.com' })).data;
  assert.equal((await h.call('POST', '/api/auth/link-info', { token: a.devLinkToken })).data.state, 'expired');
  const viaCode = await h.call('POST', '/api/auth/verify-code', { email: 'd@example.com', code: b.devCode });
  assert.equal(viaCode.status, 200);
  assert.equal((await h.call('POST', '/api/auth/link-info', { token: b.devLinkToken })).data.state, 'expired');
  assert.ok(s3.pendingId);

  // 新客户端 link:true：邮件里没有验证码，猜 6 位码也登不进，只能确认登录（JOSHUA 2026-12-02）
  const lo = (await call('POST', '/api/auth/send-code', { email: 'lo@example.com', link: true })).data;
  assert.equal(lo.devCode, undefined);
  assert.ok(lo.devLinkToken);
  assert.equal((await call('POST', '/api/auth/verify-code', { email: 'lo@example.com', code: '000000' })).status >= 400, true);
  assert.equal((await call('POST', '/api/auth/link-confirm', { token: lo.devLinkToken, pick: lo.pick })).data.result, 'ok');
  assert.equal((await call('POST', '/api/auth/verify-code', { pendingId: lo.pendingId })).status, 200);

  // 乱码
  assert.equal((await call('POST', '/api/auth/link-info', { token: 'garbage' })).data.state, 'expired');
  assert.equal((await call('POST', '/api/auth/link-confirm', { token: 'x'.repeat(43), pick: 22 })).data.result, 'expired');
  const g = await call('POST', '/api/auth/verify-code', { pendingId: 'nope' });
  assert.equal(g.status, 401);
  assert.equal(g.data.error, 'link_login_expired');
});

test('公共只读统计路由返回边缘缓存 Cache-Control，私人同步与后台接口严格保持 no-store', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA_SQL);
  const makeStmt = (sql, bound = []) => ({
    _sql: sql,
    bind(...args) { return makeStmt(sql, args); },
    async first() { return sqlite.prepare(sql).get(...bound) ?? null; },
    async all() { return { results: sqlite.prepare(sql).all(...bound) }; },
    async run() { return { success: true, meta: { changes: sqlite.prepare(sql).run(...bound).changes } }; },
  });
  const env = {
    DEV_MODE: '1',
    DB: {
      prepare: (sql) => makeStmt(sql),
      async batch(stmts) {
        const out = [];
        for (const s of stmts) out.push(/^\s*SELECT\b/i.test(s._sql) ? await s.all() : await s.run());
        return out;
      },
    },
  };
  for (const p of ['/api/activity', '/api/home-feed', '/api/stats/hot?days=30', '/api/stats/top-likes?limit=10', '/api/topics']) {
    const res = await handleApiRequest(new Request(`https://td.askbible.me${p}`), env, {});
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control') || '', /public.*s-maxage=/);
  }
  const feedRes = await handleApiRequest(new Request('https://td.askbible.me/api/home-feed'), env, {});
  const feedJson = await feedRes.json();
  assert.ok(Array.isArray(feedJson.events));
  assert.ok(Array.isArray(feedJson.topLikes));
  assert.ok(Array.isArray(feedJson.hot));
  const priv = await handleApiRequest(new Request('https://td.askbible.me/api/admin/stats'), env, {});
  assert.equal(priv.headers.get('cache-control'), 'no-store');
});

test('神学学习进度上云（D-316）：本机推上去、换设备全量拉下、旧写入不覆盖新写入、非法键丢弃、删账号清空', async () => {
  const { call } = createHarness();
  const login = async (deviceId) => {
    const s = await call('POST', '/api/auth/send-code', { email: 'theo@askbible.me' });
    return (await call('POST', '/api/auth/verify-code', { email: 'theo@askbible.me', code: s.data.devCode, deviceId, platform: 'web' })).data.token;
  };
  const a = await login('phone');
  const push = await call('POST', '/api/sync', {
    since: 0,
    theology: [
      { k: 'done:c03-l1', v: '1', at: 1000 },
      { k: 'quiz:c03-l1:0', v: '2', at: 1000 },
      { k: 'last', v: JSON.stringify({ key: 'c03-l1', title: '第 1 课', course: '教学过程导论', at: 1000 }), at: 1000 },
      { k: 'evil', v: 'x', at: 1000 },
    ],
  }, a);
  assert.equal(push.status, 200);
  assert.equal(push.data.theology.length, 3);

  const b = await login('laptop');
  const pull = await call('POST', '/api/sync', { since: 0, theology: [{ k: 'done:c03-l1', v: '0', at: 500 }] }, b);
  const done = pull.data.theology.find((x) => x.k === 'done:c03-l1');
  assert.equal(done.v, '1', '旧时间戳的「未学完」不能覆盖新的「学完」');
  assert.equal(JSON.parse(pull.data.theology.find((x) => x.k === 'last').v).key, 'c03-l1');

  const newer = await call('POST', '/api/sync', { since: 0, theology: [{ k: 'done:c03-l1', v: '0', at: 2000 }] }, b);
  assert.equal(newer.data.theology.find((x) => x.k === 'done:c03-l1').v, '0');

  await call('DELETE', '/api/account', null, b);
  const c = await login('tablet');
  assert.equal((await call('POST', '/api/sync', { since: 0 }, c)).data.theology.length, 0);
});

test('管理员名单可写多个邮箱，大小写不敏感（D-364）', async () => {
  const { isAdminEmail } = await import('../workers/tingdao-sync/src/shared.js');
  const env = { ADMIN_EMAIL: 'hello@askbible.me, Admin2@Example.com' };
  assert.equal(isAdminEmail(env, 'HELLO@askbible.me'), true);
  assert.equal(isAdminEmail(env, ' admin2@example.com '), true);
  assert.equal(isAdminEmail(env, 'someone@example.com'), false);
  assert.equal(isAdminEmail(env, ''), false);
  assert.equal(isAdminEmail({}, 'hello@askbible.me'), true, '没配置时沿用默认管理员');
});

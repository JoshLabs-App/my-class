// 点了邮件确认就一定登得进去（看到 O-63）：重载接着等、服务器一时出错不算失效、安卓借寻到登录的票据直接兑换
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { handleAuthSendCode, handleAuthVerifyCode } from '../workers/tingdao-sync/src/auth-oidc.js';

const post = (body) => new Request('https://td.askbible.me/api/auth/x', { method: 'POST', body: JSON.stringify(body) });

test('通行证出错或连不上：回 503 让 App 接着问，不当成链接失效', async () => {
  for (const fetch of [async () => new Response('', { status: 500 }), async () => { throw new Error('down'); }]) {
    const env = { ASKBIBLE_SYNC: { fetch } };
    assert.equal((await handleAuthVerifyCode(post({ pendingId: 'p', deviceId: 'd' }), env, {})).status, 503);
  }
  const gone = { ASKBIBLE_SYNC: { fetch: async () => new Response('{}', { status: 401 }) } };
  assert.equal((await handleAuthVerifyCode(post({ pendingId: 'p' }), gone, {})).status, 401);
});

test('从 App 发起的登录把 back 和设备号转给通行证', async () => {
  const seen = [];
  const env = { ASKBIBLE_SYNC: { fetch: async (r) => { seen.push(await r.json()); return new Response('{"ok":false}', { status: 409 }); } } };
  await handleAuthSendCode(post({ email: 'a@b.co', link: true, back: true }), env);
  await handleAuthVerifyCode(post({ pendingId: 'p', deviceId: 'phone-1' }), env, {});
  assert.equal(seen[0].back, true);
  assert.equal(seen[1].deviceId, 'phone-1');
});

test('登录面板不自己轮询，只有 email-login.ts 去领会话，启动时接着等', () => {
  const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  for (const f of ['actions.ts', 'sheets-and-player.ts', 'app.ts']) assert.doesNotMatch(read(f), /pollEmailLink/, f);
  assert.match(read('email-login.ts'), /wait\.watch/);
  assert.match(read('app.ts'), /resumeEmailLogin\(sync\)/);
  assert.match(read('app.ts'), /readAuthReturn/);
});

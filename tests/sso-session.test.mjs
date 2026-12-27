import test from 'node:test';
import assert from 'node:assert/strict';

test('本地邮件登录的会话不被通行证 revoked 清掉，通行证会话才清（D-363）', async () => {
  const ls = new Map();
  globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k), clear: () => ls.clear(), key: () => null, length: 0 };
  const loc = { hash: '', search: '', pathname: '/' };
  globalThis.window ??= {};
  globalThis.window.location ??= loc;
  globalThis.location ??= loc;
  const seen = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (u, init = {}) => {
    seen.push({ u: String(u), auth: init.headers?.Authorization || '' });
    return new Response(JSON.stringify({ ok: true, signedIn: false, revoked: true }), { status: 200 });
  };
  try {
    const { SyncClient } = await import('../src/sync.ts');
    const local = new SyncClient();
    local.session = { token: 'local-token', user: { id: 'u1', email: 'hello@askbible.me', nick: null, createdAt: 1 } };
    await local.syncPassportSso();
    assert.equal(local.user?.email, 'hello@askbible.me', '邮件登录的本地会话不能被通行证踢掉');
    assert.equal(seen.at(-1).auth, '', '本地会话不递给通行证');

    const sso = new SyncClient();
    sso.session = { token: 'pass-token', user: { id: 'u1', email: 'a@b.c', nick: null, createdAt: 1 }, sso: true };
    await sso.syncPassportSso();
    assert.equal(sso.user, null, '通行证会话被吊销要跟着退出');
    assert.equal(seen.at(-1).auth, 'Bearer pass-token');
  } finally {
    globalThis.fetch = origFetch;
  }
});

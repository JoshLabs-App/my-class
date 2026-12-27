import test from 'node:test';
import assert from 'node:assert/strict';
import { compareSemver, fetchStoreVersion, renderUpdateSheet, verdictOf } from '../src/app-update.ts';

const base = { webVersion: '2.0.8', packId: 'abc123', packState: 'latest' };

test('语义版本逐段比较，不是字符串比较', () => {
  assert.ok(compareSemver('2.10.0', '2.9.0') > 0);
  assert.ok(compareSemver('2.1.1', '2.1.0') > 0);
  assert.ok(compareSemver('2.1', '2.1.0') === 0);
  assert.ok(compareSemver('2.0.5', '2.1.0') < 0);
  assert.ok(compareSemver('10.0', '9.9.9') > 0);
});

test('判定：商店更高=可更新；相同或更低=最新；查不到要明说', () => {
  const store = { version: '2.1.1', url: 'https://apps.apple.com/app/id1', minOs: '17.0', country: 'us' };
  assert.equal(verdictOf({ ...base, appVersion: '2.1.0', appBuild: '26', store }), 'update');
  assert.equal(verdictOf({ ...base, appVersion: '2.1.1', appBuild: '27', store }), 'latest');
  assert.equal(verdictOf({ ...base, appVersion: '2.1.2', appBuild: '1', store }), 'latest');
  assert.equal(verdictOf({ ...base, store }), 'unknown-current');
  assert.equal(verdictOf({ ...base, appVersion: '2.1.0', store: undefined }), 'store-error');
  assert.equal(verdictOf({ ...base, appVersion: '2.1.0', store: null }), 'not-listed');
});

test('界面始终显示当前版本 / 商店最新 / 热更包版本三项，可更新给跳转按钮；查询失败不说已是最新', () => {
  const store = { version: '2.1.1', url: 'https://apps.apple.com/app/id1', minOs: '17.0', country: 'us' };
  const up = renderUpdateSheet({ ...base, appVersion: '2.1.0', appBuild: '26', store });
  for (const t of ['当前版本', '2.1.0（构建 26）', '商店最新', '2.1.1', '热更包版本', 'abc123', '可更新', 'apps.apple.com/app/id1']) assert.ok(up.includes(t), t);
  const ok = renderUpdateSheet({ ...base, appVersion: '2.1.1', appBuild: '27', store });
  assert.ok(ok.includes('2.1.1（构建 27）') && ok.includes('已是商店最新版本') && !ok.includes('可更新') && !ok.includes('前往 App Store'));
  const err = renderUpdateSheet({ ...base, appVersion: '2.1.0', appBuild: '26', store: undefined });
  assert.ok(err.includes('查询失败') && err.includes('不代表已是最新') && !err.includes('已是商店最新版本'));
});

test('取商店版本：取各地区最高；全部失败抛错；都没上架返回 null', async () => {
  const mk = (map) => async (url) => {
    const c = new URL(url).searchParams.get('country');
    const v = map[c];
    if (v === 'fail') throw new Error('net');
    return { ok: true, json: async () => ({ results: v ? [{ version: v, trackViewUrl: `https://apps.apple.com/${c}` , minimumOsVersion: '17.0' }] : [] }) };
  };
  const best = await fetchStoreVersion(mk({ us: '2.9.0', hk: '2.10.0', cn: '', tw: 'fail' }));
  assert.equal(best.version, '2.10.0');
  assert.equal(await fetchStoreVersion(mk({ us: '', cn: '', hk: '', tw: '', sg: '', jp: '' })), null);
  await assert.rejects(fetchStoreVersion(mk({ us: 'fail', cn: 'fail', hk: 'fail', tw: 'fail', sg: 'fail', jp: 'fail' })));
});

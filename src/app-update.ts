// 「检查更新」结果（D-544）：当前版本 / 商店最新 / 热更包版本三项始终显示，商店版本更高就标「可更新」并给跳转 App Store 的按钮。
// 版本按语义版本逐段比较（2.10.0 > 2.9.0），不是字符串比较；查不到商店版本要明说，不能说「已是最新」。
// 商店版本取 itunes.apple.com/lookup（带 CORS）；App 在哪些国家 / 地区上架不一样，多取几个地区取最高。

import { card, row } from './ui-kit.ts';
import { esc } from './transcript.ts';

export const IOS_BUNDLE_ID = 'app.joshlabs.tingdao';
export const IOS_APP_ID = '6812104595';
export const IOS_STORE_URL = `https://apps.apple.com/app/id${IOS_APP_ID}`;
const LOOKUP_COUNTRIES = ['us', 'cn', 'hk', 'tw', 'sg', 'jp'];

export interface StoreInfo {
  version: string;
  url: string;
  minOs: string;
  country: string;
}

/** 语义版本比较：按 . 分段的数字逐段比，缺的段当 0；a>b 为正，a<b 为负 */
export function compareSemver(a: string, b: string): number {
  const pa = (a.match(/\d+/g) || []).map(Number);
  const pb = (b.match(/\d+/g) || []).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length, 1); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/**
 * 取 App Store 上线版本。至少有一个地区回应（哪怕没上架）才算联网成功：全部失败抛错；
 * 有回应但都查不到 = 返回 null（这个 App 在这些地区没上架）。
 */
export async function fetchStoreVersion(fetchFn: typeof fetch = fetch, timeoutMs = 7000): Promise<StoreInfo | null> {
  const nonce = Date.now(); // lookup 在 Apple 边缘缓存一天，带个随机参数取最新
  const settled = await Promise.allSettled(
    LOOKUP_COUNTRIES.map(async (country) => {
      const sig = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
      const res = await fetchFn(`https://itunes.apple.com/lookup?bundleId=${IOS_BUNDLE_ID}&country=${country}&t=${nonce}`, { cache: 'no-store', signal: sig });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = (await res.json()) as { results?: Array<{ version?: string; trackViewUrl?: string; minimumOsVersion?: string }> };
      const r = j.results?.[0];
      return r?.version ? ({ version: r.version, url: r.trackViewUrl || IOS_STORE_URL, minOs: r.minimumOsVersion || '', country } as StoreInfo) : null;
    }),
  );
  const ok = settled.filter((s): s is PromiseFulfilledResult<StoreInfo | null> => s.status === 'fulfilled');
  if (!ok.length) throw new Error('network');
  const found = ok.map((s) => s.value).filter((v): v is StoreInfo => Boolean(v));
  if (!found.length) return null;
  return found.reduce((best, cur) => (compareSemver(cur.version, best.version) > 0 ? cur : best));
}

export type PackState = 'applied' | 'staged' | 'latest' | 'timeout';

export interface UpdateReport {
  /** 原生 App 版本（2.1.1 起外壳会告诉网页；更早的壳不告诉，为空） */
  appVersion?: string;
  appBuild?: string;
  webVersion: string;
  packId: string;
  packState: PackState;
  store: StoreInfo | null | undefined; // undefined = 查询失败
}

export type Verdict = 'update' | 'latest' | 'unknown-current' | 'store-error' | 'not-listed';

export function verdictOf(r: UpdateReport): Verdict {
  if (r.store === undefined) return 'store-error';
  if (r.store === null) return 'not-listed';
  if (!r.appVersion) return 'unknown-current';
  return compareSemver(r.store.version, r.appVersion) > 0 ? 'update' : 'latest';
}

const PACK_TEXT: Record<PackState, string> = {
  applied: '已换上新的内容包',
  staged: '新的内容包已下载，重新打开 App 后生效',
  latest: '内容包已是最新',
  timeout: '检查内容包超时，请稍后重试',
};

export function renderUpdateSheet(r: UpdateReport): string {
  const v = verdictOf(r);
  const cur = r.appVersion ? `${r.appVersion}（构建 ${r.appBuild || '?'}）` : '未知（此版本外壳不提供，更新到 2.1.1 或更高后会显示）';
  const store = r.store ? `${r.store.version}${r.store.minOs ? ` · 需 iOS ${r.store.minOs} 以上` : ''}` : r.store === null ? '商店里查不到（可能该地区没上架）' : '查询失败';
  const note: Record<Verdict, string> = {
    update: '商店有更高版本，点下面按钮去 App Store 更新。',
    latest: '已是商店最新版本。',
    'unknown-current': '这个版本的外壳看不到自己的版本号，请对照上面两项：若商店版本比你装的高，点下面按钮去更新。',
    'store-error': '没连上 App Store，无法核对商店版本，请检查网络后再试一次（不代表已是最新）。',
    'not-listed': 'App Store 里没查到这个 App，可能当前地区没上架；无法核对商店版本。',
  };
  const button =
    v === 'update' || v === 'unknown-current' ? `<a class="btn" href="${esc(r.store?.url || IOS_STORE_URL)}" target="_blank" rel="noopener">${v === 'update' ? '前往 App Store 更新' : '去 App Store 看看'}</a>` : '';
  return (
    `<div class="sheet-head"><button class="sheet-link" type="button" data-action="close-sheet">关闭</button><div class="nav-title">检查更新</div><span class="sheet-link"></span></div>` +
    card(
      row({ title: '当前版本', caption: cur }) +
        row({ title: '商店最新', caption: store, badge: v === 'update' ? '可更新' : null }) +
        row({ title: '热更包版本', caption: `${r.packId || '内置'} · ${PACK_TEXT[r.packState]}` }) +
        row({ title: '内容版本', caption: `网页 v${r.webVersion}` }),
    ) +
    `<p class="hint">${esc(note[v])}</p>` +
    (button ? `<div class="stack">${button}</div>` : '') +
    `<div class="stack"><button class="btn" type="button" data-action="check-update">再查一次</button></div>`
  );
}

#!/usr/bin/env node
// 每晚速度体检（JOSHUA 2026-12-04）：由 ~/bin/speed-nightly.mjs 调用；只读线上正式站。
// stdout 最后一行：{"items":[{"name","ms","limit"}]}。公用测法见 ~/bin/speed-lib.mjs。
import { homedir } from 'node:os';
const { run } = await import(`${homedir()}/bin/speed-lib.mjs`);
await run(async t => {
  await t.page('首页可交互', 'https://td.askbible.me/', { limit: 2000 });
  await t.page('首页可交互（手机）', 'https://td.askbible.me/', { limit: 2500, mobile: true });
  await t.api('同步接口', 'https://tingdao-sync.joshlabs.app/health', { limit: 500 });
  await t.api('音频 CDN 首字节', 'https://td-audio.askbible.me/', { limit: 300 });
});

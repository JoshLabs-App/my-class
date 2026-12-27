// 发布门禁依赖的本机工具：统一在这里找，缺哪个就明确报错并失败（2026-12-23 收紧）。
// 原先 4 处是「找不到就跳过、不挡发布」，换一台电脑发布时门禁会悄悄全部不跑而发布照常成功。
// 没有任何环境变量可以绕过；云端构建机想跑发布，先把这些工具装上。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function findPlaywright() {
  const cands = [path.join(ROOT, 'node_modules/playwright-core')];
  const npx = path.join(os.homedir(), '.npm/_npx');
  if (fs.existsSync(npx)) for (const d of fs.readdirSync(npx)) cands.push(path.join(npx, d, 'node_modules/playwright-core'));
  return cands.find((d) => fs.existsSync(path.join(d, 'index.mjs')));
}

export function findChromium() {
  const c = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(c)) return undefined;
  for (const d of fs.readdirSync(c).filter((x) => x.startsWith('chromium-')).sort().reverse()) {
    const exe = path.join(c, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
    if (fs.existsSync(exe)) return exe;
  }
  return undefined;
}

const homeTool = (name) => {
  const p = path.join(os.homedir(), 'bin', name);
  return fs.existsSync(p) ? p : undefined;
};

/** 每个工具：怎么找、给哪个门禁用、缺了怎么装。 */
export const GATE_TOOLS = {
  playwright: {
    find: findPlaywright,
    usedBy: '老用户升级门禁、提前换新门禁',
    fix: '运行一次 npx --yes playwright-core --version（装进 ~/.npm/_npx），或在仓库里 npm i -D playwright-core',
  },
  chromium: {
    find: findChromium,
    usedBy: '提前换新门禁',
    fix: '运行 npx --yes playwright-core install chromium（装进 ~/Library/Caches/ms-playwright）',
  },
  flowLib: {
    find: () => homeTool('flow-test-lib.mjs'),
    usedBy: '用户流程剧本门禁',
    fix: '把公用库 ~/bin/flow-test-lib.mjs 放回本机（说明 docs/flow-tests.md）',
  },
  releaseGuard: {
    find: () => homeTool('release-guard.mjs'),
    usedBy: '防旧盖新拦截（发布前 / 发布后）',
    fix: '把公用拦截 ~/bin/release-guard.mjs 放回本机（说明 APP/skills/joshlabs-dev/references/release-guard.md）',
  },
};

/** 返回缺失工具的说明行；一个都不缺返回空数组。 */
export function missingGateTools(names = Object.keys(GATE_TOOLS)) {
  return names
    .filter((n) => !GATE_TOOLS[n].find())
    .map((n) => `缺 ${n}（${GATE_TOOLS[n].usedBy}要用）→ ${GATE_TOOLS[n].fix}`);
}

/** 缺任何一个就打印原因并以失败退出（exit 1）；全在则返回各工具路径。 */
export function requireGateTools(tag, names) {
  const missing = missingGateTools(names);
  if (missing.length) {
    console.error(`[${tag}] 失败：门禁要用的本机工具不在，这一项没有跑，也不允许跳过。`);
    for (const line of missing) console.error(`[${tag}]   - ${line}`);
    process.exit(1);
  }
  return Object.fromEntries(names.map((n) => [n, GATE_TOOLS[n].find()]));
}

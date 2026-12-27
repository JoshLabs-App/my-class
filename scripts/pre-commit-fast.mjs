#!/usr/bin/env node
/**
 * 听到（03听到）秒级提交前门禁：
 * 1. 校验全局单一调色盘同步与零野生色值红线（scripts/check-hardcoded-colors.mjs）
 * 2. 自动重生成 docs/CODE_MAP.md 并严格只暂存 docs/CODE_MAP.md（绝不误暂存工作区未暂存的 D/M 文件！）
 * 3. 对本次已暂存（ACMR）的 TS/JS/MJS 文件做秒级语法剥离与 node --check 校验
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import moduleApi from 'node:module';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const t0 = performance.now();
const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const stagedRaw = execFileSync(
  'git',
  ['diff', '--cached', '--name-only', '--diff-filter=ACMR'],
  { cwd: rootDir, encoding: 'utf8' },
);
const stagedFiles = stagedRaw
  .split(/\r?\n/)
  .map((s) => s.trim())
  .filter(Boolean);

if (stagedFiles.length === 0) {
  process.exit(0);
}

// 0. 模块边界 + 单文件 ≤800 行门禁（规则见 docs/OWNERSHIP.md）
const bRes = spawnSync(process.execPath, [resolve(rootDir, 'scripts/check-boundaries.mjs')], { cwd: rootDir, stdio: 'inherit' });
if ((bRes.status ?? 1) !== 0) process.exit(bRes.status ?? 1);

// 1. 全局单一调色盘与零野生色值门禁
const colorRes = spawnSync(process.execPath, [resolve(rootDir, 'scripts/check-hardcoded-colors.mjs')], {
  cwd: rootDir,
  stdio: 'inherit',
});
if ((colorRes.status ?? 1) !== 0) {
  process.exit(colorRes.status ?? 1);
}

// 2. 自动刷新代码导航地图，仅暂存 docs/CODE_MAP.md（绝不触碰其他未暂存改动）
const mapRes = spawnSync(process.execPath, [resolve(rootDir, 'scripts/gen-code-map.mjs')], {
  cwd: rootDir,
  stdio: 'inherit',
});
if ((mapRes.status ?? 1) !== 0) {
  process.exit(mapRes.status ?? 1);
}
if (existsSync(resolve(rootDir, 'docs/CODE_MAP.md'))) {
  execFileSync('git', ['add', '--', 'docs/CODE_MAP.md'], { cwd: rootDir });
}

// 3. 暂存 TS/JS/MJS 秒级语法校验
const tsFiles = stagedFiles.filter(
  (rel) => /\.(ts|mts)$/.test(rel) && !rel.endsWith('.d.ts') && existsSync(resolve(rootDir, rel)),
);
const jsFiles = stagedFiles.filter(
  (rel) => /\.(js|mjs)$/.test(rel) && existsSync(resolve(rootDir, rel)),
);

const syntaxErrors = [];

for (const rel of tsFiles) {
  const abs = resolve(rootDir, rel);
  const code = readFileSync(abs, 'utf8');
  try {
    moduleApi.stripTypeScriptTypes(code, { mode: 'transform' });
  } catch (err) {
    syntaxErrors.push(`${rel} - ${err?.message ?? String(err)}`);
  }
}

for (const rel of jsFiles) {
  const chk = spawnSync(process.execPath, ['--check', resolve(rootDir, rel)], {
    cwd: rootDir,
    encoding: 'utf8',
  });
  if ((chk.status ?? 1) !== 0) {
    syntaxErrors.push(`${rel} - ${(chk.stderr || chk.stdout || 'JS syntax error').trim()}`);
  }
}

if (syntaxErrors.length > 0) {
  console.error('❌ [pre-commit] 暂存文件存在语法错误，已拦截提交：');
  for (const msg of syntaxErrors) {
    console.error(`  ${msg}`);
  }
  process.exit(1);
}

const elapsedMs = Math.round(performance.now() - t0);
console.log(
  `✅ [pre-commit] 零野生色值、代码地图对齐与语法校验通过 (暂存 ${stagedFiles.length} 个文件，TS/JS ${tsFiles.length + jsFiles.length} 个，耗时 ${elapsedMs}ms)`,
);

#!/usr/bin/env node
/**
 * 听到（Tingdao / 03听到）全站单一系统色彩总表 · 业务层零野生色值硬门禁
 *
 * 规则：
 * 1. 全站系统配色唯一真源：src/theme-palette.ts ↔ tokens.css（门禁强校验二者 100% 同步）。
 * 2. 主站业务层（src/*、styles.css、install.js、base-path.js）严禁硬编码 #hex / rgb() / hsl() 或 var(--x, #...) 兜底色。
 * 3. 新文件 0 容忍；独立历史封存子站（MEN / JOHN / strong-home）受 scripts/legacy-color-budgets.json 冻结水位线约束（只许减少，严禁反弹）。
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const budgetPath = resolve(root, 'scripts/legacy-color-budgets.json');
const scanTargets = ['src', 'styles.css', 'styles-base.css', 'install.js', 'base-path.js', 'index.html', 'public/about.html', 'public/site-home.html', 'public/course-shell', 'MEN', 'MEN-LIFE', 'MEN-PORTRAITS', 'WOMEN-V2', 'WOMEN-V4', 'METHODOLOGY', 'JOHN', 'public/strong-home'];

// 显式白名单：仅单一色彩总表真源、本地开发 SVG 预览工具、测试夹具，以及寻到分发来的目录分类色（由 check-shared-ui 逐字节核对）
const EXEMPT_PATH_RE = /(?:^|\/)(?:tokens\.css|theme-palette\.ts|svg-preview\.html|shared\/bible-catalog\/bible-catalog-colors\.css)$|\.(?:test|spec)\./i;
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\brgba?\([^)\n]+\)|\bhsla?\([^)\n]+\)/g;

function walk(entryPath, out = []) {
  if (!existsSync(entryPath)) return out;
  const st = statSync(entryPath);
  if (st.isFile()) {
    if (/\.(css|ts|tsx|js|mjs|html)$/.test(entryPath)) out.push(entryPath);
    return out;
  }
  if (st.isDirectory()) {
    for (const name of readdirSync(entryPath)) {
      if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
      walk(join(entryPath, name), out);
    }
  }
  return out;
}

function countWildColors(filePath) {
  const src = readFileSync(filePath, 'utf8');
  let count = 0;
  let inBlockComment = false;
  for (const rawLine of src.split('\n')) {
    let line = rawLine;
    if (inBlockComment) {
      const endIdx = line.indexOf('*/');
      if (endIdx === -1) continue;
      line = line.slice(endIdx + 2);
      inBlockComment = false;
    }
    line = line.replace(/\/\*.*?\*\//g, '');
    const openIdx = line.indexOf('/*');
    if (openIdx !== -1) {
      line = line.slice(0, openIdx);
      inBlockComment = true;
    }
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//')) continue;
    // 移除行尾 // 注释（避开 https:// URL）
    const stripped = trimmed.replace(/(^|[^:])\/\/.*$/, '$1');
    const matches = stripped.match(COLOR_RE);
    if (matches) count += matches.length;
  }
  return count;
}

function parseCssBlockTokens(css, selectorHeader) {
  const escaped = selectorHeader.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{`).exec(css);
  if (!m) return {};
  const open = css.indexOf('{', m.index);
  const close = css.indexOf('}', open);
  if (open === -1 || close === -1) return {};
  const body = css.slice(open + 1, close);
  const out = {};
  for (const prop of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    out[prop[1].trim()] = prop[2].trim();
  }
  return out;
}

async function verifyPaletteCssSync() {
  const tokensCssPath = resolve(root, 'tokens.css');
  const palettePath = resolve(root, 'src/theme-palette.ts');
  if (!existsSync(tokensCssPath) || !existsSync(palettePath)) {
    throw new Error('缺少单一色彩总表 tokens.css 或 src/theme-palette.ts');
  }
  const mod = await import(palettePath);
  const css = readFileSync(tokensCssPath, 'utf8');
  const cssLight = parseCssBlockTokens(css, ':root');
  const cssDark = parseCssBlockTokens(css, "[data-theme='dark']");
  const diffs = [];

  const pairs = [
    ['浅色 (:root)', mod.LIGHT_THEME_TOKENS, cssLight],
    ["深色 ([data-theme='dark'])", mod.DARK_THEME_TOKENS, cssDark],
  ];
  for (const [id, pal] of Object.entries(mod.PALETTE_OVERRIDES || {})) {
    pairs.push(
      [`配色 ${id} 浅色`, pal.light, parseCssBlockTokens(css, `[data-palette='${id}']`)],
      [`配色 ${id} 深色`, pal.dark, parseCssBlockTokens(css, `[data-theme='dark'][data-palette='${id}']`)],
    );
  }

  for (const [label, tsObj, cssObj] of pairs) {
    for (const [k, v] of Object.entries(tsObj)) {
      if (cssObj[k] !== v) diffs.push(`  - [${label} 失步] ${k}: theme-palette.ts="${v}" vs tokens.css="${cssObj[k] ?? '(缺失)'}"`);
    }
    for (const k of Object.keys(cssObj)) {
      if (!(k in tsObj)) diffs.push(`  - [${label} 多余变量] tokens.css 含未登记变量 ${k}`);
    }
  }
  if (diffs.length > 0) {
    console.error('❌ 单一色彩总表同步校验失败（src/theme-palette.ts ↔ tokens.css）：\n' + diffs.join('\n'));
    process.exit(1);
  }
}

const t0 = performance.now();
await verifyPaletteCssSync();

const files = scanTargets.flatMap((t) => walk(resolve(root, t)));
const counts = {};
let scanned = 0;

for (const abs of files) {
  const rel = relative(root, abs).replaceAll('\\', '/');
  if (EXEMPT_PATH_RE.test(rel)) continue;
  scanned += 1;
  const n = countWildColors(abs);
  if (n > 0) counts[rel] = n;
}

if (process.argv.includes('--update-budgets')) {
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(budgetPath, JSON.stringify(sorted, null, 2) + '\n', 'utf8');
  const total = Object.values(sorted).reduce((a, b) => a + b, 0);
  console.log(`✅ 已更新存量野生色值冻结水位线: ${Object.keys(sorted).length} 个文件，共 ${total} 处`);
  process.exit(0);
}

const budgets = existsSync(budgetPath) ? JSON.parse(readFileSync(budgetPath, 'utf8')) : {};
const violations = [];
const tightened = [];

for (const [rel, n] of Object.entries(counts)) {
  const max = budgets[rel] ?? 0;
  if (n > max) {
    violations.push(
      max === 0
        ? `  - [禁止新增野生色值] ${rel} 含 ${n} 处硬编码色值（#hex/rgb/hsl），请改用 tokens.css 变量或 src/theme-palette.ts`
        : `  - [存量色值反弹] ${rel} 含 ${n} 处 > 冻结上限 ${max} 处（只许收编减少，严禁反弹）`,
    );
  } else if (n < max) {
    tightened.push(`${rel}: ${max}→${n}`);
  }
}

if (violations.length > 0) {
  console.error('❌ 业务层零野生色值门禁未通过：\n' + violations.join('\n'));
  process.exit(1);
}

const ms = (performance.now() - t0).toFixed(1);
const legacyCount = Object.keys(counts).length;
const legacyTotal = Object.values(counts).reduce((a, b) => a + b, 0);
const bonus = tightened.length ? ` · 本次收编减少 ${tightened.length} 个文件` : '';
console.log(`✅ 业务层零野生色值门禁通过（扫描 ${scanned} 个文件 · 主站业务 0 野生色值 · 历史子站冻结 ${legacyCount} 文件/${legacyTotal} 处${bonus}，耗时 ${ms}ms）`);

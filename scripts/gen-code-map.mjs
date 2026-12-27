#!/usr/bin/env node
/**
 * 自动生成 docs/CODE_MAP.md（听到 Tingdao 全局零盲搜代码导航地图）
 * 用法：
 *   npm run map                            # 秒级重扫全仓并刷新 docs/CODE_MAP.md
 *   node scripts/gen-code-map.mjs --check  # CI 校验 docs/CODE_MAP.md 是否与源码同步
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function readLines(rel) {
  const full = resolve(root, rel);
  if (!existsSync(full)) return [];
  return readFileSync(full, 'utf8').replace(/\r\n/g, '\n').split('\n');
}

function countLines(rel) {
  const full = resolve(root, rel);
  if (!existsSync(full)) return 0;
  const raw = readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
  if (raw.length === 0) return 0;
  const parts = raw.split('\n');
  return raw.endsWith('\n') ? parts.length - 1 : parts.length;
}

function firstCommentSummary(rel) {
  const lines = readLines(rel);
  for (let i = 0; i < Math.min(lines.length, 16); i++) {
    const cleaned = lines[i].replace(/^(\/\/|\s*\*|#|--)\s*/, '').trim();
    if (
      cleaned &&
      !cleaned.startsWith('!') &&
      !cleaned.startsWith('import ') &&
      !cleaned.startsWith('package ') &&
      !cleaned.startsWith('/*') &&
      !cleaned.startsWith('*/') &&
      cleaned.length > 3
    ) {
      return cleaned.replace(/\|/g, '｜').slice(0, 68);
    }
  }
  return '-';
}

function walkFiles(dirRel, filterFn) {
  const absDir = resolve(root, dirRel);
  if (!existsSync(absDir)) return [];
  const results = [];
  const visit = (curAbs, curRel) => {
    const entries = readdirSync(curAbs, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name));
    for (const ent of entries) {
      if (
        ent.name === 'node_modules' ||
        ent.name === '.git' ||
        ent.name === 'dist' ||
        ent.name === 'build' ||
        ent.name === 'DerivedData' ||
        ent.name === 'target' ||
        ent.name === '.build' ||
        ent.name.startsWith('.gradle') ||
        ent.name.startsWith('.wrangler') ||
        ent.name === '.DS_Store' ||
        (curRel === 'ios/Tingdao/Resources' && ent.name === 'web')
      ) {
        continue;
      }
      if (ent.isSymbolicLink()) continue;
      const nextAbs = resolve(curAbs, ent.name);
      const nextRel = posix.join(curRel, ent.name);
      if (ent.isDirectory()) {
        visit(nextAbs, nextRel);
      } else if (ent.isFile() && (!filterFn || filterFn(nextRel, ent.name))) {
        results.push(nextRel);
      }
    }
  };
  visit(absDir, dirRel);
  return results.sort(cmp);
}

function extractExportsSummary(rel) {
  const lines = readLines(rel);
  const names = [];
  for (const line of lines) {
    const m = line.match(
      /^export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|type|interface)\s+([A-Za-z0-9_]+)/,
    );
    if (m && !names.includes(m[1])) names.push(m[1]);
  }
  return names.length
    ? names
        .slice(0, 7)
        .map((n) => `\`${n}\``)
        .join(', ') + (names.length > 7 ? ` 等 ${names.length} 项` : '')
    : firstCommentSummary(rel);
}

function scanSyncWorkerEndpoints() {
  const rel = 'workers/tingdao-sync/src/core.js';
  const lines = readLines(rel);
  const endpoints = [];
  const seen = new Set();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/request\.method\s*===\s*'([A-Z]+)'\s*&&\s*route\s*===\s*'([^']+)'/);
    if (!m) continue;
    const key = `${m[1]} /api${m[2]}`;
    if (!seen.has(key)) {
      seen.add(key);
      endpoints.push(`- \`${key}\` → \`${rel}\``);
    }
  }
  return endpoints;
}

function scanD1SchemaTables(schemaRel) {
  const lines = readLines(schemaRel);
  const tables = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/i);
    if (!m) continue;
    const tableName = m[1];
    const startLine = i + 1;
    let pk = '';
    const cols = [];
    for (let j = i + 1; j < lines.length; j++) {
      const clean = lines[j].replace(/--.*$/, '').trim();
      if (/^\)\s*;/.test(clean)) {
        i = j;
        break;
      }
      const pkMatch = clean.match(/^PRIMARY\s+KEY\s*\(([^)]+)\)/i);
      if (pkMatch) {
        pk = pkMatch[1].replace(/\s+/g, ' ').trim();
        continue;
      }
      const colMatch = clean.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s+(?:TEXT|INTEGER|REAL|BLOB|NUMERIC)\b(.*)$/i);
      if (colMatch) {
        cols.push(colMatch[1]);
        if (/\bPRIMARY\s+KEY\b/i.test(colMatch[2])) pk = colMatch[1];
      }
    }
    const summary =
      cols
        .slice(0, 7)
        .map((c) => `\`${c}\``)
        .join(', ') + (cols.length > 7 ? ` 等 ${cols.length} 列` : '');
    tables.push(`| \`${tableName}\` | \`${pk || '-'}\` | ${summary} |`);
  }
  return tables;
}

function extractSymbolAnchors(rel) {
  const lines = readLines(rel);
  const anchors = [];
  const isSwift = rel.endsWith('.swift');
  const isKt = rel.endsWith('.kt');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let label = null;

    if (isSwift) {
      const m = line.match(
        /^\s*(?:public\s+|private\s+|internal\s+|final\s+|@MainActor\s+)*(struct|class|enum|actor|func)\s+([A-Za-z0-9_]+)/,
      );
      if (
        m &&
        (line.startsWith('struct ') ||
          line.startsWith('final class ') ||
          line.startsWith('class ') ||
          line.startsWith('enum ') ||
          line.startsWith('@MainActor ') ||
          /^ {0,4}(?:@MainActor\s+)?(?:public\s+|private\s+)?func\s+/.test(line))
      ) {
        label = `\`${m[1]} ${m[2]}\``;
      }
    } else if (isKt) {
      const m = line.match(
        /^\s*(?:@Composable\s+)?(?:private\s+|internal\s+|suspend\s+|override\s+|data\s+|sealed\s+)*(class|object|interface|fun)\s+([A-Za-z0-9_]+)/,
      );
      if (m && /^ {0,2}(?:@Composable\s+)?(?:private\s+|internal\s+|suspend\s+|data\s+|sealed\s+)*(?:class|object|interface|fun)\s+/.test(line)) {
        label = `\`${m[1]} ${m[2]}\``;
      }
    } else {
      const mExportFn = line.match(/^export\s+(?:default\s+)?(?:async\s+)?function\s+([A-Za-z0-9_]+)/);
      const mExportCls = line.match(/^export\s+class\s+([A-Za-z0-9_]+)/);
      const mType = line.match(/^export\s+(type|interface)\s+([A-Za-z0-9_]+)/);
      const mExportConst = line.match(/^export\s+const\s+([A-Za-z0-9_]+)\s*(?::[^=]+)?=/);
      const mFn = line.match(/^(?:async\s+)?function\s+([A-Za-z0-9_]+)/);
      const mCls = line.match(/^class\s+([A-Za-z0-9_]+)/);
      const mConst = line.match(/^const\s+([A-Za-z0-9_]+)\s*(?::[^=]+)?=/);
      if (mExportFn) label = `\`export function ${mExportFn[1]}\``;
      else if (mExportCls) label = `\`export class ${mExportCls[1]}\``;
      else if (mType) label = `\`export ${mType[1]} ${mType[2]}\``;
      else if (mExportConst) label = `\`export const ${mExportConst[1]}\``;
      else if (mFn) label = `\`function ${mFn[1]}\``;
      else if (mCls) label = `\`class ${mCls[1]}\``;
      else if (mConst && (/^[A-Z0-9_]{3,}$/.test(mConst[1]) || /(Cache|Feed|Controller|Sheet|Apps|Stats)$/.test(mConst[1]))) {
        label = `\`const ${mConst[1]}\``;
      }
    }

    if (label) {
      anchors.push(`- ${label}`);
      if (anchors.length >= 28) break;
    }
  }
  return anchors;
}

function scanLargeFiles(threshold = 700) {
  const roots = [
    'src',
    'workers/tingdao-sync',
    'workers/men-video',
    'functions',
    'ios/Tingdao',
    'android/app/src',
    'MEN',
    'MEN-LIFE',
    'MEN-PORTRAITS',
    'WOMEN-V2',
    'WOMEN-V4',
    'METHODOLOGY',
    'public/strong-home',
  ];
  const allFiles = [];
  for (const r of roots) {
    const found = walkFiles(r, (rel) => /\.(ts|js|mjs|swift|kt)$/.test(rel) && !rel.endsWith('.d.ts'));
    for (const rel of found) {
      const total = countLines(rel);
      if (total > threshold) {
        allFiles.push({ rel, total });
      }
    }
  }
  allFiles.sort((a, b) => b.total - a.total || cmp(a.rel, b.rel));
  return allFiles.map(({ rel, total }) => {
    const anchors = extractSymbolAnchors(rel);
    const body = anchors.length > 0 ? anchors.join('\n') : '- （静态文稿或常量表，按需分段读取）';
    return `### \`${rel}\`\n${body}`;
  });
}

const srcFiles = walkFiles('src', (rel) => rel.endsWith('.ts'));
const srcTable = srcFiles.map(
  (rel) => `| \`${rel}\` | ${extractExportsSummary(rel)} |`,
);

const fnFiles = [
  ...walkFiles('functions', (rel) => /\.(js|mjs|ts)$/.test(rel)),
  ...walkFiles('workers/tingdao-sync', (rel) => /\.(js|mjs|sql|jsonc)$/.test(rel)),
  ...walkFiles('workers/men-video', (rel) => /\.(js|toml)$/.test(rel)),
];
const edgeTable = fnFiles.map(
  (rel) => `| \`${rel}\` | ${extractExportsSummary(rel)} |`,
);

const iosFiles = [
  ...walkFiles('ios/Tingdao', (rel) => rel.endsWith('.swift')),
  ...walkFiles('ios/TingdaoTests', (rel) => rel.endsWith('.swift')),
];
const iosTable = iosFiles.map((rel) => {
  const anchors = extractSymbolAnchors(rel)
    .slice(0, 3)
    .map((a) => a.replace(/^- /, ''))
    .join(' · ');
  return `| \`${rel}\` | ${anchors || firstCommentSummary(rel)} |`;
});

const androidFiles = walkFiles('android/app/src', (rel) => rel.endsWith('.kt'));
const androidTable = androidFiles.map((rel) => {
  const shortRel = rel.replace('android/app/src/main/java/', '…/');
  const anchors = extractSymbolAnchors(rel)
    .slice(0, 3)
    .map((a) => a.replace(/^- /, ''))
    .join(' · ');
  return `| \`${shortRel}\` | ${anchors || firstCommentSummary(rel)} |`;
});

const testFiles = walkFiles('tests', (rel) => /\.(mjs|js|py)$/.test(rel));
const testTable = testFiles.map(
  (rel) => `| \`${rel}\` | ${firstCommentSummary(rel)} |`,
);

const syncEndpoints = scanSyncWorkerEndpoints();
const d1Tables = scanD1SchemaTables('workers/tingdao-sync/schema.sql');
const largeSections = scanLargeFiles(700);

const md = `# 听到（Tingdao / 03听到）全局代码导航地图（自动生成）

> 由 \`scripts/gen-code-map.mjs\` 自动扫描生成（运行 \`npm run map\` 秒级刷新；每次 \`git commit\` 自动对齐，CI \`--check\` 强校验）。
> **AI 使用铁律**：先查本表定位文件与符号名，再用 \`rg -n 符号名\` 取行号分段精读（本表不写行数 / 行号，免得每次编辑都出改动），严禁盲搜或整读大文件。拆巨石单向依赖契约见 \`docs/ARCHITECTURE.md\`。

---

## 1. 核心业务域直达路由表

| 业务域 | Web 前端（\`src/*\`） | 边缘同步 / 原生端（\`workers/*\` · \`ios/*\` · \`android/*\`） | 验证门禁 |
| :--- | :--- | :--- | :--- |
| **3-Tab 视图与路由总线（听道 · 书卷 · 我的）** | \`src/app.ts\` · \`src/pages-main.ts\` · \`src/pages-detail.ts\` · \`src/actions.ts\` · \`src/runtime.ts\` · \`src/ui-kit.ts\` | iOS：\`ios/Tingdao/Screens/*\`<br>Android：\`android/.../ui/HomeBooks.kt\` · \`App.kt\` | \`SKIP_UPDATE=1 npm run build\`<br>\`npm run check:web\` |
| **音频状态机 · 迷你条 · 播放页 · 文字版跟读** | \`src/audio-fsm.ts\` · \`src/sheets-and-player.ts\` · \`src/transcript.ts\` | iOS：\`ios/Tingdao/Model/Player.swift\` · \`Screens/Transcript.swift\`<br>Android：\`Player.kt\` · \`PlayerScreen.kt\` · \`Transcript.kt\` | \`npm test\`<br>iOS \`PlayerRecoveryTests\` |
| **v2 离线目录 · 简繁搜索 · 短链解析** | \`src/catalog.ts\` · \`src/endpoints.ts\` · \`src/types.ts\` | 离线编译真源：\`../配音室\`<br>Pages 短链/OG：\`functions/index.js\` · \`functions/[[path]].js\` | \`tests/web-regressions.test.mjs\` |
| **移动端二维码分享图 & 16 讲员台前封面** | \`src/share-card.ts\` · \`src/qr.ts\`（独立懒加载包 \`dist/app/share-card.js\`） | 讲员底图：\`public/covers/speakers/*.jpg\`<br>派博头像：\`public/avatars/piper-v3.webp\` | \`tests/share-card.test.mjs\` |
| **行级 LWW 云同步 · OTP/OAuth · 听友动态流** | \`src/store.ts\` · \`src/sync.ts\` · \`src/feeds.ts\` | 同源代理：\`functions/api/[[route]].js\`<br>D1 核心：\`workers/tingdao-sync/src/core.js\`（\`schema.sql\`） | \`tests/sync-worker.test.mjs\` |
| **独立专题子站（MEN · 弟兄生活小组 · 圣经男性人物志 · 圣经女性人物志 · 姊妹生活小组 · 方法论页 · JOHN · 建立坚固的家）** | \`MEN/app.js\` · \`MEN-LIFE/app.js\` · \`MEN-PORTRAITS/app.js\` · \`WOMEN-V2/app.js\` · \`WOMEN-V4/app.js\` · \`METHODOLOGY/app.js\` · \`JOHN/*\` · \`public/strong-home/app.js\` | R2 视频鉴权：\`workers/men-video/worker.js\` | \`SKIP_UPDATE=1 npm run build\` |

---

## 2. Web 前端模块清单（\`src/*\`，共 ${srcFiles.length} 个文件）

| 文件路径 | 核心导出 / 职责摘要 |
| :--- | :--- |
${srcTable.join('\n')}

---

## 3. >700 行源码符号导航（\`rg -n\` 直达，严禁整读）

${largeSections.join('\n\n')}

---

## 4. Cloudflare Pages Functions & Workers & D1 全图

### A. 边缘函数与 Worker 文件清单（\`functions/*\` · \`workers/*\`）
| 文件路径 | 关键导出 / 说明 |
| :--- | :--- |
${edgeTable.join('\n')}

### B. \`tingdao-sync\` API 路由表（自动扫描 \`workers/tingdao-sync/src/core.js\`）
${syncEndpoints.join('\n')}

### C. D1 数据库表结构速查（自动扫描 \`workers/tingdao-sync/schema.sql\`）
| 表名 | 主键 (PK) | 列摘要 |
| :--- | :--- | :--- |
${d1Tables.join('\n')}

---

## 5. 原生客户端与回归测试清单

### A. iOS 纯原生 SwiftUI（\`ios/Tingdao/*\` · \`ios/TingdaoTests/*\`，共 ${iosFiles.length} 个文件）
| 文件路径 | 核心类型 / 入口 |
| :--- | :--- |
${iosTable.join('\n')}

### B. Android 纯原生 Compose（\`android/app/src/*\`，共 ${androidFiles.length} 个文件）
| 文件路径（相对 \`main/java/\`） | 核心类型 / 入口 |
| :--- | :--- |
${androidTable.join('\n')}

### C. 自动化测试套件（\`tests/*\`，共 ${testFiles.length} 个文件）
| 测试文件 | 覆盖范围 |
| :--- | :--- |
${testTable.join('\n')}
`;

const outPath = resolve(root, 'docs/CODE_MAP.md');
if (process.argv.includes('--check')) {
  const cur = existsSync(outPath) ? readFileSync(outPath, 'utf8').replace(/\r\n/g, '\n') : '';
  if (cur !== md) {
    console.error('❌ docs/CODE_MAP.md 已过期，与当前代码不一致，请运行 npm run map 刷新！');
    process.exit(1);
  }
  console.log(`✅ docs/CODE_MAP.md 与最新代码同步（${md.split('\n').length} 行）`);
} else {
  mkdirSync(resolve(root, 'docs'), { recursive: true });
  writeFileSync(outPath, md, 'utf8');
  console.log(`✅ 已更新 docs/CODE_MAP.md（${md.split('\n').length} 行）`);
}

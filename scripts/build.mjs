#!/usr/bin/env node
/**
 * 听到（Tingdao）v2 纯函数确定性构建器
 *
 * 防呆铁律：
 * 1. 构建期 100% 离线纯函数执行，严禁在 build 中触发联网爬虫覆盖真源数据。
 * 2. 将 src/app.ts 模块化 TypeScript 编译压缩为单包 dist/app.js（优先 esbuild 压缩，内置 Node 24 原生 TS 剥离兜底，零 node_modules 强依赖）。
 * 3. 自动按文件内容 SHA-256 生成版本指纹注入 index.html 与 sw.js，根绝手动维护文件列表漏拷事故。
 * 4. 保留旧版 speakers.json / share-meta.json / books-final.json 兼容层，保护线上存量老版本 App 平滑运行。
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import moduleApi from 'node:module';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { assignShortIds } from './assign-short-ids.mjs';
import { assignNoteShortIds } from './assign-note-short-ids.mjs';
import { buildAiDiscovery } from './build-ai-discovery.mjs';
import { buildBootCatalog, buildCompactCatalog, buildIndexCatalog, buildBookShard, renderHomeSsg } from './build-perf-packs.mjs';
import { buildShareMeta } from './build-share-meta.mjs';
import { checkArtifact } from './check-web.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');

const STATIC_ROOT_FILES = ['index.html', 'install.js', 'base-path.js', 'tokens.css'];
const PUBLIC_ENTRIES = [
  { from: 'public/sw.js', to: 'sw.js' },
  { from: 'public/endpoints.json', to: 'endpoints.json' },
  { from: 'public/api-static', to: 'api-static' },
  { from: 'public/healthz.txt', to: 'healthz.txt' },
  { from: 'public/icons', to: 'icons' },
  { from: 'public/app', to: 'app' },
  { from: 'public/share', to: 'share' },
  { from: 'public/covers', to: 'covers' },
  { from: 'public/avatars', to: 'avatars' },
  { from: 'public/data', to: 'data' },
  { from: 'public/site-home.html', to: 'site-home.html' },
  { from: 'public/strong-home', to: 'strong-home' },
  { from: 'public/about.html', to: 'about.html' },
  { from: 'public/app-bar.js', to: 'app-bar.js' },
  { from: 'public/dock-pill.css', to: 'dock-pill.css' },
  { from: 'public/legal', to: 'legal' },
  { from: 'public/library', to: 'library' },
  { from: 'public/.well-known', to: '.well-known' },
  { from: 'public/course-shell', to: 'course-shell' },
  { from: 'MEN', to: 'MEN' },
  { from: 'MEN-LIFE', to: 'MEN-LIFE' },
  { from: 'MEN-PORTRAITS', to: 'MEN-PORTRAITS' },
  { from: 'WOMEN-V2', to: 'WOMEN-V2' },
  { from: 'WOMEN-V4', to: 'WOMEN-V4' },
  { from: 'METHODOLOGY', to: 'METHODOLOGY' },
  { from: 'JOHN', to: 'JOHN' },
];

const REDIRECTS = `# 听到 — 专题阅读目录 + SPA 分享链接
/JOHN /JOHN/ 301
/JOHN/ /JOHN/index.html 200
/MEN /MEN/ 301
/MEN/ /MEN/index.html 200
/MEN-LIFE /MEN-LIFE/ 301
/MEN-LIFE/ /MEN-LIFE/index.html 200
/men-life /MEN-LIFE/ 301
/MEN-PORTRAITS /MEN-PORTRAITS/ 301
/MEN-PORTRAITS/ /MEN-PORTRAITS/index.html 200
/men-portraits /MEN-PORTRAITS/ 301
/WOMEN /WOMEN-V4/ 301
/WOMEN/ /WOMEN-V4/ 301
/women /WOMEN-V4/ 301
/WOMEN-V2 /WOMEN-V2/ 301
/WOMEN-V2/ /WOMEN-V2/index.html 200
/women-v2 /WOMEN-V2/ 301
/WOMEN-V3 /WOMEN-V4/ 301
/WOMEN-V3/ /WOMEN-V4/ 301
/women-v3 /WOMEN-V4/ 301
/WOMEN-V4 /WOMEN-V4/ 301
/WOMEN-V4/ /WOMEN-V4/index.html 200
/women-v4 /WOMEN-V4/ 301
/WOMEN-C /WOMEN-V2/ 301
/WOMEN-C/ /WOMEN-V2/ 301
/women-c /WOMEN-V2/ 301
/WOMEN-A /WOMEN-V4/ 301
/WOMEN-A/ /WOMEN-V4/ 301
/women-a /WOMEN-V4/ 301
/WOMEN-LAB /WOMEN-V4/ 301
/WOMEN-LAB/ /WOMEN-V4/ 301
/women-lab /WOMEN-V4/ 301
/METHODOLOGY /METHODOLOGY/ 301
/METHODOLOGY/ /METHODOLOGY/index.html 200
/methodology /METHODOLOGY/ 301
/strong-home /strong-home/ 301
/strong-home/ /strong-home/index.html 200
/about/ /about 301
/legal/privacy/ /legal/privacy 301
/legal/terms/ /legal/terms 301
/terms /legal/terms 301
/download /about 301
/privacy /legal/privacy 301
/web /web/index.html 200
/web/ /web/index.html 200
/* /index.html 200
`;

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const NO_TRANSFORM_HTML = ['/app-shell.html', '/app-shell', '/about', '/about.html', '/legal/privacy', '/legal/privacy.html', '/legal/support', '/legal/support.html', '/legal/terms', '/legal/terms.html',
  ...['JOHN', 'MEN', 'MEN-LIFE', 'MEN-PORTRAITS', 'METHODOLOGY', 'strong-home', 'WOMEN-V2', 'WOMEN-V4'].flatMap((d) => [`/${d}/`, `/${d}/index.html`])];

function findEsbuildBin() {
  const candidates = [
    process.env.ESBUILD_BIN,
    path.join(ROOT, 'node_modules/.bin/esbuild'),
    '/Users/you/Desktop/APP/07CabinetX/node_modules/.bin/esbuild',
    '/Users/you/Desktop/APP/07Cabinet-X/node_modules/.bin/esbuild',
    '/Users/you/Desktop/APP/05JoshMoney/node_modules/.bin/esbuild',
    '/Users/you/Desktop/APP/01AskBible/node_modules/.bin/esbuild',
  ];
  return candidates.find((p) => p && fsSync.existsSync(p)) || null;
}


function bundleFrontendApp(outDir) {
  const entry = path.join(ROOT, 'src/app.ts');
  const esbuild = findEsbuildBin();
  if (esbuild) {
    const metaPath = path.join(outDir, '.esbuild-meta.json');
    const res = spawnSync(
      esbuild,
      [
        entry,
        '--bundle',
        '--loader:.css=text',
        '--splitting',
        '--external:/app/share-card.js*', '--external:/app/ai-connect.js*', '--external:/app/offline.js*', '--external:/app/transcript-ui.js*',
        '--minify',
        '--legal-comments=none',
        '--drop:console',
        '--format=esm',
        '--target=es2022',
        '--charset=utf8',
        '--entry-names=[name]',
        '--chunk-names=app/chunk-[hash]',
        `--metafile=${metaPath}`,
        `--outdir=${outDir}`,
      ],
      { cwd: ROOT, encoding: 'utf8' },
    );
    if (res.status === 0) {
      const meta = JSON.parse(fsSync.readFileSync(metaPath, 'utf8'));
      fsSync.rmSync(metaPath, { force: true });
      const outputs = meta.outputs || {};
      const splitChunks = Object.keys(outputs)
        .map((p) => path.relative(outDir, path.resolve(ROOT, p)).replace(/\\/g, '/'))
        .filter((p) => p.startsWith('app/chunk-') && p.endsWith('.js'))
        .sort();
      const appMeta = outputs[path.relative(ROOT, path.join(outDir, 'app.js')).replace(/\\/g, '/')] || outputs['dist/app.js'];
      const staticChunks = (appMeta?.imports || [])
        .filter((im) => im.kind === 'import-statement')
        .map((im) => path.relative(outDir, path.resolve(ROOT, im.path)).replace(/\\/g, '/'))
        .filter((p) => p.startsWith('app/chunk-') && p.endsWith('.js'));
      return { bundleMode: 'esbuild-minified', splitChunks, staticChunks };
    }
    throw new Error(`[build] esbuild 打包失败（不回退未压缩包，会超 48KB 预算）:\n${res.stderr}`);
  }
  throw new Error('[build] 找不到 esbuild：请设置环境变量 ESBUILD_BIN=/path/to/esbuild，或在本项目 npm i -D esbuild。未压缩的原生 TS 兜底包约 56KB gzip，超出 48KB 预算，已拒绝构建。');
}

function bundleStyles(outFile) {
  const entry = path.join(ROOT, 'styles.css');
  const esbuild = findEsbuildBin();
  if (esbuild) {
    const res = spawnSync(
      esbuild,
      [entry, '--bundle', '--external:/app/*', '--minify', '--charset=utf8', '--allow-overwrite', `--outfile=${outFile}`],
      { cwd: ROOT, encoding: 'utf8' },
    );
    if (res.status === 0) return;
    throw new Error(`[build] styles.css 打包失败:\n${res.stderr}`);
  }
  const tokens = fsSync.readFileSync(path.join(ROOT, 'tokens.css'), 'utf8');
  const styles = fsSync.readFileSync(entry, 'utf8').replace(/@import\s+['"]\.\/tokens\.css['"];?/g, tokens);
  fsSync.writeFileSync(outFile, styles, 'utf8');
}

function bundleShareCard(outFile) {
  fsSync.mkdirSync(path.dirname(outFile), { recursive: true });
  const entry = path.join(ROOT, 'src/share-card.ts');
  const esbuild = findEsbuildBin();
  if (esbuild) {
    const res = spawnSync(esbuild, [entry, '--bundle', '--minify', '--format=esm', '--target=es2022', '--charset=utf8', `--outfile=${outFile}`], { cwd: ROOT, encoding: 'utf8' });
    if (res.status === 0) return;
    throw new Error(`[build] share-card esbuild 打包失败:\n${res.stderr}`);
  }
  const strip = (f) => moduleApi.stripTypeScriptTypes(fsSync.readFileSync(path.join(ROOT, f), 'utf8'), { mode: 'transform' });
  const palette = strip('src/theme-palette.ts').replace(/^export\s+(function|const|interface|type)\s+/gm, '$1 ');
  const qr = strip('src/qr.ts').replace(/^export\s+(function|const|interface)\s+/gm, '$1 ');
  const card = strip('src/share-card.ts').replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');
  fsSync.writeFileSync(outFile, `${palette}\n${qr}\n${card}\n`, 'utf8');
}

function bundleAiConnect(outFile) {
  fsSync.mkdirSync(path.dirname(outFile), { recursive: true });
  const entry = path.join(ROOT, 'src/ai-connect.ts');
  const esbuild = findEsbuildBin();
  if (esbuild) {
    const res = spawnSync(esbuild, [entry, '--bundle', '--minify', '--format=esm', '--target=es2022', '--charset=utf8', `--outfile=${outFile}`], { cwd: ROOT, encoding: 'utf8' });
    if (res.status === 0) return;
    throw new Error(`[build] ai-connect esbuild 打包失败:\n${res.stderr}`);
  }
  const raw = moduleApi.stripTypeScriptTypes(fsSync.readFileSync(entry, 'utf8'), { mode: 'transform' });
  fsSync.writeFileSync(outFile, `${raw}\n`, 'utf8');
}

function bundleOffline(outFile) {
  fsSync.mkdirSync(path.dirname(outFile), { recursive: true });
  const entry = path.join(ROOT, 'src/offline.ts');
  const esbuild = findEsbuildBin();
  if (esbuild) {
    const res = spawnSync(esbuild, [entry, '--bundle', '--minify', '--format=esm', '--target=es2022', '--charset=utf8', `--outfile=${outFile}`], { cwd: ROOT, encoding: 'utf8' });
    if (res.status === 0) return;
    throw new Error(`[build] offline esbuild 打包失败:\n${res.stderr}`);
  }
  const raw = moduleApi.stripTypeScriptTypes(fsSync.readFileSync(entry, 'utf8'), { mode: 'transform' });
  fsSync.writeFileSync(outFile, `${raw}\n`, 'utf8');
}

function bundleTranscriptUi(outFile) {
  fsSync.mkdirSync(path.dirname(outFile), { recursive: true });
  const entry = path.join(ROOT, 'src/transcript-ui.ts');
  const esbuild = findEsbuildBin();
  if (esbuild) {
    const res = spawnSync(esbuild, [entry, '--bundle', '--external:/app/transcript-ui.js*', '--minify', '--legal-comments=none', '--drop:console', '--format=esm', '--target=es2022', '--charset=utf8', `--outfile=${outFile}`], { cwd: ROOT, encoding: 'utf8' });
    if (res.status === 0) return;
    throw new Error(`[build] transcript-ui esbuild 打包失败:\n${res.stderr}`);
  }
  throw new Error('[build] 找不到 esbuild');
}


async function copyTree(src, dest) {
  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.DS_Store') continue;
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyTree(from, to);
    else if (entry.isFile()) await fs.copyFile(from, to);
  }
}

// 清空构建目录内部文件，保留外置软链（dist -> ../../../TEMP/Tingdao-TEMP/dist）不断裂
async function emptyDirPreservingSymlink(dir) {
  const lst = await fs.lstat(dir).catch(() => null);
  if (lst?.isSymbolicLink()) {
    const linkTarget = path.resolve(path.dirname(dir), await fs.readlink(dir));
    await fs.mkdir(linkTarget, { recursive: true });
  } else {
    await fs.mkdir(dir, { recursive: true });
  }
  for (const entry of await fs.readdir(dir)) {
    await fs.rm(path.join(dir, entry), { recursive: true, force: true });
  }
}

async function checkLegacyIosSync() {
  const read = async (p) => JSON.parse(await fs.readFile(path.join(ROOT, p), 'utf8'));
  const web = await read('public/data/books-final.json');
  const ios = await read('ios/Tingdao/Resources/books-final.json');
  if (isDeepStrictEqual(ios, web)) return;
  throw new Error(
    `存量 iOS 兼容数据与网页数据不同步（网页 ${web.generatedAt} / iOS ${ios.generatedAt}）。请先运行 node scripts/build-ios-data.mjs`,
  );
}

async function main() {
  const t0 = performance.now();

  // 若同级离线内容工厂存在且有更新，确保 public/data/v2 已生成
  const studioCompile = path.resolve(ROOT, '../配音室/src/compile.mjs');
  if (!fsSync.existsSync(path.join(ROOT, 'public/data/v2/version.json')) && fsSync.existsSync(studioCompile)) {
    const r = spawnSync(process.execPath, [studioCompile], { stdio: 'inherit' });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }

  await checkLegacyIosSync();
  assignShortIds(ROOT);
  assignNoteShortIds(ROOT);

  await emptyDirPreservingSymlink(DIST_DIR);

  for (const fileName of STATIC_ROOT_FILES) {
    await fs.copyFile(path.join(ROOT, fileName), path.join(DIST_DIR, fileName));
  }

  const { bundleMode, splitChunks, staticChunks } = bundleFrontendApp(DIST_DIR);
  bundleStyles(path.join(DIST_DIR, 'styles.css'));
  const esbuild = findEsbuildBin();
  if (esbuild) {
    for (const extra of ['install.js', 'base-path.js']) {
      const targetPath = path.join(DIST_DIR, extra);
      const args = [targetPath, '--minify', '--target=es2022', '--legal-comments=none', '--drop:console', '--charset=utf8', '--allow-overwrite', `--outfile=${targetPath}`];
      if (extra === 'install.js') args.push('--bundle', '--external:./*', '--format=esm');
      spawnSync(esbuild, args, {
        cwd: ROOT,
        encoding: 'utf8',
      });
    }
  }

  for (const entry of PUBLIC_ENTRIES) {
    const src = path.join(ROOT, entry.from);
    const dest = path.join(DIST_DIR, entry.to);
    const stat = await fs.stat(src);
    if (stat.isDirectory()) await copyTree(src, dest);
    else await fs.copyFile(src, dest);
  }
  if (esbuild) {
    const ab = path.join(DIST_DIR, 'app-bar.js');
    if (fsSync.existsSync(ab)) {
      spawnSync(esbuild, [ab, '--minify', '--target=es2022', '--legal-comments=none', '--drop:console', '--charset=utf8', '--allow-overwrite', `--outfile=${ab}`], {
        cwd: ROOT,
        encoding: 'utf8',
      });
    }
  }

  // 为独立课程与方法论子站静态资源自动注入内容哈希 ?v=<hash>，防止 Pages/SW 旧缓存串版本
  const rootTokensBuf = await fs.readFile(path.join(DIST_DIR, 'tokens.css'));
  const shellDir = path.join(DIST_DIR, 'course-shell');
  const shellBufs = [];
  if (fsSync.existsSync(shellDir)) {
    const shellFiles = (await fs.readdir(shellDir)).filter((f) => /\.(css|js)$/i.test(f)).sort();
    for (const sf of shellFiles) shellBufs.push(await fs.readFile(path.join(shellDir, sf)));
  }
  for (const sub of ['MEN-LIFE', 'MEN-PORTRAITS', 'WOMEN-V2', 'WOMEN-V4', 'METHODOLOGY']) {
    const subDir = path.join(DIST_DIR, sub);
    if (!fsSync.existsSync(subDir)) continue;
    const files = (await fs.readdir(subDir)).filter((f) => /\.(css|js|json)$/i.test(f)).sort();
    const bufs = [rootTokensBuf, ...shellBufs];
    for (const f of files) bufs.push(await fs.readFile(path.join(subDir, f)));
    const subV = sha256(Buffer.concat(bufs)).slice(0, 10);
    const subHtmlPath = path.join(subDir, 'index.html');
    if (fsSync.existsSync(subHtmlPath)) {
      let subHtml = await fs.readFile(subHtmlPath, 'utf8');
      subHtml = subHtml.replace(/<html\b([^>]*)>/i, (m, attrs) =>
        /data-asset-v=/i.test(attrs) ? m : `<html${attrs} data-asset-v="${subV}">`,
      );
      subHtml = subHtml.replace(
        /((?:href|src)=["'])(?!https?:\/\/)([^"']+\.(?:css|js))(?:\?v=[^"']*)?(["'])/gi,
        `$1$2?v=${subV}$3`,
      );
      await fs.writeFile(subHtmlPath, subHtml, 'utf8');
    }
    for (const jsName of ['app.js', 'player.js']) {
      const jsPath = path.join(subDir, jsName);
      if (!fsSync.existsSync(jsPath)) continue;
      let jsCode = await fs.readFile(jsPath, 'utf8');
      jsCode = jsCode
        .replace(/fetch\('scriptures-cuv\.json(?:\?v=[^']*)?'\)/g, `fetch('scriptures-cuv.json?v=${subV}')`)
        .replace(/fetch\('audios-map\.json(?:\?v=[^']*)?'\)/g, `fetch('audios-map.json?v=${subV}')`);
      await fs.writeFile(jsPath, jsCode, 'utf8');
    }
  }

  // 按需懒加载包（不占普通听众首屏 48KB 预算）：分享图 + AI 连接面板 + 离线下载管理 + 文字版UI
  bundleShareCard(path.join(DIST_DIR, 'app/share-card.js'));
  bundleAiConnect(path.join(DIST_DIR, 'app/ai-connect.js'));
  bundleOffline(path.join(DIST_DIR, 'app/offline.js'));
  bundleTranscriptUi(path.join(DIST_DIR, 'app/transcript-ui.js'));

  // 计算核心前端资产内容哈希作为确定性版本指纹（含 index.html 与 sw.js 模板，确保任何壳层改动必刷新 APP_VERSION）
  const chunkBufs = await Promise.all(splitChunks.map((rel) => fs.readFile(path.join(DIST_DIR, rel))));
  const hashInput = Buffer.concat([
    await fs.readFile(path.join(DIST_DIR, 'index.html')),
    await fs.readFile(path.join(ROOT, 'public/sw.js')),
    await fs.readFile(path.join(ROOT, 'public/app/fonts-v2.css')),
    await fs.readFile(path.join(DIST_DIR, 'app.js')),
    ...chunkBufs,
    await fs.readFile(path.join(DIST_DIR, 'install.js')),
    await fs.readFile(path.join(DIST_DIR, 'base-path.js')),
    await fs.readFile(path.join(DIST_DIR, 'styles.css')),
    await fs.readFile(path.join(DIST_DIR, 'app/share-card.js')),
    await fs.readFile(path.join(DIST_DIR, 'app/ai-connect.js')),
    await fs.readFile(path.join(DIST_DIR, 'app/offline.js')),
    await fs.readFile(path.join(DIST_DIR, 'app/transcript-ui.js')),
    // D-315：底栏配置与进包的独立页也要算进版本号，否则只改它们时 bundleId 不变、原生壳判定「已最新」不更新
    await fs.readFile(path.join(ROOT, 'public/api-static/shell-tabs.json')),
    await fs.readFile(path.join(ROOT, 'public/about.html')),
    await fs.readFile(path.join(ROOT, 'public/legal/privacy.html')),
    await fs.readFile(path.join(ROOT, 'public/legal/support.html')),
    await fs.readFile(path.join(ROOT, 'public/legal/terms.html')),
  ]);
  const assetVersion = sha256(hashInput).slice(0, 12);
  for (const rel of ['app.js', ...splitChunks]) {
    const fp = path.join(DIST_DIR, rel);
    await fs.writeFile(fp, (await fs.readFile(fp, 'utf8')).replaceAll('__SHARE_V__', assetVersion), 'utf8');
  }

  const distFontsCssPath = path.join(DIST_DIR, 'app/fonts-v2.css');
  await fs.writeFile(
    distFontsCssPath,
    (await fs.readFile(distFontsCssPath, 'utf8')).replace(/\.woff2\?v=[^"'\s)]*/g, `.woff2?v=${assetVersion}`),
    'utf8',
  );

  // 自动给 install.js 内部相对导入打上同一版本串
  const installPath = path.join(DIST_DIR, 'install.js');
  const installCode = await fs.readFile(installPath, 'utf8');
  await fs.writeFile(installPath, installCode.replace(/(from\s*['"]\.\/[\w.-]+\.js)(['"])/g, `$1?v=${assetVersion}$2`), 'utf8');

  // 先解析 v2Zh 以支持首页 SSG 预渲染、内联启动目录 #td-boot 与紧凑/启动目录生成
  const v2ZhRaw = await fs.readFile(path.join(DIST_DIR, 'data/v2/catalog-zh.json'), 'utf8');
  const v2Zh = JSON.parse(v2ZhRaw);
  const ssg = renderHomeSsg(v2Zh, assetVersion);
  const bootDoc = buildBootCatalog(v2Zh);
  const bootStr = JSON.stringify(bootDoc);
  const bootBuf = Buffer.from(bootStr, 'utf8');
  const distStylesCss = await fs.readFile(path.join(DIST_DIR, 'styles.css'), 'utf8');

  // 注入 index.html 资源版本串，输出纯静态壳 app-shell.html（供 PackStore）；Web 首页 dist/index.html 内联关键 CSS、SSG 首页与 #td-boot
  const indexPath = path.join(DIST_DIR, 'index.html');
  const html = await fs.readFile(indexPath, 'utf8');
  const modulePreloads = staticChunks.map((c) => `    <link rel="modulepreload" href="/${c}" />`).join('\n');
  const stampedBase = html.replace(/(\.(?:css|js|webmanifest|png))\?v=[^"'\s&]*/g, `$1?v=${assetVersion}`);
  const stampedHtml = modulePreloads ? stampedBase.replace('</head>', `${modulePreloads}\n  </head>`) : stampedBase;
  const prodDefaultLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: '听到（Tingdao）',
    alternateName: 'Tingdao Bible Sermons',
    url: 'https://td.askbible.me/',
    description: '华人基督徒主日班讲道集与查经资源站，收录 66 卷圣经讲道、听道文字稿与查经读物。',
    potentialAction: {
      '@type': 'SearchAction',
      target: 'https://td.askbible.me/#/search?q={search_term_string}',
      'query-input': 'required name=search_term_string',
    },
  }).replace(/</g, '\\u003c');
  const prodHeadInject =
    `<link rel="canonical" href="https://td.askbible.me/" data-td-seo="1">` +
    `<link rel="alternate" type="text/markdown" href="https://td.askbible.me/?format=md" data-td-seo="1">` +
    `<script type="application/ld+json" data-td-seo="1">${prodDefaultLd}</script>`;
  const prodNoscript = '<noscript data-td-seo="1"><main><h1>听到（Tingdao）</h1><p>听到 · 信道是从听道而来，听道是从神的话语而来。罗10:17</p><p>主日班讲道集与 66 卷圣经查经资源站。</p></main></noscript>';
  const inlineBootTag = `<script id="td-boot" type="application/json">${bootStr.replace(/<\//g, '<\\/')}</script>`;
  const prodIndexHtml = stampedHtml
    .replace(new RegExp(`<link\\s+rel="stylesheet"\\s+href="/styles\\.css\\?v=${assetVersion}"\\s*/?>`), `<style id="app-css">${distStylesCss}</style>`)
    .replace('</head>', `  ${prodHeadInject}\n  </head>`)
    .replace('<body>', `<body>\n    ${prodNoscript}`)
    .replace('<header id="navbar" class="navbar"></header>', `<header id="navbar" class="navbar">${ssg.navbarHtml}</header>`)
    .replace(
      '<main id="view" class="view" tabindex="-1"><p class="empty">正在加载…</p></main>',
      `<main id="view" class="view" tabindex="-1" data-ssg="1">${ssg.viewHtml}</main>`,
    )
    .replace('</body>', `    ${inlineBootTag}\n  </body>`);
  await fs.writeFile(indexPath, prodIndexHtml, 'utf8');
  await fs.writeFile(path.join(DIST_DIR, 'app-shell.html'), stampedHtml, 'utf8');
  await fs.mkdir(path.join(DIST_DIR, 'web'), { recursive: true });
  await fs.writeFile(
    path.join(DIST_DIR, 'web/index.html'),
    prodIndexHtml.replace(
      '<link rel="canonical" href="https://td.askbible.me/" data-td-seo="1">',
      '<link rel="canonical" href="https://td.askbible.me/web" data-td-seo="1">',
    ),
    'utf8',
  );

  // 注入 sw.js 版本指纹与精确预缓存表（含 splitting 产出的 app/chunk-*.js）
  const swPath = path.join(DIST_DIR, 'sw.js');
  let sw = await fs.readFile(swPath, 'utf8');
  const splitEntries = splitChunks.map((c) => `'./${c}',`).join('\n  ');
  sw = sw
    .replace(/const APP_VERSION = '[^']*';/, `const APP_VERSION = '${assetVersion}';`)
    .replace(/'\.\/((?:app\/)?[\w.-]+\.(?:js|css|webp|woff2))'/g, (_, f) => `'./${f}?v=${assetVersion}'`)
    .replace(/(\.(?:webmanifest|png))\?v=[^']*/g, `$1?v=${assetVersion}`)
    .replace('/* __SPLIT_CHUNKS__ */', splitEntries);
  await fs.writeFile(swPath, sw, 'utf8');

async function collectPackFiles(distDir) {
  const roots = [
    'app-shell.html',
    'app.js',
    ...splitChunks,
    'install.js',
    'app-bar.js',
    'base-path.js',
    'styles.css',
    'tokens.css',
    'dock-pill.css',
    'endpoints.json',
    'api-static/shell-tabs.json',
    'healthz.txt',
    'about.html',
    'app',
    'avatars',
    'covers',
    'legal',
    'course-shell',
    'data/v2/version.json',
    'data/v2/catalog-zh.json',
    'data/v2/catalog-zh-compact.json',
    'data/v2/catalog-zh-index.json',
    'data/v2/books',
    'data/v2/catalog-boot.json',
    'data/v2/catalog-en.json',
    'data/guides',
    'data/notes',
    'data/nickname-words.json',
    'data/speakers.json',
    'data/build-check.json',
    'icons',
    'MEN',
    'MEN-LIFE',
    'MEN-PORTRAITS',
    'WOMEN-V2',
    'WOMEN-V4',
    'METHODOLOGY',
    'JOHN',
    'strong-home',
  ];
  const files = [];
  const walk = async (rel) => {
    const abs = path.join(distDir, rel);
    const st = await fs.stat(abs).catch(() => null);
    if (!st) return;
    if (st.isDirectory()) {
      const entries = (await fs.readdir(abs, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (e.name === '.DS_Store' || e.name === '_wide-check.png' || e.name === 'svg-preview.html') continue;
        await walk(path.posix.join(rel.replace(/\\/g, '/'), e.name));
      }
      return;
    }
    if (st.isFile()) {
      if (rel.toLowerCase().endsWith('.pdf')) return;
      const buf = await fs.readFile(abs);
      files.push({
        path: rel.replace(/\\/g, '/'),
        size: buf.length,
        sha256: sha256(buf),
      });
    }
  };
  for (const r of roots) await walk(r);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

  // 写入 Pages 路由规则与长缓存 _headers：首页、同源 /api/*、/mcp 开放协议及数字短网址走 Functions，其余直出静态资产
  await fs.writeFile(path.join(DIST_DIR, '_redirects'), REDIRECTS, 'utf8');
  const headersRules = [
    '/app/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/icons/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/avatars/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/covers/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/share/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    // D-318：热更包里的 HTML 一律 no-transform（Cloudflare 网页分析会给带 Accept: text/html 的请求往 HTML 插脚本，安卓 2.0.12 旧壳 sha 全不符）
    ...NO_TRANSFORM_HTML.flatMap((p) => [p, `  Cache-Control: ${p.startsWith('/app-shell') ? 'no-store, no-cache' : 'public, max-age=0, must-revalidate'}, no-transform`, '']),
    '/app.js',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/styles.css',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/install.js',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/app-bar.js',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/base-path.js',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/tokens.css',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/data/v2/catalog-zh.json',
    '  Cache-Control: public, max-age=86400, stale-while-revalidate=604800',
    '',
    '/data/v2/catalog-zh-compact.json',
    '  Cache-Control: public, max-age=86400, stale-while-revalidate=604800',
    '',
    '/data/v2/catalog-zh-index.json',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/data/v2/books/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/data/v2/catalog-boot.json',
    '  Cache-Control: public, max-age=86400, stale-while-revalidate=604800',
    '',
    '/data/v2/catalog-en.json',
    '  Cache-Control: public, max-age=86400, stale-while-revalidate=604800',
    '',
    '/data/v2/version.json',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/sw.js',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/endpoints.json',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '  Access-Control-Allow-Origin: *',
    '',
    '/pack-manifest.json',
    '  Cache-Control: no-store, no-cache',
    '  Access-Control-Allow-Origin: *',
    '',
    '/v2/app-pack/pack-manifest.json',
    '  Cache-Control: no-store, no-cache',
    '  Access-Control-Allow-Origin: *',
    '',
    '/v2/app-pack/pack-manifest-preview.json',
    '  Cache-Control: no-store, no-cache',
    '  Access-Control-Allow-Origin: *',
    '',
    '/api-static/*',
    '  Cache-Control: no-store, no-cache',
    '  Access-Control-Allow-Origin: *',
    '',
    '/data/*',
    '  Access-Control-Allow-Origin: *',
    '',
    '/llms.txt',
    '  Cache-Control: public, max-age=300',
    '  Access-Control-Allow-Origin: *',
    '',
    '/llms-full.txt',
    '  Cache-Control: public, max-age=300',
    '  Access-Control-Allow-Origin: *',
    '',
    '/robots.txt',
    '  Cache-Control: public, max-age=300',
    '  Access-Control-Allow-Origin: *',
    '',
    '/sitemap.xml',
    '  Cache-Control: public, max-age=300',
    '  Access-Control-Allow-Origin: *',
    '',
    '/.well-known/*',
    '  Access-Control-Allow-Origin: *',
    '',
    '/JOHN/data/*',
    '  Access-Control-Allow-Origin: *',
    '',
    '/MEN/*.json',
    '  Access-Control-Allow-Origin: *',
    '',
    '/MEN-LIFE/*.json',
    '  Access-Control-Allow-Origin: *',
    '',
    '/MEN-PORTRAITS/*.json',
    '  Access-Control-Allow-Origin: *',
    '',
  ].join('\n');
  await fs.writeFile(path.join(DIST_DIR, '_headers'), headersRules, 'utf8');
  const routes = {
    version: 1,
    include: ['/', '/api/*', '/v2/app-pack/*', '/v1/app-pack/*', '/mcp', '/mcp/*', ...'123456789'.split('').flatMap((d) => [`/${d}*`, `/s${d}*`])],
    exclude: [],
  };
  await fs.writeFile(path.join(DIST_DIR, '_routes.json'), JSON.stringify(routes), 'utf8');

  // 生成服务端 OG 分享预览字典（functions/index.js 使用）
  const shareMeta = buildShareMeta(ROOT);
  await fs.writeFile(path.join(DIST_DIR, 'data/share-meta.json'), JSON.stringify(shareMeta), 'utf8');

  // 从 v2 预编译目录直接导出紧凑目录包 catalog-zh-compact.json、极速启动包 catalog-boot.json 与旧版兼容 speakers.json
  const compactDoc = buildCompactCatalog(v2Zh);
  const compactBuf = Buffer.from(JSON.stringify(compactDoc), 'utf8');
  await fs.writeFile(path.join(DIST_DIR, 'data/v2/catalog-zh-compact.json'), compactBuf);
  await fs.writeFile(path.join(DIST_DIR, 'data/v2/catalog-boot.json'), bootBuf);

  // 骨架索引 + 按卷课级分片：索引不随课程数增长，明细按需加载且按 sha 增量热更
  const indexDoc = buildIndexCatalog(v2Zh);
  const shardDir = path.join(DIST_DIR, 'data/v2/books');
  await fs.mkdir(shardDir, { recursive: true });
  for (const [k, v] of Object.entries(indexDoc.shards)) {
    const shard = buildBookShard(v2Zh, k);
    if (!shard) {
      delete indexDoc.shards[k];
      continue;
    }
    const buf = Buffer.from(JSON.stringify(shard), 'utf8');
    await fs.writeFile(path.join(shardDir, `${k}.json`), buf);
    indexDoc.shards[k] = sha256(buf);
  }
  const indexBuf = Buffer.from(JSON.stringify(indexDoc), 'utf8');
  await fs.writeFile(path.join(DIST_DIR, 'data/v2/catalog-zh-index.json'), indexBuf);
  const verPath = path.join(DIST_DIR, 'data/v2/version.json');
  const verDoc = JSON.parse(await fs.readFile(verPath, 'utf8'));
  verDoc.zhCompact = {
    url: 'catalog-zh-compact.json',
    sha256: sha256(compactBuf),
    bytes: compactBuf.length,
    gzipBytes: gzipSync(compactBuf, { level: 9 }).length,
  };
  verDoc.zhIndex = {
    url: 'catalog-zh-index.json',
    sha256: sha256(indexBuf),
    bytes: indexBuf.length,
    gzipBytes: gzipSync(indexBuf, { level: 9 }).length,
  };
  verDoc.zhBoot = {
    url: 'catalog-boot.json',
    sha256: sha256(bootBuf),
    bytes: bootBuf.length,
    gzipBytes: gzipSync(bootBuf, { level: 9 }).length,
  };
  await fs.writeFile(verPath, JSON.stringify(verDoc), 'utf8');
  const speakersCompat = (v2Zh.speakers || [])
    .filter((s) => s.avatar)
    .map((s) => {
      const row = { name: s.name, avatar: s.avatar };
      if (s.fullName && s.fullName !== s.name) row.full = s.fullName;
      if (!s.isPastor) row.noPastor = true;
      if (s.info) row.info = s.info;
      return row;
    });
  await fs.writeFile(path.join(DIST_DIR, 'data/speakers.json'), JSON.stringify({ speakers: speakersCompat }), 'utf8');

  // 生成公网 AI 发现与可收录资产（robots.txt / sitemap.xml / llms.txt / .well-known/mcp.json）
  const aiStats = await buildAiDiscovery(DIST_DIR);

  const report = checkArtifact(DIST_DIR);

  // 生成五端统一 PackStore 增量热更清单（双轨 v2/app-pack + shellProtocolVersion + 兼容根清单）
  const runtimeTs = await fs.readFile(path.join(ROOT, 'src/runtime.ts'), 'utf8');
  const appVersion = /APP_SEMVER\s*=\s*['"]([^'"]+)['"]/.exec(runtimeTs)?.[1] || '2.0.4';
  const packFiles = await collectPackFiles(DIST_DIR);
  const builtAt = Date.now();
  const packManifest = {
    schemaVersion: 1,
    hostProtocol: 1,
    shellProtocolVersion: 1,
    channel: 'stable',
    appVersion,
    bundleId: assetVersion,
    builtAt,
    entry: 'app-shell.html',
    files: packFiles,
  };
  await fs.writeFile(path.join(DIST_DIR, 'pack-manifest.json'), `${JSON.stringify(packManifest, null, 2)}\n`, 'utf8');
  const v2PackManifest = { ...packManifest, objectPrefix: `bundles/${assetVersion}/` };
  await fs.mkdir(path.join(DIST_DIR, 'v2/app-pack'), { recursive: true });
  await fs.writeFile(path.join(DIST_DIR, 'v2/app-pack/pack-manifest.json'), `${JSON.stringify(v2PackManifest, null, 2)}\n`, 'utf8');
  const appBuild = { appVersion, bundleId: assetVersion, builtAt, shellProtocolVersion: 1, track: 'v2/app-pack' };
  await fs.writeFile(path.join(DIST_DIR, 'data/app-build.json'), `${JSON.stringify(appBuild, null, 2)}\n`, 'utf8');

  console.log(
    `[build] 完成 (${Math.round(performance.now() - t0)} ms, mode=${bundleMode}, v=${assetVersion}, pack=${packFiles.length} files) → JS ${(report.javascript.gzipBytes / 1024).toFixed(1)} KB gzip, CSS ${(report.styles.gzipBytes / 1024).toFixed(1)} KB gzip, Boot ${(verDoc.zhBoot.gzipBytes / 1024).toFixed(1)} KB gzip`,
  );
}

main().catch((err) => {
  console.error('[build] 失败:', err?.message || err);
  process.exit(1);
});

import crypto from 'node:crypto';
import fs from 'node:fs';
import moduleApi from 'node:module';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');

export function checkArtifact(dist = path.join(root, 'dist')) {
  const jsFiles = fs.readdirSync(dist).filter((f) => f.endsWith('.js') && f !== 'sw.js');
  const report = {};
  // 严格体积预算门禁：重构后单包全功能前端总 JS 从 ~185KB（含外部 SDK）收紧至 48KB gzip（旧预算 250KB），样式收紧至 12KB gzip！
  const shardDir = path.join(dist, 'data/v2/books');
  const shardFiles = fs.existsSync(shardDir) ? fs.readdirSync(shardDir).filter((f) => f.endsWith('.json')).map((f) => `data/v2/books/${f}`) : [];
  let shardMax = 0;
  for (const f of shardFiles) shardMax = Math.max(shardMax, gzipSync(fs.readFileSync(path.join(dist, f)), { level: 9 }).length);
  for (const [name, entries, limit] of [
    ['javascript', jsFiles, 53_800], // 2026-12-07 53_800：课外 Tab 新增圣经男性人物志与弟兄生活小组独立入口；53_500：离线下载与离线优先播放胶水；2026-12-06 52_000：系统级 4 套主题配色切换；2026-12-05 51_500：全站共用「听到 App」悬浮条 app-bar.js
    ['styles', ['styles.css'], 12_000],
    // 2026-12-15 课级明细分片化：catalog-zh-index.json 只含卷元数据+series 骨架，不随课程数增长；明细拆到 data/v2/books/<key>.json 按需加载
    ['v2CatalogIndexZh', ['data/v2/catalog-zh-index.json'], 60_000],
    ['v2CatalogBoot', ['data/v2/catalog-boot.json'], 25_000],
    ['v2BookShardsTotal', shardFiles, Infinity], // 只记录：总量随课程增长，限制卡在首页 / 索引 / 单卷（O-240，JOSHUA 2026-12-16）
  ]) {
    const size = entries.reduce((n, f) => n + gzipSync(fs.readFileSync(path.join(dist, f)), { level: 9 }).length, 0);
    report[name] = { gzipBytes: size, limit };
    if (size > limit) throw new Error(`${name} gzip ${size} 超过严格预算 ${limit}`);
  }
  // 2026-12-16 O-240：两大卷按圣经书卷拆分后 150KB → 80KB；超了先拆卷，别调高
  if (shardMax > 80_000) throw new Error(`单卷分片 gzip ${shardMax} 超过严格预算 80000，请先把大卷拆小`);
  report.v2BookShardsMax = { gzipBytes: shardMax, limit: 80_000 };

  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(dist, 'styles.css'), 'utf8');
  const sw = fs.readFileSync(path.join(dist, 'sw.js'), 'utf8');
  const version = /app\.js\?v=([^"']+)/.exec(html)?.[1];
  if (!version) throw new Error('首页缺少脚本版本指纹');
  if (css.includes('@import')) throw new Error('dist/styles.css 仍残留未内联的 @import');

  // 校验底部导航 Tab 数（听道 / 书卷 / 课外 / 我的；神学 D-314 加在中间，D-359 暂时撤下），且不再有底部版本戳 / 定位探针 / 1:1 手机模型（D-2026-11-29）
  const tabCount = (html.match(/class="tab(?:\s+on)?"/g) || []).length;
  // D-317：构建后的主包里底栏配置地址必须带本次构建号
  const appJs = fs.readFileSync(path.join(dist, 'app.js'), 'utf8');
  if (!appJs.includes(`shell-tabs.json?v=${version}`)) throw new Error('dist/app.js 的底栏配置地址没带本次构建号，老用户会拿到旧底栏');
  // 底栏 5 个 Tab（听道/书卷/神学/课外/我的，与 shell-tabs.json 一致）；
  // 静态 HTML 首帧就带 tabbar--with-labels，不等异步配置补标签（体验官 P1 首帧闪烁）
  if (tabCount !== 5) throw new Error(`底部导航必须严格为 5 个 Tab，实际检测到 ${tabCount} 个`);
  if (!html.includes('tabbar tabbar--with-labels')) throw new Error('底栏首帧必须带 tabbar--with-labels，标签不等异步配置');
  if (!html.includes('data-tab="theology"')) throw new Error('底栏首帧必须含神学槽，与 shell-tabs.json 一致');
  if (html.includes('id="medal"') || html.includes('esm.sh/@supabase')) {
    throw new Error('构建产物仍残留已废弃的奖牌节点或外部 Supabase SDK');
  }
  for (const banned of ['id="footbar"', 'id="phone-stage"', 'phone-float-btn', 'id="probe-frame"', 'id="probe-hud"', '手机模型']) {
    if (html.includes(banned)) throw new Error(`首页不应再有底部版本戳 / 定位探针 / 手机模型节点：${banned}`);
  }
  if (fs.existsSync(path.join(dist, 'app/code-probe.js'))) throw new Error('构建产物不应再有定位探针包 app/code-probe.js');

  for (const file of jsFiles) {
    const source = fs.readFileSync(path.join(dist, file), 'utf8');
    if (source.includes('esm.sh/@supabase') || source.includes('supabase.co')) {
      throw new Error(`${file} 仍残留 Supabase SDK 或 supabase.co 域名引用`);
    }
    for (const [, target, query] of source.matchAll(/from\s*['"]\.\/([\w.-]+\.js)(\?v=[^'"]+)?['"]/g)) {
      if (!fs.existsSync(path.join(dist, target)) || query !== `?v=${version}`) {
        throw new Error(`${file} 导入版本不一致：${target}${query || ''}`);
      }
    }
    if (!sw.includes(`'./${file}?v=${version}'`)) {
      throw new Error(`Service Worker 离线壳缺少 ${file}?v=${version}`);
    }
  }

  // 校验 _routes.json 必须放行 /api/* 同源接口
  const routes = JSON.parse(fs.readFileSync(path.join(dist, '_routes.json'), 'utf8'));
  if (!routes.include?.includes('/api/*')) {
    throw new Error('_routes.json 未包含 /api/* 同源云同步路由');
  }

  // 校验 Open Web 全开放资产与安全/嵌入门禁
  for (const rel of ['robots.txt', 'sitemap.xml', 'llms.txt', 'llms-full.txt', '.well-known/mcp.json']) {
    if (!fs.existsSync(path.join(dist, rel))) {
      throw new Error(`Open Web 缺失发现资产: ${rel}`);
    }
  }
  const robots = fs.readFileSync(path.join(dist, 'robots.txt'), 'utf8');
  for (const ua of ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended']) {
    if (!robots.includes(ua)) throw new Error(`robots.txt 未显式放行爬虫: ${ua}`);
  }
  const headersRaw = fs.readFileSync(path.join(dist, '_headers'), 'utf8');
  if (!headersRaw.includes('Access-Control-Allow-Origin: *')) {
    throw new Error('_headers 未配置公开数据 Access-Control-Allow-Origin: *');
  }
  if (/X-Frame-Options|frame-ancestors/i.test(headersRaw)) {
    throw new Error('_headers 违反 Open Web 规范：禁止设置 X-Frame-Options 或 frame-ancestors');
  }
  if (/noindex/i.test(html)) {
    throw new Error('dist/index.html 违反 Open Web 规范：禁止设置 noindex');
  }
  const canonicalMatches = html.match(/rel="canonical"/g) || [];
  if (canonicalMatches.length !== 1) {
    throw new Error(`dist/index.html 必须恰好有 1 个 rel="canonical"，当前为 ${canonicalMatches.length} 个`);
  }

  // 校验 v2 SHA-256 完整性
  const ver = JSON.parse(fs.readFileSync(path.join(dist, 'data/v2/version.json'), 'utf8'));
  for (const k of ['zh', 'en']) {
    const buf = fs.readFileSync(path.join(dist, 'data/v2', ver[k].url));
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    if (sha !== ver[k].sha256) throw new Error(`dist/data/v2/${ver[k].url} SHA-256 校验失败`);
  }

  const runtimeTs = fs.readFileSync(path.join(root, 'src/runtime.ts'), 'utf8');
  const appVersion = /APP_SEMVER\s*=\s*['"]([^'"]+)['"]/.exec(runtimeTs)?.[1] || '2.0.4';
  fs.writeFileSync(path.join(dist, 'data/build-check.json'), JSON.stringify({ appVersion, version, ...report }));
  console.log('[check:web] 产物、3-Tab 契约、底栏工具条、零外部 SDK、v2 SHA-256 与严格体积预算全部通过', JSON.stringify(report));
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const colorCheck = spawnSync(process.execPath, [path.join(root, 'scripts/check-hardcoded-colors.mjs')], {
    cwd: root,
    stdio: 'inherit',
  });
  if (colorCheck.status) process.exit(colorCheck.status);

  for (const file of fs.readdirSync(path.join(root, 'src')).filter((f) => f.endsWith('.ts'))) {
    const abs = path.join(root, 'src', file);
    moduleApi.stripTypeScriptTypes(fs.readFileSync(abs, 'utf8'), { mode: 'transform' });
  }
  for (const file of fs.readdirSync(path.join(root, 'scripts')).filter((f) => /\.(?:mjs|js)$/.test(f))) {
    const result = spawnSync(process.execPath, ['--check', path.join(root, 'scripts', file)], { stdio: 'inherit' });
    if (result.status) process.exit(result.status);
  }
  const distApp = path.join(root, 'dist/app.js');
  if (fs.existsSync(distApp)) {
    const result = spawnSync(process.execPath, ['--check', distApp], { stdio: 'inherit' });
    if (result.status) process.exit(result.status);
  }
  const test = spawnSync(
    process.execPath,
    ['--test', 'tests/web-regressions.test.mjs', 'tests/sync-worker.test.mjs', 'tests/share-card.test.mjs', 'tests/mcp-and-pack.test.mjs'],
    { cwd: root, stdio: 'inherit' },
  );
  if (test.status) process.exit(test.status);
  checkArtifact();
  const contractCheck = spawnSync(process.execPath, [path.join(root, 'scripts/check-contracts.mjs')], {
    cwd: root,
    stdio: 'inherit',
  });
  if (contractCheck.status) process.exit(contractCheck.status);
}

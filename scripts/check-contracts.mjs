#!/usr/bin/env node
/**
 * 听到（Tingdao）五端终极不死壳与跨端契约门禁
 *
 * 1. dist/pack-manifest.json & dist/v2/app-pack/pack-manifest.json & dist/data/app-build.json 完整性与 SHA-256 校验
 * 2. public/api-static/shell-tabs.json 1-7 中性槽位软配置校验
 * 3. 双轨物理隔离（v2/app-pack + v1/app-pack 404 冻结 + --unlock-legacy-v1 硬锁）
 * 4. Web ↔ iOS (A1 零业务 UI 壳) ↔ Android ↔ macOS ↔ Windows 双向不死壳契约锁死
 * 5. Universal Links / App Links / 共享 Keychain 校验
 * 6. Remote MCP (/mcp) + Local MCP (stdio) + 两阶段隔离表 (mcp_proposals) 契约锁死
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const errors = [];

function assert(cond, msg) {
  if (!cond) errors.push(msg);
}

function readText(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) {
    errors.push(`缺失契约文件: ${rel}`);
    return '';
  }
  return fs.readFileSync(abs, 'utf8');
}

function verifyManifestFile(absPath, label, requireObjectPrefix = false) {
  if (!fs.existsSync(absPath)) {
    errors.push(`缺失构建清单: ${label}`);
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(absPath, 'utf8'));
  assert(manifest.schemaVersion === 1, `${label} schemaVersion 必须为 1`);
  assert(manifest.hostProtocol === 1, `${label} hostProtocol 必须为 1`);
  assert(manifest.shellProtocolVersion === 1, `${label} shellProtocolVersion 必须为 1`);
  assert(typeof manifest.bundleId === 'string' && manifest.bundleId.length >= 6, `${label} 缺少有效 bundleId`);
  if (requireObjectPrefix) {
    assert(manifest.objectPrefix === `bundles/${manifest.bundleId}/`, `${label} objectPrefix 必须为 bundles/<bundleId>/`);
  }
  assert(Array.isArray(manifest.files) && manifest.files.length >= 10, `${label} 文件清单过少`);

  const filePaths = new Set();
  for (const item of manifest.files || []) {
    filePaths.add(item.path);
    const abs = path.join(DIST, item.path);
    if (!fs.existsSync(abs)) {
      errors.push(`${label} 引用文件不存在: ${item.path}`);
      continue;
    }
    const buf = fs.readFileSync(abs);
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    if (buf.length !== item.size || sha !== item.sha256) {
      errors.push(`${label} 校验不一致: ${item.path}`);
    }
  }
  for (const must of [
    'app-shell.html',
    'app.js',
    'install.js',
    'styles.css',
    'about.html',
    'api-static/shell-tabs.json',
    'data/v2/catalog-zh.json',
    'data/v2/catalog-boot.json',
    'course-shell/course-player.js',
    'MEN/index.html',
    'MEN-LIFE/index.html',
    'JOHN/index.html',
    'strong-home/index.html',
  ]) {
    assert(filePaths.has(must), `${label} 缺少核心离线文件: ${must}`);
  }
}

// 1. 校验构建清单（若 dist 已构建）
if (fs.existsSync(path.join(DIST, 'pack-manifest.json'))) {
  verifyManifestFile(path.join(DIST, 'pack-manifest.json'), 'dist/pack-manifest.json', false);
  verifyManifestFile(path.join(DIST, 'v2/app-pack/pack-manifest.json'), 'dist/v2/app-pack/pack-manifest.json', true);

  const appBuildPath = path.join(DIST, 'data/app-build.json');
  assert(fs.existsSync(appBuildPath), '缺失 dist/data/app-build.json');
  if (fs.existsSync(appBuildPath)) {
    const ab = JSON.parse(fs.readFileSync(appBuildPath, 'utf8'));
    assert(ab.shellProtocolVersion === 1 && ab.track === 'v2/app-pack' && Boolean(ab.bundleId), 'dist/data/app-build.json 字段不完整');
  }

  const routes = JSON.parse(fs.readFileSync(path.join(DIST, '_routes.json'), 'utf8'));
  for (const mustRoute of ['/api/*', '/v2/app-pack/*', '/v1/app-pack/*', '/mcp']) {
    assert(routes.include?.includes(mustRoute), `_routes.json 缺少 ${mustRoute}`);
  }
}

// 2. 校验中性 1-7 槽位软配置 shell-tabs.json
const shellTabsRaw = readText('public/api-static/shell-tabs.json');
if (shellTabsRaw) {
  const tabs = JSON.parse(shellTabsRaw);
  assert(tabs.schemaVersion === 1, 'shell-tabs.json schemaVersion 必须为 1');
  assert(Array.isArray(tabs.slots) && tabs.slots.length >= 1 && tabs.slots.length <= 7, 'shell-tabs.json slots 必须为 1-7 项');
  const ids = new Set();
  for (const slot of tabs.slots || []) {
    assert(typeof slot.id === 'string' && !ids.has(slot.id), `shell-tabs.json 槽位 id 重复或非法: ${slot.id}`);
    ids.add(slot.id);
    assert(typeof slot.iconSvgPath === 'string' && slot.iconSvgPath.length > 5, `shell-tabs.json 槽位缺少 iconSvgPath: ${slot.id}`);
    assert(typeof slot.route === 'string' && (slot.route.startsWith('#/') || slot.route.startsWith('/') || slot.route.startsWith('https://')), `shell-tabs.json 槽位 route 非法: ${slot.id}`);
  }
}

// 3. 校验双轨物理隔离与发布硬锁
const fnV2 = readText('functions/v2/app-pack/[[path]].js');
const fnV1 = readText('functions/v1/app-pack/[[path]].js');
const fnAppBuild = readText('functions/api/app-build.js');
const pubPack = readText('scripts/publish-pack.mjs');
for (const sym of ['pack-manifest.json', 'pack-manifest-preview.json', 'no-store, no-cache', 'bundles/']) {
  assert(fnV2.includes(sym), `functions/v2/app-pack/[[path]].js 缺少符号: ${sym}`);
}
assert(fnV1.includes('404') && fnV1.includes('legacy_v1_frozen'), 'functions/v1/app-pack/[[path]].js 必须返回 404 legacy_v1_frozen');
assert(fnAppBuild.includes('app-build.json') && fnAppBuild.includes('no-store'), 'functions/api/app-build.js 缺少契约');
for (const sym of ['--unlock-legacy-v1', '--promote-preview', 'pack-manifest-preview.json', 'v2/app-pack/']) {
  assert(pubPack.includes(sym), `scripts/publish-pack.mjs 缺少契约符号: ${sym}`);
}

// 4. 五端终极不死壳桥接与看门狗契约
const installJs = readText('install.js');
const nativeBridge = readText('src/native-bridge.ts');
const bootGuard = readText('src/boot-guard.ts');
const shellTabsTs = readText('src/shell-tabs.ts');
const endpointsTs = readText('src/endpoints.ts');
for (const sym of ['__TINGDAO_NATIVE__', 'tingdao:pack-update', 'pack-manifest.json', 'checkPackUpdate']) {
  assert(installJs.includes(sym), `install.js 缺少跨端热更契约符号: ${sym}`);
}
for (const sym of ['notifyBootHealthy', 'notifyBootFailed', 'getPackChannel', 'setPackChannel', 'getNativeSession', 'setNativeSession']) {
  assert(nativeBridge.includes(sym), `src/native-bridge.ts 缺少契约符号: ${sym}`);
}
for (const sym of ['installBootGuard', 'markBootHealthy', 'handleRuntimeFailure', 'MAX_AUTO_RELOADS']) {
  assert(bootGuard.includes(sym), `src/boot-guard.ts 缺少自愈契约符号: ${sym}`);
}
assert(shellTabsTs.includes('validateShellTabs') && shellTabsTs.includes('/api-static/shell-tabs.json'), 'src/shell-tabs.ts 缺少软配置校验');
// D-317 老用户升级：底栏配置请求必须带构建号（绕过旧 SW 缓存），新 SW 对 /api-static/ 必须网络优先
assert(shellTabsTs.includes("/api-static/shell-tabs.json?v=__SHARE_V__"), 'src/shell-tabs.ts 取底栏配置必须带 ?v=__SHARE_V__（否则老用户旧 Service Worker 会返回旧底栏）');
assert(/pathname\.includes\('\/api-static\/'\)[\s\S]{0,200}fetch\(request/.test(readText('public/sw.js')), 'public/sw.js 对 /api-static/ 必须网络优先');
assert(endpointsTs.includes("location.protocol !== 'http:'"), 'src/endpoints.ts 必须适配自定义 scheme');

// Apple 共用 TingdaoPackStore + iOS A1 壳 + macOS 壳
const applePack = readText('ios/TingdaoPackStore/Sources/TingdaoPackStore/PackStore.swift');
const iosScheme = readText('ios/Tingdao/Shell/TingdaoSchemeHandler.swift');
const iosWebView = readText('ios/Tingdao/Shell/AppPackWebView.swift');
const iosApp = readText('ios/Tingdao/App/TingdaoApp.swift');
const macMain = readText('desktop/macos/Sources/TingdaoMac/main.swift');

for (const sym of ['supportedShellProtocol', 'promoteStagedIfReady', 'beginBootAttempt', 'markBootHealthy', 'rollbackUnhealthyActiveBundle', 'recordWebProcessCrash', 'sanitizeDeepLinkRoute', 'loadShellTabsConfig']) {
  assert(applePack.includes(sym), `TingdaoPackStore PackStore.swift 缺少契约符号: ${sym}`);
}
assert(iosScheme.includes('no-store, no-cache') && iosScheme.includes('tingdao-pack'), 'TingdaoSchemeHandler.swift 缺少无缓存契约');
for (const sym of ['data-pure-web-shell', '__TINGDAO_NATIVE__', 'bootHealthy', 'bootFailed', 'watchdogTimer', 'recordWebProcessCrash', '__TINGDAO_IS_PLAYING__', 'tingdao-pack://app/app-shell.html', 'runJavaScriptConfirmPanelWithMessage', 'shareImage', 'interruptionNotification', 'capabilities']) {
  assert(iosWebView.includes(sym), `iOS AppPackWebView.swift 缺少 A1 不死壳契约符号: ${sym}`);
}
assert(readText('ios/project.yml').includes('NSPhotoLibraryAddUsageDescription'), 'ios/project.yml 缺少相册保存权限声明');
assert(iosApp.includes('AppPackWebView') && !iosApp.includes('NavigationStack'), 'iOS TingdaoApp.swift 必须是 A1 零业务 UI 壳');
for (const sym of ['TingdaoPackStore', 'no-store, no-cache', 'bootHealthy', 'bootFailed', 'promoteStagedIfReady', 'recordWebProcessCrash', 'runJavaScriptConfirmPanelWithMessage', 'shareImage', 'capabilities']) {
  assert(macMain.includes(sym), `macOS main.swift 缺少不死壳契约符号: ${sym}`);
}

// Android 不死壳 + Windows 壳
const androidRules = readText('android/app/src/main/java/app/joshlabs/tingdao/PackStoreRules.kt');
const androidPack = readText('android/app/src/main/java/app/joshlabs/tingdao/PackStore.kt');
const androidMain = readText('android/app/src/main/java/app/joshlabs/tingdao/MainActivity.kt');
const winMain = readText('desktop/windows/src/main.rs');

for (const sym of ['SUPPORTED_SHELL_PROTOCOL', 'evaluateManifest', 'sanitizeDeepLinkRoute', 'isValidShellTabsJson']) {
  assert(androidRules.includes(sym), `Android PackStoreRules.kt 缺少契约符号: ${sym}`);
}
for (const sym of ['no-store, no-cache', 'promoteStagedIfReady', 'beginBootAttempt', 'markBootHealthy', 'rollbackUnhealthyActiveBundle', 'recordRenderCrash']) {
  assert(androidPack.includes(sym), `Android PackStore.kt 缺少不死壳契约符号: ${sym}`);
}
for (const sym of ['data-pure-web-shell', '__TINGDAO_NATIVE__', 'tingdao:pack-update', 'WebViewAssetLoader', 'bootHealthy', 'bootFailed', 'onRenderProcessGone', '__TINGDAO_IS_PLAYING__', 'WindowInsetsCompat.Type.ime()', 'shareImage', 'syncMediaState', 'capabilities']) {
  assert(androidMain.includes(sym), `Android MainActivity.kt 缺少不死壳契约符号: ${sym}`);
}
assert(readText('android/app/src/main/AndroidManifest.xml').includes('android:configChanges='), 'AndroidManifest.xml 缺少 configChanges 防转屏重载');
assert(readText('public/about.html').includes('Tingdao\\/') && readText('public/about.html').includes('inNativeApp'), 'about.html 必须屏蔽原生壳内自动下载 APK');
assert(readText('src/offline.ts').includes('tingdao-offline-idb-v1'), 'src/offline.ts 必须支持无 CacheStorage 时的 IndexedDB 离线降级');
const winPack = readText('desktop/windows/src/pack_store.rs');
for (const sym of ['SUPPORTED_SHELL_PROTOCOL', 'PROD_BASES', 'bootHealthy', 'bootFailed', 'PackStoreV2', 'tingdao-pack']) {
  assert(winMain.includes(sym), `Windows main.rs 缺少不死壳契约符号: ${sym}`);
}
for (const sym of ['CORE_SHELL_FILES', 'sha256_hex', 'promote_staged_if_ready', 'begin_boot_attempt', 'rollback_unhealthy', 'sanitize_deep_link_route']) {
  assert(winPack.includes(sym), `Windows pack_store.rs 缺少不死壳契约符号: ${sym}`);
}

// 4b. 全平台 UI 零 Emoji 与零裸 Unicode 控件符号门禁
const bannedUiGlyphs = /[\u{1F300}-\u{1FAFF}\u26A0\u2705\u274C‹›🎲▶︎🎙]/u;
const uiScanPaths = [
  'index.html',
  'install.js',
  'public/about.html',
  'public/site-home.html',
  'MEN/index.html',
  'MEN/app.js',
  'MEN/video-player.js',
  'MEN/styles-unified.css',
  'JOHN/index.html',
  'public/strong-home/index.html',
];
const collectFiles = (dir, exts) => {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  const out = [];
  for (const name of fs.readdirSync(abs)) {
    const rel = `${dir}/${name}`;
    const st = fs.statSync(path.join(ROOT, rel));
    if (st.isDirectory()) out.push(...collectFiles(rel, exts));
    else if (exts.test(name)) out.push(rel);
  }
  return out;
};
for (const rel of [
  ...uiScanPaths,
  ...collectFiles('src', /\.(ts|tsx|js)$/),
  ...collectFiles('ios/Tingdao/Shell', /\.swift$/),
  ...collectFiles('ios/Tingdao/App', /\.swift$/),
  ...fs.readdirSync(path.join(ROOT, 'android/app/src/main/java/app/joshlabs/tingdao'))
    .filter((f) => f.endsWith('.kt'))
    .map((f) => `android/app/src/main/java/app/joshlabs/tingdao/${f}`),
]) {
  const txt = readText(rel);
  const m = txt.match(bannedUiGlyphs);
  if (m) errors.push(`UI 源码禁止使用系统 Emoji 或裸控件符号 "${m[0]}": ${rel}`);
}

// 5. 深链声明校验
const aasa = readText('public/.well-known/apple-app-site-association');
const assetlinks = readText('public/.well-known/assetlinks.json');
const entitlements = readText('ios/Tingdao/Tingdao.entitlements');
const manifestXml = readText('android/app/src/main/AndroidManifest.xml');
assert(aasa.includes('app.joshlabs.tingdao'), 'apple-app-site-association 缺少 appID');
assert(assetlinks.includes('app.joshlabs.tingdao') && assetlinks.includes('sha256_cert_fingerprints'), 'assetlinks.json 缺少包名或指纹');
assert(entitlements.includes('applinks:td.askbible.me'), 'Tingdao.entitlements 缺少 applinks:td.askbible.me');
assert(manifestXml.includes('android:autoVerify="true"') && manifestXml.includes('td.askbible.me'), 'AndroidManifest.xml 缺少 App Links');

// 6. MCP 开放式底座与单向依赖契约
const mcpCore = ['mcp-core.js', 'mcp-specs.js', 'mcp-admin.js'].map((f) => readText(`workers/tingdao-sync/src/${f}`)).join('\n');
const syncCore = readText('workers/tingdao-sync/src/core.js');
const pagesMcp = readText('functions/mcp.js');
const localMcp = readText('scripts/tingdao-mcp.mjs');
const schemaSql = readText('workers/tingdao-sync/schema.sql');

assert(!/from\s+['"]\.\/core\.js['"]/.test(mcpCore), 'mcp-core/specs/admin 严禁反向引用 core.js');
for (const sym of ['get_system_manifest', 'expand_domain_tools', 'search_sermons', 'propose_note', 'mcp_proposals']) {
  assert(mcpCore.includes(sym), `mcp-core.js 缺少契约符号: ${sym}`);
}
assert(syncCore.includes("route === '/mcp'"), 'workers/tingdao-sync/src/core.js 未挂载 /mcp 路由');
assert(pagesMcp.includes('handleApiRequest'), 'functions/mcp.js 未接入 handleApiRequest');
assert(localMcp.includes('executeMcpRpc'), 'scripts/tingdao-mcp.mjs 未复用 mcp-core.js');
assert(schemaSql.includes('CREATE TABLE IF NOT EXISTS mcp_proposals'), 'schema.sql 缺少 mcp_proposals 表');

// 7. 第 6 轮真机深审防退化硬锁（通知 FGS/图标、主题锁、IME 收栏、iOS 音频主线程、桌面端分享与剪贴板、离线事务中止）
const r6PlaybackSvc = readText('android/app/src/main/java/app/joshlabs/tingdao/PlaybackService.kt');
const r6AndroidMain = readText('android/app/src/main/java/app/joshlabs/tingdao/MainActivity.kt');
const r6IosShell = readText('ios/Tingdao/Shell/AppPackWebView.swift');
const r6MacMain = readText('desktop/macos/Sources/TingdaoMac/main.swift');
const r6WinMain = readText('desktop/windows/src/main.rs');
const r6OfflineTs = readText('src/offline.ts');
const r6MainCss = readText('styles.css');

assert(r6PlaybackSvc.includes('ic_notif_tingdao') && !r6PlaybackSvc.includes('ic_launcher'), 'Android PlaybackService 必须使用单色通知图标 ic_notif_tingdao');
assert(r6PlaybackSvc.includes('getForegroundService') && r6PlaybackSvc.includes('ensureForegroundPlaceholder'), 'Android PlaybackService 必须走 getForegroundService 与占位 startForeground 兜底');
assert(r6AndroidMain.includes('userDarkOverride') && r6AndroidMain.includes('ime-open'), 'Android MainActivity 缺少 userDarkOverride 或 ime-open 适配');
const cfgAudioMatch = r6IosShell.match(/private func configureAudioSession\(\)[\s\S]*?private func handleAudioInterruption/);
assert(cfgAudioMatch && !cfgAudioMatch[0].includes('setActive(true)') && r6IosShell.includes('queue: .main'), 'iOS configureAudioSession 禁止启动抢占音频焦点且观察者必须主队列执行');
assert(r6WinMain.includes('Set-Clipboard') && r6WinMain.includes('shareImage') && r6WinMain.includes('SetTheme'), 'Windows 壳缺少 UTF-8 Set-Clipboard / shareImage / SetTheme 实现');
assert(r6MacMain.includes('isReleasedWhenClosed = false') && r6MacMain.includes('scheme?.lowercased() == "https"'), 'macOS 壳缺少窗口防释放或 HTTPS 更新链接校验');
assert(r6OfflineTs.includes('tx.onabort') && r6MainCss.includes('html.ime-open .dock') && !r6MainCss.includes("html[data-native-shell='1'] .navbar"), '离线 IndexedDB 需监听 tx.onabort，styles.css 需支持 ime-open 且禁止双倍 safe-top');

// 8. 第 7 轮防退化硬锁（文稿探测防死循环、换肤同步原生、iOS 中断独立动作、Android 跨线程通知锁、发布脚本对齐 gradle versionCode）
const r7Transcript = readText('src/transcript.ts');
const r7Runtime = readText('src/runtime.ts');
const r7AudioFsm = readText('src/audio-fsm.ts');
const r7PublishPy = readText('desktop/scripts/publish_desktop.py');
assert(r7Transcript.includes('private probed = new Set') && r7Transcript.includes('if (segs?.length) onResolved()'), 'TranscriptController.probe 必须去重并仅在有文稿时触发重绘');
assert(r7Runtime.includes('syncNativeTheme(dark, norm)'), 'applyTheme 必须同步调用 syncNativeTheme');
assert(r6IosShell.includes("action:'interrupt-began'") && r7AudioFsm.includes("case 'interrupt-began'") && r7AudioFsm.includes('switchGuardUntil'), 'iOS 中断需走 interrupt-began 与 switchGuardUntil 异步保护');
assert(r6PlaybackSvc.includes('mainHandler.post') && r6PlaybackSvc.includes('private var stopped = false'), 'Android PlaybackService 必须切回主线程更新并检查 stopped');
assert(r7PublishPy.includes('ANDROID_BUILD_CODE') && r7PublishPy.includes('build.gradle.kts'), 'publish_desktop.py 必须读取 android/app/build.gradle.kts 的 versionCode');

// 9. 第 8 轮全端深审防退化硬锁（三态主题放行跟随系统、iOS 冷启动深链缓冲、三端 iframe 放行、片段 # 补全、Android 子站看门狗、离线无片头首播、生产域名分享）
const r8Catalog = readText('src/catalog.ts');
const r8UiKit = readText('src/ui-kit.ts');
assert(r6IosShell.includes('preferredDark = nil') && r6MacMain.includes('window?.appearance = nil') && r6AndroidMain.includes('fun setThemeMode') && r6WinMain.includes('SetTheme(Option<bool>)'), '四端原生壳必须支持三态主题（system 清除覆盖）');
assert(r6IosShell.includes('pendingDeepLinkRoute') && r6IosShell.includes('isWebBootReady'), 'iOS 必须缓冲未就绪期的冷启动深链');
assert(r6IosShell.includes('youtube-nocookie.com') && r6MacMain.includes('youtube-nocookie.com') && r6AndroidMain.includes('youtube-nocookie.com'), 'iOS / macOS / Android 必须放行课内 YouTube 嵌入子帧');
assert(r6IosShell.includes('#\\($0)') && r6MacMain.includes('#\\($0)'), 'iOS / macOS 从专题子站回退必须保留 # 片段前缀');
assert(r6AndroidMain.includes('val isMainShell = isMainShellUrl(url)'), 'Android 冷启直达静态子站不得误触发 6s 看门狗');
assert(r7AudioFsm.includes('resolvingOfflineGen') && r8Catalog.includes('(?!tingdao-pack\\.)') && r8UiKit.includes('shareViaNative'), 'Web 需具备离线无片头首播保护、原生壳生产域名分享与 shareViaNative 接入');

// 10. 第 9 轮真机硬锁（异步 pause 切课与 resume() 离线重进、子站看门狗豁免与热深链切换、?route= 分享进站、子站换肤同步原生、Windows UA 与回跳映射）
const r9IndexFn = readText('functions/index.js');
const r9ActionsTs = readText('src/actions.ts');
const r9CourseJs = readText('public/course-shell/course-app.js');
const r9MenJs = readText('MEN/app.js');
const r9MethJs = readText('METHODOLOGY/app.js');
assert(r9IndexFn.includes("'route'") && r9ActionsTs.includes('/?route='), '非短链分享与 Functions 首页分流必须走 ?route= 参数');
assert(r9CourseJs.includes('setThemeMode') && r9MenJs.includes('setThemeMode') && r9MethJs.includes('setThemeMode'), '静态子站换肤必须同步原生壳 setTheme / setThemeMode');
assert(r6IosShell.includes('isMainShellURL') && r6MacMain.includes('isMainShellURL') && r6AndroidMain.includes('isMainShellUrl') && r6WinMain.includes('Tingdao/Windows'), '四端原生壳必须只在主壳页面挂载看门狗，且 Windows 需带 Tingdao/Windows UA 与首页映射');

// 11. 第 10 轮真机硬锁（嵌套 ?route= 解包 & 子站直跳强制上报健康）
const r10AppTs = readText('src/app.ts');
const r10BootTs = readText('src/boot-guard.ts');
assert(r10AppTs.includes("u.searchParams.get('route')") && r10AppTs.includes('markBootHealthy(true)') && r10BootTs.includes('markBootHealthy(allowRedirect = false)'), 'resolveDeepRoute 必须解包嵌套 ?route= 并在跳转子站前传 allowRedirect=true');

// 12. 第 11 轮真机硬锁（暖缓存 ?route= 强制重绘目标页 & SW 不拿 site-home.html 劫持 ?route= / ?embed=）
const r11SwJs = readText('public/sw.js');
assert(r10AppTs.includes('Boolean(routeParam) || routeMapped'), 'boot() 解析 ?route= 后必须置位 needFinalRender');
assert(r11SwJs.includes("'./app-shell.html'") && r11SwJs.includes("!url.searchParams.has('route')") && r11SwJs.includes("!url.searchParams.has('embed')"), 'sw.js 必须预缓存 ./app-shell.html 并排除 route/embed 参数');

// 13. 第 12 轮网关与边缘缓存硬锁（queue/view/from/install_if_missing 豁免 & 禁止 HEAD 投毒 Edge Cache）
assert(
  ['queue', 'view', 'from', 'install_if_missing'].every((k) => r9IndexFn.includes(`'${k}'`) && r11SwJs.includes(`has('${k}')`)) &&
    r11SwJs.includes("has('v')") &&
    r9IndexFn.includes("request.method === 'GET'"),
  'functions/index.js 与 sw.js 必须豁免 queue/view/from/install_if_missing 并禁止 HEAD 污染 Edge Cache',
);

// 14. 第 13 轮闭环硬锁（Android 热切深链缓冲、site-home 哈希回跳转发、METHODOLOGY /#/ 与原生 ?queue= 听单）
const r13SiteHome = readText('public/site-home.html');
const r13MethHtml = readText('METHODOLOGY/index.html');
assert(r6AndroidMain.includes('pendingDeepLinkUri') && r6AndroidMain.includes('isWebBootReady'), 'Android MainActivity 必须缓冲未就绪/热切待重载期深链');
assert(r13SiteHome.includes("location.replace('/web/' + location.hash)") && r13MethHtml.includes('href="/#/"'), 'site-home 需转发 #/ 到 /web/ 且 METHODOLOGY 返回用 /#/');
assert(r10AppTs.includes("u.searchParams.get('queue')"), 'resolveDeepRoute 必须承接原生壳传入的 ?queue= AI 专题听单');

// 15. 第 14 轮冷启 ?queue= 全量加载与深链播放控制参数透传硬锁
const r14AiConnect = readText('src/ai-connect.ts');
assert(r10AppTs.includes("qs.has('queue')") && r10AppTs.includes('applyDeepLinkParams') && r10AppTs.includes('deepRouteUrl'), 'boot() 与 resolveDeepRoute 必须支持 ?queue= 全量加载并透传 t/rate/autoplay/open');
assert(r14AiConnect.includes('catalog.ensureFull'), 'handleAiDeepLinkAndWebMcp 必须兜底等待 ensureFull');

if (errors.length > 0) {
  console.error('[check:contracts] 跨端契约门禁未通过:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log('[check:contracts] 五端终极不死壳契约、双轨隔离、A1 零业务壳、深链配置与 MCP 底座校验全部通过');

// 按影响范围发布的计划（JOSHUA 2026-12-24，说明 docs/RELEASE-TESTING.md）。被 scripts/publish.mjs 使用，单独成文件是为了能离线单测。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// ───────── 按影响范围发布（JOSHUA 2026-12-24，docs/RELEASE-TESTING.md；开关 TINGDAO_PUBLISH_SCOPE=changed，默认不开 = 全量）─────────
// 范围模式只能省下面四项「只在受影响时才跑」的检查：全套单元测试（改成只跑受影响的）、老用户升级、提前换新、流程剧本。
// 必跑项一项不省：工具点名、release-guard 三步、边界 / 共用界面 / 色值 / 代码地图、资源库、网页门禁、跨端契约、课数不少于线上、
// 发布后 bundleId 与首页核对。判断不了影响范围（没有上次发布记录、改了没归类的路径、git 出错）一律退回全量，并打印原因。
const DATA_ONLY = [/^public\/data\//, /^ios\/Tingdao\/Resources\//];
const DOC_ONLY = [/^docs\//, /\.md$/, /^content\//, /^assets\//, /^(JOHN|MEN|MEN-LIFE|MEN-PORTRAITS|METHODOLOGY|WOMEN-V2|WOMEN-V4)\//];
const APP_CODE = [/^src\//, /^styles(-base)?\.css$/, /^tokens\.css$/, /^index\.html$/, /^install\.js$/, /^public\/sw\.js$/, /^public\/app-bar\.js$/];
const UPGRADE_PATHS = [/^public\/sw\.js$/, /^install\.js$/, /^index\.html$/, /^src\/(shell-tabs|boot-guard|app-update|runtime|catalog|catalog-io|offline)\.ts$/];
const EARLY_RELOAD_PATHS = [/^public\/sw\.js$/, /^install\.js$/, /^src\/(boot-guard|app-update)\.ts$/];
const FLOW_PATHS = [/^src\//, /^index\.html$/, /^install\.js$/];
const ALWAYS_TESTS = ['tests/release-gates.test.mjs', 'tests/not-fewer-lessons.test.mjs']; // 发布闸门自己的测试，便宜，范围模式也跑
export const gitOut = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const lastPublishedFile = (cwd) => path.join(path.resolve(cwd, gitOut(['rev-parse', '--git-common-dir'], cwd)), 'tingdao-last-published');

export function planScope(workRoot, env = process.env) {
  const full = (why) => ({ mode: 'full', why });
  if (env.TINGDAO_PUBLISH_SCOPE !== 'changed') return full('未开 TINGDAO_PUBLISH_SCOPE=changed，默认全量');
  try {
    let base = env.TINGDAO_PUBLISH_BASE || '';
    if (!base) {
      const f = lastPublishedFile(workRoot);
      if (!fs.existsSync(f)) return full(`没有上次发布记录（${f}），退回全量`);
      base = fs.readFileSync(f, 'utf8').trim();
    }
    try {
      gitOut(['merge-base', '--is-ancestor', base, 'HEAD'], workRoot);
    } catch {
      return full(`上次发布的提交 ${base.slice(0, 7)} 不是当前 HEAD 的祖先，退回全量`);
    }
    const committed = gitOut(['diff', '--name-only', base, 'HEAD'], workRoot).split('\n').filter(Boolean);
    // 不能用 gitOut（会 trim 掉第一行开头的空格，路径就错位了）
    const status = execFileSync('git', ['status', '--porcelain'], { cwd: workRoot, encoding: 'utf8' });
    const dirty = status.split('\n').filter(Boolean).map((l) => l.slice(3).replace(/^"|"$/g, '').replace(/^.* -> /, ''));
    const changed = [...new Set([...committed, ...dirty])];
    const isData = (f) => DATA_ONLY.some((r) => r.test(f));
    const known = (f) => isData(f) || DOC_ONLY.some((r) => r.test(f)) || APP_CODE.some((r) => r.test(f));
    const unknown = changed.filter((f) => !known(f));
    if (unknown.length) return full(`改了没归类的路径（${unknown.slice(0, 6).join('、')}${unknown.length > 6 ? ` 等 ${unknown.length} 个` : ''}），判断不了影响范围，退回全量`);
    const code = changed.filter((f) => APP_CODE.some((r) => r.test(f)));
    const hit = (rules) => code.filter((f) => rules.some((r) => r.test(f)));
    const skipped = [];
    const plan = { mode: 'changed', base: base.slice(0, 7), changed, code, skipped };
    plan.upgrade = hit(UPGRADE_PATHS);
    plan.early = hit(EARLY_RELOAD_PATHS);
    plan.flows = hit(FLOW_PATHS);
    // 单元测试：测试文件里提到了被改文件的路径或不带扩展名的文件名，就跑；发布闸门自己的两个测试一直跑
    const pkg = JSON.parse(fs.readFileSync(path.join(workRoot, 'package.json'), 'utf8'));
    const all = (pkg.scripts.test.match(/tests\/[\w.-]+\.test\.mjs/g) || []);
    const picked = new Set(ALWAYS_TESTS.filter((t) => all.includes(t)));
    for (const t of all) {
      const body = fs.readFileSync(path.join(workRoot, t), 'utf8');
      if (code.some((f) => body.includes(f) || body.includes(path.basename(f).replace(/\.[^.]+$/, '')))) picked.add(t);
    }
    plan.tests = [...picked];
    plan.testsSkipped = all.filter((t) => !picked.has(t));
    return plan;
  } catch (e) {
    return full(`计算影响范围出错（${String(e?.message || e).slice(0, 120)}），退回全量`);
  }
}

export function logPlan(plan) {
  if (plan.mode === 'full') {
    console.log(`[publish] 范围模式：全量（${plan.why}）`);
    return;
  }
  const show = (a) => (a.length ? a.slice(0, 5).join('、') + (a.length > 5 ? ` 等 ${a.length} 个` : '') : '无');
  console.log(`[publish] 范围模式：按影响范围（对比上次发布 ${plan.base}；改动 ${plan.changed.length} 个文件，其中应用代码 ${plan.code.length} 个：${show(plan.code)}）`);
  console.log(`[publish]   必跑项一项不省：工具点名、release-guard、边界/共用界面/色值/代码地图、资源库、网页门禁、跨端契约、课数不少于线上、发布后核对`);
  console.log(`[publish]   单元测试：只跑 ${plan.tests.length} 个（${show(plan.tests)}）；跳过 ${plan.testsSkipped.length} 个（改动路径没被它们提到）`);
  console.log(`[publish]   老用户升级：${plan.upgrade.length ? `跑（动了 ${show(plan.upgrade)}）` : '跳过（没动 SW / 底栏 / 缓存相关路径）'}`);
  console.log(`[publish]   提前换新：${plan.early.length ? `跑（动了 ${show(plan.early)}）` : '跳过（没动 SW / 热更相关路径）'}`);
  console.log(`[publish]   流程剧本：${plan.flows.length ? `跑（动了 ${show(plan.flows)}）` : '跳过（没动 src / 页面入口）'}`);
}


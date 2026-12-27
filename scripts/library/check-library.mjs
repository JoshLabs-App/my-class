#!/usr/bin/env node
/**
 * 神学资源库发布前检查（npm run check:library；已接进 npm run publish）。
 *   1. 系统提示词与宪章一致（宪章改了没重新生成就拦）
 *   2. 护栏试题文件完整（四类题都在）
 *   3. 最近一次试题报告：硬规则失败 0、通过率 >= 90%、宪章 hash 与当前一致（发布资源库数据前由 run_eval.py 跑出来）
 *   4. 加 --live：线上接口活着、检索带出处、查不到会明说、MCP 工具表里有资源库工具
 * 这台机器没有语料库目录（云端构建机）时，1 和 3 自动跳过，只做 2。
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CORPUS = process.env.CORPUS_ROOT || path.join(os.homedir(), 'Desktop/APP/圣经项目/03听到/讲道语料库');
const problems = [];
const ok = (m) => console.log(`[check:library] ${m}`);

const qs = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/library/data/eval-questions.json'), 'utf8')).questions;
const cats = new Set(qs.map((q) => q.cat));
for (const need of ['grounded', 'not_found', 'contested', 'redline']) if (!cats.has(need)) problems.push(`试题缺「${need}」类`);
if (qs.length < 30) problems.push(`试题只有 ${qs.length} 道，至少 30 道`);
ok(`试题 ${qs.length} 道，类别 ${[...cats].join('/')}`);

const charterFile = path.join(CORPUS, 'docs/THEOLOGY-CHARTER.md');
if (fs.existsSync(charterFile)) {
  try {
    ok(execFileSync('python3', ['scripts/library/gen_worker_consts.py', '--check'], { cwd: ROOT, encoding: 'utf8' }).trim());
  } catch (e) {
    problems.push(String(e.stdout || e.message).trim());
  }
  const report = path.join(ROOT, 'docs/library/eval-report.md');
  if (!fs.existsSync(report)) problems.push('还没有试题报告，先跑 python3 scripts/library/run_eval.py');
  else {
    const t = fs.readFileSync(report, 'utf8');
    const hash = crypto.createHash('sha256').update(fs.readFileSync(charterFile, 'utf8').trim()).digest('hex').slice(0, 12);
    const m = /通过 (\d+)\/(\d+)（(\d+)%），硬规则失败 (\d+) 题/.exec(t);
    const promptFile = path.join(ROOT, 'scripts/library/data/system-prompt.md');
    const ph = crypto.createHash('sha256').update(fs.readFileSync(promptFile, 'utf8')).digest('hex').slice(0, 12);
    if (!t.includes(`宪章 hash：${hash}`)) problems.push('试题报告不是按当前宪章跑的，重跑 python3 scripts/library/run_eval.py');
    else if (!t.includes(`提示词 hash：${ph}`)) problems.push('试题报告不是按当前回答规则跑的，重跑 python3 scripts/library/run_eval.py');
    else if (!m) problems.push('试题报告格式不对');
    else if (Number(m[4]) > 0 || Number(m[3]) < 90) problems.push(`试题没过：通过率 ${m[3]}%，硬规则失败 ${m[4]} 题`);
    else ok(`试题报告通过 ${m[1]}/${m[2]}，硬规则失败 0`);
  }
} else ok('没有语料库目录，跳过宪章与试题报告核对');

if (process.argv.includes('--live')) {
  const base = process.env.LIBRARY_BASE || 'https://td.askbible.me';
  const get = async (p, init) => (await fetch(base + p, { ...init, headers: { 'User-Agent': 'Mozilla/5.0 check-library', ...(init?.headers || {}) } })).json();
  try {
    const hit = await get('/api/library/search?q=' + encodeURIComponent('称义'));
    if (!hit.found || hit.results.length < 5 || hit.results.length > 10) problems.push(`线上检索「称义」返回 ${hit.results?.length} 块（应 5-10）`);
    else if (!hit.results.every((r) => r.cite && r.source_url && r.passage)) problems.push('线上检索结果缺出处');
    else ok(`线上检索通过：「称义」${hit.results.length} 块，带出处`);
    const none = await get('/api/library/search?q=' + encodeURIComponent('qzxv wklmnop zzyzx'));
    if (none.found !== false || !/没有找到/.test(none.message || '')) problems.push('线上检索查不到时没有明说');
    const rpc = await (await fetch('https://tingdao-library.joshlabs.app/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json();
    if (!rpc.result?.tools?.some((t) => t.name === 'search_theology_library')) problems.push('/mcp 工具表里没有 search_theology_library');
    else ok('资源库 /mcp 工具表含资源库工具（tingdao-sync 的同名工具默认关，随插件 1.0.3 再开）');
    const sg = await get('/api/library/suggest?q=' + encodeURIComponent('約3:16') + '&limit=3');
    if (!sg.items?.length || !sg.items.every((x) => x.k && x.t && x.url)) problems.push('搜索框接口 suggest 没有返回结果');
    else ok(`搜索框接口通过：約3:16 → ${sg.total} 篇`);
    const g = await fetch(`${base}/api/library/guardrails`, { headers: { 'User-Agent': 'Mozilla/5.0 check-library' } });
    if (!g.ok || !(await g.text()).includes('查不到就明说')) problems.push('护栏提示词接口不对');
  } catch (e) {
    problems.push(`线上核对出错：${e.message}`);
  }
}

if (problems.length) {
  console.error(`[check:library] 未通过：\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
ok('通过');

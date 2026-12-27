#!/usr/bin/env node
/**
 * 听到发布后，把按章分好的讲道传给寻到章末「听到讲道」（D-530，寻到 D-538）。
 * 分章规则只在寻到 scripts/gen-companion-index.mjs 一处；这里只负责调用它、上传有变化的卷。
 *   node scripts/sync-askbible-companion.mjs [--dry-run]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { putR2Object, readToken } from './publish-pack.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_BASE = 'https://td-media.askbible.me/companion/td';

/** 发布在临时工作树里跑，要从 git 公共目录找回主仓，再找旁边的寻到 */
function askbibleGenerator() {
  if (process.env.ASKBIBLE_COMPANION_GEN) return process.env.ASKBIBLE_COMPANION_GEN; // 联调时指到寻到的 worktree
  let main = ROOT;
  try {
    main = path.dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8' }).trim());
  } catch {}
  const local = path.resolve(main, '../../01AskBible/scripts/gen-companion-index.mjs');
  // 寻到本机检出常常落后 origin/main（章末文字讲道的分章规则在 main 上）：优先取 origin/main 的版本，免得旧脚本把 tx 抹掉
  try {
    const repo = path.resolve(path.dirname(local), '..');
    execFileSync('git', ['fetch', '-q', 'origin', 'main'], { cwd: repo, stdio: 'ignore', timeout: 30_000 });
    const src = execFileSync('git', ['show', 'origin/main:scripts/gen-companion-index.mjs'], { cwd: repo, encoding: 'utf8', maxBuffer: 20_000_000 });
    const idx = execFileSync('git', ['show', 'origin/main:data/companion/companion-index.json'], { cwd: repo, encoding: 'utf8', maxBuffer: 200_000_000 });
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'askbible-gen-'));
    fs.mkdirSync(path.join(tmpRoot, 'scripts'));
    fs.mkdirSync(path.join(tmpRoot, 'data', 'companion'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'scripts', 'gen-companion-index.mjs'), src);
    fs.writeFileSync(path.join(tmpRoot, 'data', 'companion', 'companion-index.json'), idx);
    return path.join(tmpRoot, 'scripts', 'gen-companion-index.mjs');
  } catch {
    return local;
  }
}

const gen = askbibleGenerator();
if (!fs.existsSync(gen)) {
  console.log(`[askbible-companion] 这台机器没有寻到仓库，跳过（${gen}）`);
  process.exit(0);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'askbible-companion-'));
try {
  execFileSync('node', [gen, '--remote', '--td-live', dir], { stdio: 'inherit' });
  const bookFiles = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  if (bookFiles.length !== 66) throw new Error(`应有 66 卷，只生成了 ${bookFiles.length} 卷，不上传`);
  // 听到书卷目录用的小索引：卷 → 章 → 文字讲道篇数（没有音频的书卷、章也要点得进去）
  const txIndex = {};
  for (const f of bookFiles) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const [ch, v] of Object.entries(j)) if (v?.tx?.length) (txIndex[f.replace('.json', '')] ||= {})[ch] = v.txTotal || v.tx.length;
  }
  fs.writeFileSync(path.join(dir, '_tx-index.json'), JSON.stringify(txIndex));
  const files = [...bookFiles, '_tx-index.json'];
  // 章末接入核对：66 卷 1189 章每章音频 / 文字讲道篇数、空章（只报告，不拦上传；完整报告 node scripts/library/chapter-report.mjs --write）
  try {
    const rep = execFileSync('node', [path.join(ROOT, 'scripts/library/chapter-report.mjs'), '--dir', dir], { encoding: 'utf8' });
    console.log(`[askbible-companion] 章末接入：${rep.trim().split('\n').join(' | ')}`);
    const sum = JSON.parse(rep.trim().split('\n')[0]);
    // 文字讲道清单没取到会悄悄只生成音频讲道，上传就把线上章末的文字讲道抹掉了：宁可不传
    if (!sum.text_sermons_listed && !process.env.ALLOW_NO_TX) throw new Error('文字讲道清单没取到（0 篇），不上传，免得抹掉线上章末的文字讲道；网络恢复后重跑');
  } catch (err) {
    if (String(err?.message).includes('文字讲道清单没取到')) throw err;
    console.error(`[askbible-companion] 章末接入核对失败: ${err?.message || err}`);
  }
  const token = process.argv.includes('--dry-run') ? '' : readToken();
  let changed = 0;
  for (const file of files) {
    const body = fs.readFileSync(path.join(dir, file), 'utf8');
    const live = await fetch(`${PUBLIC_BASE}/${file}?t=${Date.now()}`, { signal: AbortSignal.timeout(20_000) })
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null);
    if (live === body) continue;
    changed++;
    if (token) await putR2Object(token, `companion/td/${file}`, body, 'application/json; charset=utf-8', 'public, max-age=300');
  }
  console.log(`[askbible-companion] ${token ? '已更新' : '[dry-run] 会更新'} ${changed} 卷，寻到约 5 分钟内生效`);
} catch (err) {
  console.error(`[askbible-companion] 失败: ${err?.message || err}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

#!/usr/bin/env node
// 用本地导出库（讲道语料库/work/export/library-d1.sqlite）跑和线上同一份检索代码。
//   node scripts/library/local-search.mjs '{"query":"称义"}'   或  --tool get_topic_overview '{"topic":"称义"}'
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { callTool } from '../../workers/tingdao-library/src/mcp.js';

export function openLocal(file = path.join(os.homedir(), 'Desktop/APP/圣经项目/03听到/讲道语料库/work/export/library-d1.sqlite')) {
  const raw = new DatabaseSync(file, { readOnly: true });
  return {
    prepare(sql) {
      const st = raw.prepare(sql);
      let params = [];
      const o = { bind: (...p) => { params = p; return o; }, all: async () => ({ results: st.all(...params).map((r) => ({ ...r })) }) };
      return o;
    },
  };
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  let tool = 'search_theology_library';
  if (args[0] === '--tool') { tool = args[1]; args.splice(0, 2); }
  const db = openLocal();
  // 批量模式：stdin 每行一个 JSON
  if (args[0] === '--stdin') {
    const lines = (await import('node:fs')).readFileSync(0, 'utf8').split('\n').filter(Boolean);
    const out = [];
    for (const l of lines) out.push(await callTool(db, tool, JSON.parse(l)));
    console.log(JSON.stringify(out));
  } else {
    console.log(JSON.stringify(await callTool(db, tool, JSON.parse(args[0] || '{}')), null, 1));
  }
}

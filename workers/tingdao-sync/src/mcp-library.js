// 神学资源库工具：转发给 tingdao-library Worker（服务绑定 LIBRARY，没有绑定就走公网域名）。
import { rpcOk } from './mcp-specs.js';
import { SYSTEM_PROMPT } from './library-rules.generated.js';

export const LIBRARY_TOOLS = new Set(['search_theology_library', 'get_sermon_card', 'get_topic_overview', 'list_theology_topics', 'get_chapter_sermons']);
export const LIBRARY_INSTRUCTIONS = `神学类问题请用 library 域工具检索后再答。\n\n${SYSTEM_PROMPT}`;
/** 默认关：ChatGPT 插件 1.0.2 审核中，线上工具清单不能变；随 1.0.3 提交前，把 wrangler vars 里 LIBRARY_MCP 设成 "1" 再部署 */
export const libraryOn = (env) => env?.LIBRARY_MCP === '1';
const LIBRARY_ORIGIN = 'https://tingdao-library.joshlabs.app';

export async function callLibraryTool(env, id, name, args) {
  const req = new Request(`${LIBRARY_ORIGIN}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  try {
    const res = env?.LIBRARY ? await env.LIBRARY.fetch(req) : await fetch(req);
    const j = await res.json();
    if (j.result) return rpcOk(id, j.result);
  } catch {}
  return rpcOk(id, { content: [{ type: 'text', text: JSON.stringify({ error: 'LIBRARY_UNAVAILABLE', message: '神学资源库暂时不可用，请稍后再试；不要凭记忆代答。' }) }], isError: true });
}

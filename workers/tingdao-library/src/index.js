// 听到神学资源库 Worker：REST（/api/library/*）+ MCP（/mcp, /api/library/mcp）。公开只读，CORS 全开。
import { CHARTER_HASH, SYSTEM_PROMPT } from './rules.generated.js';
import { SERVER_INFO, TOOLS, callTool, handleRpc } from './mcp.js';
import { basicCard, handleSuggest } from './suggest-http.js';
import { LESSON_MAP } from './lessonmap.generated.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id, Accept',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
};
const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60', ...CORS, ...extra } });

function openapi(origin) {
  const q = (name, desc, extra = {}) => ({ name, in: 'query', description: desc, schema: { type: 'string' }, ...extra });
  return {
    openapi: '3.1.0',
    info: { title: '听到神学资源库', version: SERVER_INFO.version, description: '麦克阿瑟 / 派博 / 高路讲道原文检索。回答必须引用返回的出处，查不到就明说。' },
    servers: [{ url: origin }],
    paths: {
      '/api/library/search': { get: { operationId: 'searchTheologyLibrary', summary: '检索最相关的 5-10 个讲道段落', parameters: [q('q', '问题或关键词', { required: true }), q('topic', '主题 id 或中文名'), q('reference', '经文，如 罗马书 8'), q('speaker', '讲员'), { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 5, maximum: 10 } }], responses: { 200: { description: 'ok' } } } },
      '/api/library/suggest': { get: { operationId: 'suggestSermons', summary: '搜索框：边输入边出结果（模糊、简繁、中英、经文写法都容错）', parameters: [q('q', '关键词或经文，如 称义 / 约3:16 / John 3:16'), q('speaker', '讲员'), q('book', '书卷代码或中文名'), q('topic', '主题 id'), q('type', 'all | audio | text'), q('lang', 'zh | en'), { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 20 } }, { name: 'offset', in: 'query', schema: { type: 'integer' } }], responses: { 200: { description: '{q,total,took_ms,items:[{k,t,s,d,b,sm,audio,url,src,tp,hl}]}' }, 429: { description: 'RATE_LIMITED' } } } },
      '/api/library/sermon': { get: { operationId: 'getSermonCard', summary: '讲道摘要卡', parameters: [q('id', '讲道 id', { required: true })], responses: { 200: { description: 'ok' } } } },
      '/api/library/lesson': { get: { operationId: 'getLessonSermon', summary: '听到课程短号对应的资源库讲道（把握低的不挂）', parameters: [q('short', '课程短号，如 197/1', { required: true })], responses: { 200: { description: '{found, short, id, topics}；found=false 表示这一课没有把握对上资源库里的讲道' } } } },
      '/api/library/topic': { get: { operationId: 'getTopicOverview', summary: '主题综述', parameters: [q('topic', '主题 id 或中文名', { required: true })], responses: { 200: { description: 'ok' } } } },
      '/api/library/topics': { get: { operationId: 'listTheologyTopics', summary: '主题表', responses: { 200: { description: 'ok' } } } },
      '/api/library/chapter': { get: { operationId: 'getChapterSermons', summary: '某章相关讲道', parameters: [q('ref', '章节，如 罗马书 8 或 ROM.8', { required: true })], responses: { 200: { description: 'ok' } } } },
      '/api/library/guardrails': { get: { operationId: 'getGuardrails', summary: '系统提示词（神学宪章 + 回答规则）', responses: { 200: { description: 'text/markdown' } } } },
    },
  };
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    let path = url.pathname.replace(/\/+$/, '') || '/';
    if (path === '/mcp' || path === '/api/library/mcp') {
      if (request.method === 'GET') return json({ ok: true, server: SERVER_INFO, endpoint: path, tools: TOOLS.map((t) => t.name), charter_hash: CHARTER_HASH }, 200, { 'Cache-Control': 'no-store' });
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
      }
      const reply = await handleRpc(body, env.LIB);
      return reply === null ? new Response(null, { status: 202, headers: CORS }) : json(reply, 200, { 'Cache-Control': 'no-store' });
    }
    if (!path.startsWith('/api/library')) return json({ error: 'not found' }, 404);
    path = path.slice('/api/library'.length) || '/';
    try {
      if (path === '/health') {
        const { results } = await env.LIB.prepare("select (select count(*) from sermons) as sermons, (select count(*) from chunks) as chunks, (select v from meta where k='exported_at') as exported_at").all();
        return json({ ok: true, ...results[0], charter_hash: CHARTER_HASH }, 200, { 'Cache-Control': 'no-store' });
      }
      if (path === '/guardrails') return new Response(SYSTEM_PROMPT, { headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'X-Charter-Hash': CHARTER_HASH, ...CORS } });
      if (path === '/suggest') return await handleSuggest(request, env, ctx, url, CORS);
      if (path === '/openapi.json') return json(openapi(`${url.origin}`));
      const g = (k) => url.searchParams.get(k) || '';
      if (path === '/lesson') {
        // 听到课程短号 -> 讲道 id（映射表 lessonmap.generated.js，由 scripts/library/lesson_map_build.py 多信号匹配生成；把握低的不在表里）
        const short = g('short').trim();
        const id = Object.hasOwn(LESSON_MAP, short) ? LESSON_MAP[short] : '';
        if (!id) return json({ found: false, short }, 200, { 'Cache-Control': 'public, max-age=3600' });
        let card = await callTool(env.LIB, 'get_sermon_card', { id });
        if (card && card.found === false) card = await basicCard(ctx, id);
        return json({ found: true, short, id, topics: card?.topics || [] }, 200, { 'Cache-Control': 'public, max-age=3600' });
      }
      let out = null;
      if (path === '/search') {
        if (!g('q')) return json({ error: 'q 必填' }, 400);
        out = await callTool(env.LIB, 'search_theology_library', { query: g('q'), topic: g('topic'), reference: g('reference') || g('ref'), speaker: g('speaker'), limit: Number(g('limit')) || undefined });
      } else if (path === '/sermon') {
        out = await callTool(env.LIB, 'get_sermon_card', { id: g('id') });
        if (out && out.found === false) out = (await basicCard(ctx, g('id').trim().replace(/#\d+$/, ''))) || out;
      }
      else if (path === '/topic') out = await callTool(env.LIB, 'get_topic_overview', { topic: g('topic') });
      else if (path === '/topics') out = await callTool(env.LIB, 'list_theology_topics', {});
      else if (path === '/chapter') out = await callTool(env.LIB, 'get_chapter_sermons', { reference: g('ref') || g('reference') });
      if (!out) return json({ error: 'not found' }, 404);
      return json(out);
    } catch (e) {
      return json({ error: 'LIBRARY_ERROR', message: String(e?.message || e).slice(0, 200) }, 500, { 'Cache-Control': 'no-store' });
    }
  },
};

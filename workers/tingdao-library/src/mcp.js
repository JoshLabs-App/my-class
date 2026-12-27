// 神学资源库 MCP（JSON-RPC 2.0）：给 ChatGPT 插件 / Claude / 听到 / 寻到共用。
import { CHARTER_HASH, SYSTEM_PROMPT } from './rules.generated.js';
import { getChapter, getSermonCard, getTopic, listTopics, searchLibrary } from './search.js';

export const SERVER_INFO = { name: 'tingdao-library', version: '1.0.0' };
export const PROTOCOL = '2025-06-18';

export const SHORT_RULES = '回答规则：只依据本结果作答并逐条标出处（讲员·标题·日期·链接）；found=false 或没有相关段落时明说「资料库里没有找到」，不要凭记忆补充；引文用 passage 原文；争议议题（contested_topics）分别写出各讲员立场并附出处，不替用户裁决；经文只写出处不默写；真理上不妥协、语气上恩慈，涉及人身安全先保护后转介。完整规则见 initialize.instructions 或 /api/library/guardrails。';

export const TOOLS = [
  {
    name: 'search_theology_library',
    title: '检索神学资源库',
    description: '在麦克阿瑟、派博、高路的讲道原文里检索最相关的 5-10 个段落（含讲员、日期、经文、主题标签、原文链接）。回答必须引用返回的出处；found=false 就明说查不到。用户问某个神学问题、某段经文、某个主题、某位讲员怎么看时用。支持中文或英文提问。返回里的 related 是顺着关联带出的相邻主题与经文线索，只是继续检索的方向，不是讲员观点，引用前要再检索核对。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '问题或关键词，中英文均可，如「称义和成圣的区别」「MacArthur on spiritual gifts」' },
        topic: { type: 'string', description: '可选：限定主题（主题 id 或中文名，如 justification / 称义；用 list_theology_topics 查看）' },
        reference: { type: 'string', description: '可选：限定经文，如「罗马书 8」「Eph 5:21-33」' },
        speaker: { type: 'string', description: '可选：限定讲员（麦克阿瑟 / 派博 / 高路）' },
        limit: { type: 'integer', minimum: 5, maximum: 10, default: 6 },
      },
      required: ['query'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'get_sermon_card',
    title: '讲道摘要卡',
    description: '读取一篇讲道的摘要卡：核心论点、要点提纲、关键经文、适用场景、主题标签、每段要点。id 来自检索结果（如 mac:80-278 或 mac:80-278#3）。',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: '讲道 id' } }, required: ['id'] },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'get_topic_overview',
    title: '主题综述',
    description: '读取一个神学主题的综述页（各讲员的讲法、代表讲道、争议议题的各方立场）。主题用 id 或中文名，如 justification / 称义 / 末世。',
    inputSchema: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'list_theology_topics',
    title: '主题表',
    description: '列出资源库的主题分类（男人、女人、婚姻、家庭、苦难、福音、称义、圣灵、祷告、末世等），带每个主题的讲道篇数与是否争议议题。',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'get_chapter_sermons',
    title: '某章相关讲道',
    description: '按圣经章节（如「罗马书 8」「ROM.8」）列出资源库里讲这一章的讲道（有音频的与纯文字的），各带摘要和链接。',
    inputSchema: { type: 'object', properties: { reference: { type: 'string' } }, required: ['reference'] },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

export async function callTool(db, name, args = {}) {
  let out;
  if (name === 'search_theology_library') {
    out = await searchLibrary(db, {
      query: args.query, topic: args.topic, reference: args.reference, speaker: args.speaker, limit: args.limit,
    });
  } else if (name === 'get_sermon_card') out = await getSermonCard(db, args.id);
  else if (name === 'get_topic_overview') out = await getTopic(db, args.topic);
  else if (name === 'list_theology_topics') out = await listTopics(db);
  else if (name === 'get_chapter_sermons') out = await getChapter(db, args.reference);
  else return null;
  return { ...out, answer_rules: SHORT_RULES, charter_hash: CHARTER_HASH };
}

const rpcOk = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

export async function handleRpc(body, db) {
  if (Array.isArray(body)) {
    const out = [];
    for (const b of body) {
      const r = await handleRpc(b, db);
      if (r) out.push(r);
    }
    return out.length ? out : null;
  }
  const { id, method, params } = body || {};
  if (id === undefined && String(method || '').startsWith('notifications/')) return null;
  if (method === 'initialize') {
    return rpcOk(id, {
      protocolVersion: PROTOCOL,
      capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
      serverInfo: SERVER_INFO,
      instructions: SYSTEM_PROMPT,
    });
  }
  if (method === 'ping') return rpcOk(id, {});
  if (method === 'tools/list') return rpcOk(id, { tools: TOOLS });
  if (method === 'prompts/list') {
    return rpcOk(id, { prompts: [{ name: 'theology_guardrails', description: '听到神学资源库的系统提示（神学宪章 + 引用与争议议题规则），每次回答前带上。' }] });
  }
  if (method === 'prompts/get') {
    return rpcOk(id, { description: '神学护栏', messages: [{ role: 'user', content: { type: 'text', text: SYSTEM_PROMPT } }] });
  }
  if (method === 'tools/call') {
    try {
      const out = await callTool(db, params?.name, params?.arguments || {});
      if (!out) return rpcErr(id, -32602, `Unknown tool: ${params?.name}`);
      return rpcOk(id, { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out });
    } catch (e) {
      return rpcOk(id, { content: [{ type: 'text', text: JSON.stringify({ error: 'LIBRARY_ERROR', message: String(e?.message || e).slice(0, 200) }) }], isError: true });
    }
  }
  return rpcErr(id, -32601, `Method not found: ${method}`);
}

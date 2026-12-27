// /api/library/suggest 的 HTTP 层：读索引（R2 公开地址，内存缓存）、限流、边缘缓存、CORS。
import { buildIndex, suggest } from './suggest.js';

const INDEX_URL = 'https://td-media.askbible.me/library/suggest-index.json';
const MEM_TTL = 5 * 60_000;
const LIMIT_PER_MIN = 240;
const state = { idx: null, at: 0, loading: null };
const buckets = new Map();

async function loadIndex() {
  const res = await fetch(INDEX_URL, { cf: { cacheTtl: 300, cacheEverything: true } });
  if (!res.ok) throw new Error(`index ${res.status}`);
  const idx = buildIndex(await res.json());
  state.idx = idx;
  state.at = Date.now();
  return idx;
}

async function getIndex(ctx) {
  const fresh = state.idx && Date.now() - state.at < MEM_TTL;
  if (fresh) return state.idx;
  if (!state.loading) state.loading = loadIndex().finally(() => (state.loading = null));
  if (state.idx) {
    // 旧索引先用着，后台刷新
    ctx?.waitUntil?.(state.loading.catch(() => {}));
    return state.idx;
  }
  return state.loading;
}

async function limited(env, ip) {
  if (env.RL?.limit) {
    try {
      const { success } = await env.RL.limit({ key: ip });
      return !success;
    } catch {}
  }
  const slot = Math.floor(Date.now() / 60_000);
  const b = buckets.get(ip);
  if (!b || b.slot !== slot) {
    if (buckets.size > 5000) buckets.clear();
    buckets.set(ip, { slot, n: 1 });
    return false;
  }
  return ++b.n > LIMIT_PER_MIN;
}

export async function handleSuggest(request, env, ctx, url, headers) {
  const reply = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers, ...extra } });
  const p = Object.fromEntries(['q', 'limit', 'offset', 'speaker', 'book', 'topic', 'type', 'lang'].map((k) => [k, url.searchParams.get(k) || '']));
  if (p.q.length > 100) return reply({ error: 'BAD_QUERY', message: 'q 最长 100 字' }, 400, { 'Cache-Control': 'no-store' });
  if (!['', 'all', 'audio', 'text'].includes(p.type)) return reply({ error: 'BAD_QUERY', message: 'type 只能是 all / audio / text' }, 400, { 'Cache-Control': 'no-store' });
  const ip = request.headers.get('X-Real-Client-IP') || request.headers.get('CF-Connecting-IP') || 'anon';
  const key = new Request(`${url.origin}/api/library/suggest?${new URLSearchParams(Object.entries(p).filter(([, v]) => v).sort()).toString()}`);
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, { status: hit.status, headers: { ...Object.fromEntries(hit.headers), ...headers, 'X-Cache': 'HIT' } });
  if (await limited(env, ip)) return reply({ error: 'RATE_LIMITED', retry_after: 30, message: '请求太频繁，请稍后再试（输入时请做 200ms 防抖）' }, 429, { 'Retry-After': '30', 'Cache-Control': 'no-store' });
  let idx;
  try {
    idx = await getIndex(ctx);
  } catch (e) {
    return reply({ error: 'INDEX_UNAVAILABLE', message: '搜索索引暂时不可用，请稍后再试' }, 503, { 'Cache-Control': 'no-store', 'Retry-After': '30' });
  }
  const out = suggest(idx, p);
  const res = reply(out, 200, { 'Cache-Control': 'public, max-age=60', 'X-Cache': 'MISS', 'X-Index-Built': idx.builtAt || '' });
  ctx?.waitUntil?.(cache.put(key, res.clone()));
  return res;
}

/** 还没生成摘要卡的讲道：用搜索索引里的标题、讲员、日期、经文、原文链接拼一张基础卡（页面照样能打开） */
export async function basicCard(ctx, id) {
  let idx;
  try {
    idx = await getIndex(ctx);
  } catch {
    return null;
  }
  const doc = idx.docs.find((x) => x.d.k === id);
  if (!doc) return null;
  const d = doc.d;
  return {
    found: true,
    basic: true,
    card: {
      id: d.k, speaker: d.s, date: d.d, title: d.t, title_original: d.e || '', series: '', scripture: d.b || '', main_passage: d.b || '',
      thesis: d.sm || '', outline: [], key_verses: [], applications: [], source_url: d.o || '', tingdao_url: d.a ? d.u : '', has_audio: Boolean(d.a), lang: d.l, cite: '',
    },
    topics: (d.tp || []).map((t) => ({ id: t, zh: idx.topics?.[t]?.[0] || t })),
    blocks: [],
    tip: '这篇的摘要卡还在整理中；可打开 source_url 阅读原文。',
  };
}

// 听到（Tingdao）开放式 MCP 协议底座（Remote MCP /mcp 与 Local MCP stdio 内外同源共用）
// 原则：1) system.manifest 两级渐进路由防撑爆上下文；2) Tier 0 秒读（目录+经文+文字稿+社区）；
//       3) Tier 1 写操作物理隔离进 mcp_proposals 收件箱；4) 完整支持 Tools + Resources + Prompts + 个人可吊销 PAT。

import { authenticate } from './auth-oidc.js';
import { CORS_HEADERS, canonLessonId, json, randomHex, sha256Hex } from './shared.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const MCP_SERVER_INFO = { name: 'tingdao-mcp', version: '2.1.0' };

import { LIBRARY_INSTRUCTIONS, LIBRARY_TOOLS, callLibraryTool, libraryOn } from './mcp-library.js';
import { SITE_ORIGIN, AUDIO_ORIGIN, CATALOG_URLS, catalogCache, BOOK_ABBREVS, DOMAIN_INDEX, TOOL_SPECS, MCP_RESOURCES, MCP_PROMPTS, fmtClock, rpcOk, rpcErr, toolText } from './mcp-specs.js';
export { handleMcpProposalsList, handleMcpProposalDecide, handleMcpTokensList, handleMcpTokenCreate, handleMcpTokenRevoke } from './mcp-admin.js';

async function defaultLoadCatalog(lang = 'zh') {
  const key = lang === 'en' ? 'en' : 'zh';
  const now = Date.now();
  if (catalogCache[key].data && now - catalogCache[key].at < 10 * 60 * 1000) return catalogCache[key].data;
  const res = await fetch(CATALOG_URLS[key], { cf: { cacheTtl: 600, cacheEverything: true } });
  if (!res.ok) throw new Error(`目录拉取失败 (${res.status})`);
  catalogCache[key] = { data: await res.json(), at: now };
  return catalogCache[key].data;
}

function absAudioUrl(u) {
  const s = String(u || '').trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  return `${AUDIO_ORIGIN}${s.replace(/^\/+/, '')}`;
}

function extractTranscriptKey(audioUrl) {
  const u = String(audioUrl || '');
  if (!/^audio\//.test(u) && !/^https:\/\/(myclass-audio|td-audio)/.test(u)) return null;
  try {
    return decodeURIComponent(u.split('?')[0].split('/').pop() || '').replace(/\.[^.]+$/, '') || null;
  } catch {
    return null;
  }
}

function lessonCanonicalUrl(lesson) {
  if (lesson.short) return `${SITE_ORIGIN}/${lesson.short}`;
  const k = lesson.key || lesson.id || '';
  return `${SITE_ORIGIN}/?l=${encodeURIComponent(k)}`;
}

function flattenCatalog(catalog) {
  const out = [];
  for (const book of catalog?.books || []) {
    for (const series of book.series || []) {
      const lessons = series.lessons || [];
      const seriesSpeaker = series.teacher || book.teacher || '';
      for (let i = 0; i < lessons.length; i++) {
        const lesson = lessons[i];
        const prev = lessons[i - 1];
        const next = lessons[i + 1];
        const tkey = extractTranscriptKey(lesson.audioUrl);
        out.push({
          id: lesson.id || lesson.key || '',
          key: lesson.key || lesson.id || '',
          short: lesson.short || null,
          shortId: lesson.shortId ?? lesson.short ?? null,
          title: lesson.title || '',
          book: book.name || '',
          bookKey: book.key || '',
          bookShortId: book.shortId ?? null,
          category: book.category || '',
          speaker: lesson.teacherName || lesson.teacher || lesson.speakerName || seriesSpeaker,
          edition: lesson.edition || null,
          duration: lesson.audioDur || lesson.duration || lesson.dur || null,
          date: lesson.date || lesson.day || null,
          audioUrl: absAudioUrl(lesson.audioUrl),
          transcriptKey: tkey,
          tsv: lesson.tsv || null,
          hasTranscript: Boolean(tkey),
          url: lessonCanonicalUrl(lesson),
          prevLesson: prev ? { key: prev.key || prev.id, short: prev.short || null, title: prev.title || '' } : null,
          nextLesson: next ? { key: next.key || next.id, short: next.short || null, title: next.title || '' } : null,
        });
      }
    }
  }
  return out;
}

function findLessonInFlat(all, rawId) {
  const s = String(rawId || '').trim().replace(/^\/+/, '');
  if (!s) return null;
  const canon = canonLessonId(s);
  return (
    all.find(
      (x) =>
        x.short === s ||
        x.key === s ||
        x.id === s ||
        x.id === canon ||
        (x.shortId != null && String(x.shortId) === s),
    ) || null
  );
}

function parseScriptureRef(raw) {
  const text = String(raw || '').trim();
  if (!text) return { bookName: null, chapter: null, verse: null, raw: text };
  const lower = text.toLowerCase();
  let bookName = null;
  // 优先匹配全称，再按简称长度降序匹配（避免“约”抢先匹配“约一”）
  for (const [full] of BOOK_ABBREVS) {
    if (text.includes(full)) {
      bookName = full;
      break;
    }
  }
  if (!bookName) {
    const pairs = [];
    for (const [full, abbrevs] of BOOK_ABBREVS) {
      for (const ab of abbrevs) pairs.push([ab, full]);
    }
    pairs.sort((a, b) => b[0].length - a[0].length);
    for (const [ab, full] of pairs) {
      if (lower.startsWith(ab) || lower.includes(` ${ab}`)) {
        bookName = full;
        break;
      }
    }
  }
  const m = /(\d+)\s*(?:[:：章第]\s*(\d+))?/.exec(text.replace(/[一二三四五六七八九十]/g, (c) => c));
  const chapter = m ? Number(m[1]) : null;
  const verse = m && m[2] ? Number(m[2]) : null;
  return { bookName, chapter, verse, raw: text };
}

async function defaultLoadTranscript(lesson, env) {
  if (!lesson?.transcriptKey) return null;
  const url = `${AUDIO_ORIGIN}reading/${encodeURIComponent(lesson.transcriptKey)}.json${lesson.tsv ? `?v=${encodeURIComponent(lesson.tsv)}` : ''}`;
  const res = await fetch(url, { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!res.ok) return null;
  const data = await res.json();
  const paras = Array.isArray(data?.paras) ? data.paras.filter((p) => p && typeof p.t === 'string') : [];
  if (!paras.length) return null;

  // 若有 D1，合并最新未回撤的众包文字稿勘误
  if (env?.DB) {
    try {
      const edits = await env.DB.prepare(
        `SELECT s_sec, body_text, version FROM transcript_edits
         WHERE lesson_id = ? AND reverted_at IS NULL
         ORDER BY version ASC, id ASC`,
      )
        .bind(lesson.id)
        .all();
      const map = new Map();
      for (const e of edits.results || []) {
        map.set(Math.round(Number(e.s_sec) * 10) / 10, String(e.body_text || ''));
      }
      if (map.size) {
        for (const p of paras) {
          const k = Math.round(Number(p.s) * 10) / 10;
          if (map.has(k)) p.t = map.get(k);
        }
      }
    } catch {}
  }
  return paras;
}

export async function executeMcpRpc(rpc, ctx = {}) {
  const { id, method, params = {} } = rpc || {};
  if (!method || typeof method !== 'string') {
    return rpcErr(id, -32600, 'Invalid Request: missing method');
  }

  const loadCatalog = ctx.loadCatalog || defaultLoadCatalog;
  const loadTranscript = ctx.loadTranscript || ((lesson) => defaultLoadTranscript(lesson, ctx.env));

  if (method === 'initialize') {
    return rpcOk(id, {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {
        tools: { listChanged: false },
        resources: { subscribe: false, listChanged: false },
        prompts: { listChanged: false },
      },
      serverInfo: MCP_SERVER_INFO,
      ...(libraryOn(ctx.env) ? { instructions: LIBRARY_INSTRUCTIONS } : {}),
    });
  }
  if (method === 'notifications/initialized') return null;
  if (method === 'ping') return rpcOk(id, { ok: true, ts: Date.now() });

  if (method === 'tools/list') {
    return rpcOk(id, {
      tools: TOOL_SPECS.filter((t) => libraryOn(ctx.env) || !LIBRARY_TOOLS.has(t.name)).map(({ name, description, inputSchema }) => {
        const isWrite = name.startsWith('propose_');
        return {
          name,
          description,
          inputSchema,
          annotations: {
            readOnlyHint: !isWrite,
            destructiveHint: false,
            idempotentHint: !isWrite,
            openWorldHint: false,
          },
        };
      }),
    });
  }

  if (method === 'resources/list') {
    return rpcOk(id, {
      resources: MCP_RESOURCES,
      resourceTemplates: [
        {
          uriTemplate: 'tingdao://lesson/{lessonId}/transcript',
          name: '单课讲道文字稿',
          description: '按短码（如 32/35）或 key 读取单课讲道文字稿与时间戳',
          mimeType: 'text/markdown',
        },
      ],
    });
  }

  if (method === 'resources/read') {
    const uri = String(params?.uri || '').trim();
    if (!uri) return rpcErr(id, -32602, 'Missing resource uri');
    const catalog = await loadCatalog('zh');

    if (uri === 'tingdao://catalog/summary') {
      const all = flattenCatalog(catalog);
      return rpcOk(id, {
        contents: [
          {
            uri,
            mimeType: 'application/json',
            text: JSON.stringify(
              {
                generatedAt: catalog.generatedAt,
                booksCount: (catalog.books || []).length,
                speakersCount: (catalog.speakers || []).length,
                lessonsCount: all.length,
                transcriptLessonsCount: all.filter((x) => x.hasTranscript).length,
                topTopics: (catalog.topics || []).slice(0, 20),
                readingModules: catalog.readingModules || [],
              },
              null,
              2,
            ),
          },
        ],
      });
    }
    if (uri === 'tingdao://catalog/speakers') {
      const list = (catalog.speakers || []).map((s) => ({
        name: s.name,
        fullName: s.fullName || s.name,
        shortId: s.shortId,
        lessonCount: s.lessonCount,
        info: s.info || '',
        url: s.shortId != null ? `${SITE_ORIGIN}/s${s.shortId}` : `${SITE_ORIGIN}/#/speaker/${s.key}`,
      }));
      return rpcOk(id, { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(list, null, 2) }] });
    }
    if (uri === 'tingdao://catalog/topics') {
      return rpcOk(id, {
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(catalog.topics || [], null, 2) }],
      });
    }
    const lessonMatch = /^tingdao:\/\/lesson\/(.+)\/transcript$/.exec(uri);
    if (lessonMatch) {
      const lessonId = decodeURIComponent(lessonMatch[1]);
      const found = findLessonInFlat(flattenCatalog(catalog), lessonId);
      if (!found) return rpcErr(id, -32602, `Lesson not found: ${lessonId}`);
      const paras = await loadTranscript(found);
      if (!paras) return rpcErr(id, -32602, `Transcript unavailable for lesson: ${lessonId}`);
      const md = [
        `# ${found.title}`,
        `> 讲员：${found.speaker} · 书卷：${found.book} · 链接：${found.url}`,
        '',
        ...paras.slice(0, 120).map((p) => `- [${fmtClock(p.s)}](${found.url}?t=${Math.floor(p.s)}) ${p.t}`),
      ].join('\n');
      return rpcOk(id, { contents: [{ uri, mimeType: 'text/markdown', text: md }] });
    }
    return rpcErr(id, -32602, `Unknown resource uri: ${uri}`);
  }

  if (method === 'prompts/list') {
    return rpcOk(id, { prompts: MCP_PROMPTS });
  }

  if (method === 'prompts/get') {
    const name = String(params?.name || '').trim();
    const args = params?.arguments || {};
    const templates = {
      bible_study_guide: `请作为资深查经小组长，围绕「${args.passage || '指定经文'}」为我备课：
1. 先调用 search_by_scripture 或 search_sermons 从「听到」找出 2 篇最贴切且有文字稿的讲道；
2. 调用 get_lesson_transcript 读取关键段落；
3. 输出：核心解经要点（3~5 点）、3 句讲道原话金句（必须附可点击的时间戳直达链接）、以及 5 个适合查经小组深入分享的讨论题。`,
      sermon_compare: `请对「${args.topic_or_passage || '指定经文或主题'}」做跨讲员解经对照：
1. 调用 search_sermons / search_by_scripture 找出不同讲员的相关讲道；
2. 分别用 get_lesson_transcript 或 search_transcript_quotes 提取各自核心观点与原话；
3. 用表格对比各位讲员的侧重点与异同，并附上每处引用的直达播放时间戳链接。`,
      situational_playlist: `我目前的处境/需要是：「${args.situation || '灵修安慰'}」。
1. 调用 browse_catalog(kind="topics") 与 search_sermons 挑选 3 篇循序渐进、贴合处境的讲道；
2. 说明每篇的推荐理由与建议收听顺序；
3. 若我已授权个人密钥，调用 propose_playlist 为我生成一键导入播放队列的直达链接并写入收件箱；否则直接给出 \`https://td.askbible.me/?queue=短码1,短码2,短码3\` 队列链接。`,
      devotional_recap: `请帮我做一次个人听道灵修复盘：
1. 调用 get_user_study_state 读取我最近的收听进度与笔记；
2. 归纳我近期在听的书卷主线与灵修体会；
3. 挑出 1 条值得深化记录的重点，调用 propose_note 起草补充笔记送入我的端内收件箱待我确认。`,
      transcript_proofread: `请协助校对课程「${args.lessonId || ''}」的文字稿：
1. 调用 get_lesson_transcript 分段读取文字稿；
2. 重点检查圣经人名、地名、书卷名与同音错别字（不改动讲员原有口语风格）；
3. 对确认有误的段落逐条调用 propose_transcript_edit 提交至收件箱，供端内人工审阅合并。`,
    };
    if (!templates[name]) return rpcErr(id, -32602, `Unknown prompt: ${name}`);
    return rpcOk(id, {
      description: MCP_PROMPTS.find((p) => p.name === name)?.description || '',
      messages: [{ role: 'user', content: { type: 'text', text: templates[name] } }],
    });
  }

  if (method !== 'tools/call') {
    return rpcErr(id, -32601, `Method not found: ${method}`);
  }

  const toolName = params?.name;
  const args = params?.arguments || {};

  try {
    if (LIBRARY_TOOLS.has(toolName) && libraryOn(ctx.env)) return await callLibraryTool(ctx.env, id, toolName, args);
    if (toolName === 'get_system_manifest') {
      return rpcOk(
        id,
        toolText({
          service: MCP_SERVER_INFO.name,
          version: MCP_SERVER_INFO.version,
          mode: ctx.env?.DB ? 'remote' : 'local',
          siteOrigin: SITE_ORIGIN,
          actionLinks: {
            lesson: `${SITE_ORIGIN}/<short>?t=<sec>&rate=<1|1.25|1.5>&autoplay=1`,
            queue: `${SITE_ORIGIN}/?queue=<short1>,<short2>,<short3>`,
          },
          policy: {
            readTier: 'Tier 0 direct read (public catalog/transcript/community; personal study requires Bearer)',
            writeTier: 'Tier 1 two-phase inbox (mcp_proposals) — direct DB mutation forbidden',
          },
          domains: DOMAIN_INDEX,
        }),
      );
    }

    if (toolName === 'expand_domain_tools') {
      const domain = String(args.domain || '').trim();
      if (!DOMAIN_INDEX[domain]) {
        return rpcOk(id, toolText({ error: 'UNKNOWN_DOMAIN', allowed: Object.keys(DOMAIN_INDEX) }, true));
      }
      return rpcOk(
        id,
        toolText({
          domain,
          ...DOMAIN_INDEX[domain],
          schemas: TOOL_SPECS.filter((t) => t.domain === domain),
        }),
      );
    }

    if (toolName === 'browse_catalog') {
      const kind = String(args.kind || 'books');
      const q = String(args.query || '').trim().toLowerCase();
      const lang = args.lang === 'en' ? 'en' : 'zh';
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 25));
      const catalog = await loadCatalog(lang);

      if (kind === 'speakers') {
        const items = (catalog.speakers || [])
          .filter((s) => !q || `${s.name} ${s.fullName || ''} ${s.info || ''}`.toLowerCase().includes(q))
          .slice(0, limit)
          .map((s) => ({
            name: s.name,
            fullName: s.fullName || s.name,
            shortId: s.shortId,
            lessonCount: s.lessonCount,
            booksSample: (s.books || []).slice(0, 8),
            url: s.shortId != null ? `${SITE_ORIGIN}/s${s.shortId}` : `${SITE_ORIGIN}/#/speaker/${s.key}`,
          }));
        return rpcOk(id, toolText({ kind, total: items.length, items }));
      }
      if (kind === 'topics') {
        const items = (catalog.topics || [])
          .filter((t) => !q || String(Array.isArray(t) ? t[0] : t).toLowerCase().includes(q))
          .slice(0, limit)
          .map((t) => (Array.isArray(t) ? { topic: t[0], count: t[1] } : { topic: String(t) }));
        return rpcOk(id, toolText({ kind, total: items.length, items }));
      }
      if (kind === 'reading_modules') {
        const items = (catalog.readingModules || [])
          .filter((m) => !q || `${m.title} ${m.subtitle || ''}`.toLowerCase().includes(q))
          .slice(0, limit)
          .map((m) => ({ ...m, url: `${SITE_ORIGIN}${m.href}` }));
        return rpcOk(id, toolText({ kind, total: items.length, items }));
      }
      const items = (catalog.books || [])
        .filter((b) => !q || `${b.name} ${b.category || ''}`.toLowerCase().includes(q))
        .slice(0, limit)
        .map((b) => ({
          key: b.key,
          name: b.name,
          category: b.category || '',
          shortId: b.shortId ?? null,
          lessonCount: b.lessonCount || 0,
          url: b.shortId != null ? `${SITE_ORIGIN}/${b.shortId}` : `${SITE_ORIGIN}/?b=${encodeURIComponent(b.key)}`,
        }));
      return rpcOk(id, toolText({ kind: 'books', total: items.length, items }));
    }

    if (toolName === 'search_sermons') {
      const lang = args.lang === 'en' ? 'en' : 'zh';
      const catalog = await loadCatalog(lang);
      const q = String(args.query || '').trim().toLowerCase();
      const bookFilter = String(args.book || '').trim().toLowerCase();
      const speakerFilter = String(args.speaker || '').trim().toLowerCase();
      const hasTranscriptOnly = Boolean(args.hasTranscriptOnly);
      const limit = Math.min(30, Math.max(1, Number(args.limit) || 10));
      const all = flattenCatalog(catalog);
      const hits = [];
      for (const item of all) {
        if (hasTranscriptOnly && !item.hasTranscript) continue;
        if (bookFilter && !item.book.toLowerCase().includes(bookFilter)) continue;
        if (speakerFilter && !item.speaker.toLowerCase().includes(speakerFilter)) continue;
        if (q) {
          const hay = `${item.title} ${item.book} ${item.speaker} ${item.category}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        hits.push(item);
        if (hits.length >= limit) break;
      }
      return rpcOk(id, toolText({ lang, totalMatched: hits.length, items: hits }));
    }

    if (toolName === 'search_by_scripture') {
      const ref = parseScriptureRef(args.reference);
      if (!ref.raw) return rpcOk(id, toolText({ error: 'MISSING_REFERENCE' }, true));
      const limit = Math.min(30, Math.max(1, Number(args.limit) || 10));
      const catalog = await loadCatalog('zh');
      const all = flattenCatalog(catalog);

      const targetBook = ref.bookName || ref.raw;
      const matchedBooks = all.filter((item) => item.book.includes(targetBook) || item.title.includes(targetBook));

      // 若包含章号，优先把标题里出现该章号的排在前面
      const scored = matchedBooks.map((item) => {
        let score = item.book === targetBook ? 10 : 5;
        if (item.hasTranscript) score += 2;
        if (ref.chapter != null) {
          const chRe = new RegExp(`(?:^|\\D)0?${ref.chapter}(?:\\D|$)`);
          if (chRe.test(item.title)) score += 20;
        }
        return { item, score };
      });
      scored.sort((a, b) => b.score - a.score);

      const verses = (catalog.verses || [])
        .filter((v) => Array.isArray(v) && (v[0]?.includes(targetBook) || v[1]?.includes(ref.raw)))
        .slice(0, 5)
        .map((v) => ({ ref: v[0], text: v[1] }));

      return rpcOk(
        id,
        toolText({
          parsed: ref,
          relatedVerses: verses,
          totalMatched: scored.length,
          items: scored.slice(0, limit).map((s) => s.item),
        }),
      );
    }

    if (toolName === 'get_lesson_detail') {
      const rawId = String(args.lessonId || '').trim();
      if (!rawId) return rpcOk(id, toolText({ error: 'MISSING_LESSON_ID' }, true));
      const lang = args.lang === 'en' ? 'en' : 'zh';
      const catalog = await loadCatalog(lang);
      const found = findLessonInFlat(flattenCatalog(catalog), rawId);
      if (!found) return rpcOk(id, toolText({ error: 'LESSON_NOT_FOUND', lessonId: rawId }, true));
      return rpcOk(id, toolText({ lesson: found }));
    }

    if (toolName === 'get_lesson_transcript') {
      const rawId = String(args.lessonId || '').trim();
      if (!rawId) return rpcOk(id, toolText({ error: 'MISSING_LESSON_ID' }, true));
      const catalog = await loadCatalog('zh');
      const found = findLessonInFlat(flattenCatalog(catalog), rawId);
      if (!found) return rpcOk(id, toolText({ error: 'LESSON_NOT_FOUND', lessonId: rawId }, true));
      if (!found.hasTranscript) {
        return rpcOk(id, toolText({ error: 'TRANSCRIPT_NOT_AVAILABLE', lesson: { title: found.title, url: found.url } }, true));
      }
      const paras = await loadTranscript(found);
      if (!paras?.length) {
        return rpcOk(id, toolText({ error: 'TRANSCRIPT_FETCH_FAILED', lessonId: found.short || found.key }, true));
      }

      const startSec = args.startSec != null ? Number(args.startSec) : null;
      const endSec = args.endSec != null ? Number(args.endSec) : null;
      const q = String(args.query || '').trim().toLowerCase();
      const maxChars = Math.min(24000, Math.max(500, Number(args.maxChars) || 8000));

      const filtered = paras.filter((p) => {
        if (startSec != null && p.s < startSec) return false;
        if (endSec != null && p.s > endSec) return false;
        if (q && !p.t.toLowerCase().includes(q)) return false;
        return true;
      });

      const segments = [];
      let chars = 0;
      let truncated = false;
      let nextStartSec = null;
      for (const p of filtered) {
        if (chars + p.t.length > maxChars && segments.length > 0) {
          truncated = true;
          nextStartSec = Math.floor(p.s);
          break;
        }
        chars += p.t.length;
        const sec = Math.floor(p.s);
        segments.push({
          s: p.s,
          clock: fmtClock(p.s),
          url: `${found.url}?t=${sec}`,
          text: p.t,
        });
      }

      return rpcOk(
        id,
        toolText({
          lesson: { id: found.id, short: found.short, title: found.title, book: found.book, speaker: found.speaker, url: found.url },
          totalParagraphs: paras.length,
          returnedSegments: segments.length,
          truncated,
          nextStartSec,
          segments,
        }),
      );
    }

    if (toolName === 'search_transcript_quotes') {
      const q = String(args.query || '').trim().toLowerCase();
      if (!q) return rpcOk(id, toolText({ error: 'MISSING_QUERY' }, true));
      const bookFilter = String(args.book || '').trim().toLowerCase();
      const speakerFilter = String(args.speaker || '').trim().toLowerCase();
      const maxLessons = Math.min(12, Math.max(1, Number(args.maxLessons) || 6));
      const limit = Math.min(20, Math.max(1, Number(args.limit) || 8));

      const catalog = await loadCatalog('zh');
      const all = flattenCatalog(catalog);

      let candidates = [];
      if (Array.isArray(args.lessonIds) && args.lessonIds.length) {
        for (const lid of args.lessonIds) {
          const item = findLessonInFlat(all, lid);
          if (item?.hasTranscript) candidates.push(item);
        }
      } else {
        candidates = all.filter((item) => {
          if (!item.hasTranscript) return false;
          if (bookFilter && !item.book.toLowerCase().includes(bookFilter)) return false;
          if (speakerFilter && !item.speaker.toLowerCase().includes(speakerFilter)) return false;
          return true;
        });
      }
      const scanned = candidates.slice(0, maxLessons);
      const loaded = await Promise.all(
        scanned.map(async (lesson) => ({ lesson, paras: await loadTranscript(lesson).catch(() => null) })),
      );

      const quotes = [];
      for (const { lesson, paras } of loaded) {
        if (!paras) continue;
        for (const p of paras) {
          if (p.t.toLowerCase().includes(q)) {
            const sec = Math.floor(p.s);
            quotes.push({
              lessonShort: lesson.short,
              lessonKey: lesson.key,
              title: lesson.title,
              book: lesson.book,
              speaker: lesson.speaker,
              s: p.s,
              clock: fmtClock(p.s),
              url: `${lesson.url}?t=${sec}`,
              quote: p.t,
            });
            if (quotes.length >= limit) break;
          }
        }
        if (quotes.length >= limit) break;
      }

      return rpcOk(
        id,
        toolText({
          query: args.query,
          scannedLessons: scanned.length,
          candidateTranscriptLessons: candidates.length,
          totalQuotes: quotes.length,
          quotes,
        }),
      );
    }

    if (toolName === 'get_user_study_state') {
      if (!ctx.env?.DB) return rpcOk(id, toolText({ error: 'REMOTE_ONLY_TOOL' }, true));
      if (!ctx.user) return rpcOk(id, toolText({ error: 'MCP_AUTH_REQUIRED', hint: '请附带 Authorization: Bearer <token>' }, true));
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 10));
      const [progress, notes, favCount] = await Promise.all([
        ctx.env.DB.prepare(
          'SELECT lesson_id, pos_sec, duration_sec, completed, updated_at FROM lesson_progress WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?',
        )
          .bind(ctx.user.userId, limit)
          .all(),
        ctx.env.DB.prepare(
          'SELECT id, lesson_id, time_sec, text_body, updated_at FROM notes WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?',
        )
          .bind(ctx.user.userId, limit)
          .all(),
        ctx.env.DB.prepare('SELECT COUNT(*) AS cnt FROM favorites WHERE user_id = ? AND removed = 0')
          .bind(ctx.user.userId)
          .first(),
      ]);
      return rpcOk(
        id,
        toolText({
          user: { nick: ctx.user.nick, scope: ctx.user.scope || 'full' },
          favoritesCount: Number(favCount?.cnt || 0),
          recentProgress: progress.results || [],
          recentNotes: notes.results || [],
        }),
      );
    }

    if (toolName === 'get_community_pulse') {
      if (!ctx.env?.DB) return rpcOk(id, toolText({ error: 'REMOTE_ONLY_TOOL' }, true));
      const limit = Math.min(5, Math.max(1, Number(args.limit) || 5));
      const [events, hot] = await Promise.all([
        ctx.env.DB.prepare(
          'SELECT kind, lesson_id, at_sec, quote, actor_nick, created_at FROM activity_events ORDER BY id DESC LIMIT ?',
        )
          .bind(limit)
          .all(),
        ctx.env.DB.prepare(
          'SELECT lesson_id, SUM(plays) AS plays FROM daily_plays GROUP BY lesson_id ORDER BY plays DESC LIMIT 5',
        ).all(),
      ]);
      return rpcOk(id, toolText({ activity: events.results || [], topLessons: hot.results || [] }));
    }

    // ── Tier 1 写提案：物理隔离落入 mcp_proposals 收件箱 ────────────────────────
    if (
      toolName === 'propose_note' ||
      toolName === 'propose_bookmark' ||
      toolName === 'propose_playlist' ||
      toolName === 'propose_transcript_edit'
    ) {
      if (!ctx.env?.DB) {
        return rpcOk(id, toolText({ error: 'MCP_CALLER_FORBIDDEN', hint: '本地只读模式不支持写入提案，请连接 Remote MCP /mcp' }, true));
      }
      if (!ctx.user) {
        return rpcOk(id, toolText({ error: 'MCP_AUTH_REQUIRED', hint: '写提案须携带当前听友 Authorization: Bearer <token>' }, true));
      }
      if (ctx.user.scope === 'read') {
        return rpcOk(
          id,
          toolText({ error: 'MCP_SCOPE_READONLY', hint: '当前密钥为只读权限，请在「我的 → 连接我的 AI」创建“可读+提案”密钥' }, true),
        );
      }

      let lessonId = '';
      let payload;
      let summary;
      let extraReply = {};

      if (toolName === 'propose_playlist') {
        const title = String(args.title || '').trim().slice(0, 80);
        const rawIds = Array.isArray(args.lessonIds) ? args.lessonIds.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 15) : [];
        const reason = String(args.reason || '').trim().slice(0, 300);
        if (!title || !rawIds.length) return rpcOk(id, toolText({ error: 'INVALID_PLAYLIST_ARGS' }, true));

        const catalog = await loadCatalog('zh').catch(() => null);
        const flat = catalog ? flattenCatalog(catalog) : [];
        const resolved = rawIds.map((raw) => {
          const hit = findLessonInFlat(flat, raw);
          return hit
            ? { id: hit.id, key: hit.key, short: hit.short, title: hit.title, book: hit.book, speaker: hit.speaker }
            : { id: canonLessonId(raw) || raw, key: raw, short: null, title: raw };
        });
        const queueCodes = resolved.map((r) => r.short || r.key).filter(Boolean);
        const queueUrl = `${SITE_ORIGIN}/?queue=${encodeURIComponent(queueCodes.join(','))}`;
        lessonId = resolved[0].id;
        payload = { title, reason, lessons: resolved, queueUrl };
        summary = `专题听单「${title}」（共 ${resolved.length} 课）`;
        extraReply = { queueUrl, lessonsCount: resolved.length };
      } else {
        lessonId = canonLessonId(args.lessonId);
        if (!lessonId) return rpcOk(id, toolText({ error: 'INVALID_LESSON_ID' }, true));

        if (toolName === 'propose_note') {
          const text = String(args.text || '').trim().slice(0, 2000);
          const timeSec = Math.max(0, Number(args.timeSec) || 0);
          if (!text) return rpcOk(id, toolText({ error: 'EMPTY_NOTE_TEXT' }, true));
          payload = { lessonId, timeSec, text };
          summary = `新增笔记 @${fmtClock(timeSec)}: ${text.slice(0, 60)}`;
        } else if (toolName === 'propose_bookmark') {
          const timeSec = Math.max(0, Number(args.timeSec) || 0);
          const reason = String(args.reason || '').trim().slice(0, 200);
          payload = { lessonId, timeSec, reason };
          summary = `收藏课程${timeSec > 0 ? ` @${fmtClock(timeSec)}` : ''}${reason ? `：${reason.slice(0, 50)}` : ''}`;
        } else {
          const sSec = Math.max(0, Number(args.sSec) || 0);
          const wasText = String(args.wasText || '').trim().slice(0, 500);
          const bodyText = String(args.bodyText || '').trim().slice(0, 500);
          if (!wasText || !bodyText) return rpcOk(id, toolText({ error: 'EMPTY_TRANSCRIPT_TEXT' }, true));
          payload = { lessonId, sSec, wasText, bodyText };
          summary = `文字稿勘误 @${fmtClock(sSec)}: ${bodyText.slice(0, 60)}`;
        }
      }

      const proposalId = crypto.randomUUID();
      const now = Date.now();
      await ctx.env.DB.prepare(
        `INSERT INTO mcp_proposals (id, user_id, tool_name, lesson_id, payload_json, summary, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
        .bind(proposalId, ctx.user.userId, toolName, lessonId, JSON.stringify(payload), summary, now)
        .run();

      return rpcOk(
        id,
        toolText({
          status: 'pending_confirmation',
          proposalId,
          summary,
          ...extraReply,
          note: '提案已隔离写入收件箱 mcp_proposals，不会直接修改正式数据；请听友在端内 1 秒确认后正式入库。',
        }),
      );
    }

    return rpcErr(id, -32602, `Unknown tool: ${toolName}`);
  } catch (err) {
    return rpcOk(id, toolText({ error: err?.message || 'TOOL_EXECUTION_FAILED' }, true));
  }
}

export async function handleMcpRequest(request, env, _ctx, loadCatalog) {
  if (request.method === 'GET') {
    return json({
      ok: true,
      protocol: 'MCP JSON-RPC 2.0',
      protocolVersion: MCP_PROTOCOL_VERSION,
      server: MCP_SERVER_INFO,
      endpoint: '/mcp',
      discovery: `${SITE_ORIGIN}/.well-known/mcp.json`,
      llmsTxt: `${SITE_ORIGIN}/llms.txt`,
      domains: DOMAIN_INDEX,
    });
  }
  if (request.method !== 'POST') {
    return json({ error: 'Method Not Allowed' }, 405);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json(rpcErr(null, -32700, 'Parse error'), 400);
  }
  const user = env?.DB ? await authenticate(request, env) : null;
  const reply = await executeMcpRpc(body, { env, user, loadCatalog });
  if (reply === null) {
    return new Response(null, { status: 202, headers: CORS_HEADERS });
  }
  return json(reply, 200);
}

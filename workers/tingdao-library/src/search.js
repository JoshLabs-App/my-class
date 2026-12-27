// 检索核心：只依赖 D1 形状的 db（prepare().bind().all()），本地测试用 node:sqlite 垫片。
import { ftsQuery, queryTerms } from './tok.js';
import { BOOK_ZH, parseChapterKey, parseRefs, refLabel } from './refs.js';
import { relatedClues, topicClues } from './graph.js';

const MIN_RETURN = 5;
const MAX_RETURN = 10;
const PER_SERMON = 2;
const SPEAKER_KEYS = { macarthur: ['麦克阿瑟', 'macarthur', 'mac'], piper: ['派博', 'piper'], gaolu: ['高路', 'gaolu'] };

let topicCache = { at: 0, rows: null };

/** 段落原文在 D1 里是 deflate-raw 压缩的 BLOB（D1 返回数字数组，node:sqlite 返回 Uint8Array，都能处理） */
export async function inflate(blob) {
  if (typeof blob === 'string') return blob;
  const stream = new Blob([new Uint8Array(blob)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}

export async function loadTopics(db) {
  if (topicCache.rows && Date.now() - topicCache.at < 300_000) return topicCache.rows;
  const { results } = await db.prepare('select id,zh,en,grp,contested,note,aliases from topics order by id').all();
  topicCache = { at: Date.now(), rows: results };
  return results;
}
export function resetTopicCache() {
  topicCache = { at: 0, rows: null };
}

function detectTopics(q, topics) {
  const low = q.toLowerCase();
  const hits = [];
  for (const t of topics) {
    let score = 0;
    if (q.includes(t.zh)) score = Math.max(score, 3 + t.zh.length / 10);
    const core = t.zh.replace(/[的与和及]/g, '');
    if (core.length >= 2 && q.includes(core)) score = Math.max(score, 2.5);
    for (const kw of String(t.en || '').split(',')) {
      const k = kw.trim().toLowerCase();
      if (k.length >= 4 && low.includes(k)) score = Math.max(score, 2 + k.length / 20);
    }
    if (low.includes(t.id)) score = Math.max(score, 3);
    for (const al of String(t.aliases || '').split(',')) {
      if (al.length >= 2 && q.includes(al)) score = Math.max(score, 2 + Math.min(al.length, 6) / 10);
    }
    if (score > 0) hits.push({ t, score });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, 3).map((h) => h.t);
}

function speakerMatch(row, want) {
  if (!want) return true;
  const w = want.toLowerCase();
  if (row.speaker === w) return true;
  const keys = SPEAKER_KEYS[row.speaker] || [];
  return keys.some((k) => w.includes(k.toLowerCase())) || String(row.speaker_zh).includes(want);
}

const ids = (arr) => arr.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0).join(',');

function cut(text, n) {
  if (text.length <= n) return text;
  const s = text.slice(0, n);
  const i = Math.max(s.lastIndexOf('. '), s.lastIndexOf('。'), s.lastIndexOf('\n'));
  return (i > n * 0.6 ? s.slice(0, i + 1) : s) + ' …';
}

export function shortCite(r) {
  const parts = [`${r.speaker_zh}《${r.title_zh || r.title_en}》`];
  if (r.date) parts.push(r.date);
  if (r.scripture_raw && !/selected|various/i.test(r.scripture_raw)) parts.push(r.scripture_raw);
  parts.push(`原文 ${r.source_url || r.tingdao_url || ''}`.trim());
  return parts.join('，');
}

export async function searchLibrary(db, opts = {}) {
  const q = String(opts.query || '').trim().slice(0, 400);
  const limit = Math.min(MAX_RETURN, Math.max(MIN_RETURN, Number(opts.limit) || 6));
  const topics = await loadTopics(db);
  const byId = new Map(topics.map((t) => [t.id, t]));

  let detected = detectTopics(q, topics);
  if (opts.topic) {
    const want = String(opts.topic).trim();
    const t = byId.get(want) || topics.find((x) => x.zh === want || x.zh.includes(want));
    if (t) detected = [t, ...detected.filter((d) => d.id !== t.id)];
  }
  const refs = [...(opts.reference ? parseRefs(opts.reference) : []), ...parseRefs(q)].slice(0, 3);
  const terms = queryTerms(q);
  // 中文问法对应英文原文：把主题的英文关键词补进查询
  const extraEn = detected.flatMap((t) => String(t.en || '').split(',').map((s) => s.trim().toLowerCase()).filter((s) => s && !s.includes(' ')).slice(0, 4));
  const enAll = [...new Set([...terms.en, ...extraEn])].slice(0, 24);
  const match = ftsQuery({ zh: terms.zh, en: enAll });

  const cand = new Map(); // id -> {bm, topic, ref}
  const touch = (id) => {
    if (!cand.has(id)) cand.set(id, { bm: 0, topic: 0, ref: 0, sref: 0 });
    return cand.get(id);
  };

  if (match) {
    const { results } = await db.prepare('select rowid as id, bm25(chunks_fts, 4.0, 1.0) as s from chunks_fts where chunks_fts match ?1 order by s limit 80').bind(match).all();
    for (const r of results) touch(r.id).bm = -r.s;
  }
  if (detected.length) {
    const tl = detected.map((t) => `'${t.id.replace(/'/g, '')}'`).join(',');
    if (match) {
      const { results } = await db
        // 先取全文检索前 3000 条（FTS5 取前 N 条很快），再在结果里按主题过滤。不要写成 `match ? and rowid in (子查询)`：
        // 常见词（祷告 / 恩典 / 福音）命中几万段时，那样写线上要 6-8 秒，触发 D1 过载 500。
        .prepare(`select id, s from (select rowid as id, bm25(chunks_fts, 4.0, 1.0) as s from chunks_fts where chunks_fts match ?1 order by s limit 3000) where id in (select chunk_id from chunk_topics where topic in (${tl})) order by s limit 60`)
        .bind(match).all();
      for (const r of results) {
        const c = touch(r.id);
        c.bm = Math.max(c.bm, -r.s);
      }
    }
    const { results: tr } = await db
      .prepare(`select ct.chunk_id as id from chunk_topics ct join chunks c on c.id=ct.chunk_id join sermon_topics st on st.sermon_id=c.sermon_id and st.topic=ct.topic where ct.topic in (${tl}) order by (st.level='core') desc, c.idx limit 60`)
      .all();
    for (const r of tr) touch(r.id);
  }
  for (const ref of refs) {
    const { results: cr } = await db.prepare('select chunk_id as id from chunk_refs where book=?1 and ch=?2 limit 60').bind(ref.book, ref.ch).all();
    for (const r of cr) touch(r.id).ref = 1;
    const { results: sr } = await db
      .prepare("select sermon_id from sermon_refs where book=?1 and sc<=?2 and ec>=?2 and src in ('corpus','model-main') group by sermon_id limit 14")
      .bind(ref.book, ref.ch).all();
    if (sr.length) {
      const sl = sr.map((x) => `'${x.sermon_id.replace(/'/g, '')}'`).join(',');
      const { results: cs } = await db.prepare(`select id from chunks where sermon_id in (${sl}) order by idx limit 120`).all();
      for (const r of cs) touch(r.id).sref = 1;
    }
  }
  if (!cand.size) return notFound(q, detected, refs, topics);

  const idList = ids([...cand.keys()].slice(0, 400));
  const { results: rows } = await db
    .prepare(`select c.id as cid, c.sermon_id, c.idx, c.text, c.lang, c.gist, c.kw, c.topics, c.refs,
              s.speaker, s.speaker_zh, s.date, s.title_zh, s.title_en, s.scripture_raw, s.source_url, s.tingdao_url, s.has_audio, s.thesis
              from chunks c join sermons s on s.id=c.sermon_id where c.id in (${idList})`)
    .all();
  await Promise.all(rows.map(async (r) => { r.text = await inflate(r.text); }));
  const maxBm = Math.max(1e-9, ...[...cand.values()].map((v) => v.bm));
  const allTerms = [...terms.zh, ...enAll.filter((w) => terms.en.includes(w))];
  const detIds = new Set(detected.map((t) => t.id));
  const scored = [];
  for (const r of rows) {
    if (!speakerMatch(r, opts.speaker)) continue;
    const c = cand.get(r.cid);
    const ctopics = safeJson(r.topics, []);
    const tHit = ctopics.filter((t) => detIds.has(t)).length;
    const hay = `${r.gist || ''} ${r.kw || ''} ${r.title_zh || ''} ${r.title_en || ''} ${r.text}`.toLowerCase();
    const cov = allTerms.length ? allTerms.filter((t) => hay.includes(t)).length / allTerms.length : 0;
    const relevant = cov >= 0.34 || tHit > 0 || c.ref || (c.sref && !allTerms.length) || (c.sref && cov > 0.1);
    if (!relevant) continue;
    const score = (c.bm / maxBm) * 1.0 + Math.min(tHit, 2) * 0.45 + (c.ref ? 0.7 : 0) + (c.sref ? 0.25 : 0) + cov * 0.5;
    scored.push({ r, score, tHit, cov, ctopics });
  }
  if (!scored.length) return notFound(q, detected, refs, topics);
  scored.sort((a, b) => b.score - a.score);
  const picked = [];
  const per = new Map();
  for (const s of scored) {
    if ((per.get(s.r.sermon_id) || 0) >= PER_SERMON) continue;
    picked.push(s);
    per.set(s.r.sermon_id, (per.get(s.r.sermon_id) || 0) + 1);
    if (picked.length >= limit) break;
  }
  const results = picked.map((s, i) => {
    const r = s.r;
    return {
      rank: i + 1,
      id: `${r.sermon_id}#${r.idx}`,
      speaker: r.speaker_zh,
      sermon_id: r.sermon_id,
      title: r.title_zh || r.title_en,
      title_original: r.title_en || '',
      date: r.date || '',
      scripture: r.scripture_raw || '',
      lang: r.lang,
      passage: cut(r.text, 2600),
      gist_zh: r.gist || '',
      topics: s.ctopics.map((t) => ({ id: t, zh: byId.get(t)?.zh || t })),
      refs: safeJson(r.refs, []).slice(0, 8),
      source_url: r.source_url || '',
      tingdao_url: r.tingdao_url || '',
      has_audio: !!r.has_audio,
      cite: shortCite(r) + `（第 ${r.idx} 段）`,
      score: Math.round(s.score * 100) / 100,
    };
  });
  // 争议议题：检索主题或结果里多次出现的议题
  const topicCount = new Map();
  for (const x of results) for (const t of x.topics) topicCount.set(t.id, (topicCount.get(t.id) || 0) + 1);
  const contestedIds = new Set(detected.filter((t) => t.contested).map((t) => t.id));
  for (const [tid, n] of topicCount) if (n >= 2 && byId.get(tid)?.contested) contestedIds.add(tid);
  const stances = contestedIds.size ? await loadStances(db, [...contestedIds], byId) : [];
  // 顺着关联带出相邻主题与经文：问到的主题权重高，结果里反复出现的主题次之；已经在结果里的主题不重复列
  const seeds = new Map(detected.map((t) => [t.id, 3]));
  for (const [tid, n] of topicCount) seeds.set(tid, (seeds.get(tid) || 0) + Math.min(n, 3) * 0.5);
  const shown = new Set([...detIds, ...[...topicCount].filter(([, n]) => n >= 2).map(([t]) => t)]);
  const related = relatedClues(byId, { seeds, chapters: refs.map((r) => `${r.book}.${r.ch}`), contestedOk: contestedIds.size > 0, exclude: shown });
  return {
    found: true,
    query: q,
    detected_topics: detected.map((t) => ({ id: t.id, zh: t.zh, contested: !!t.contested })),
    detected_refs: refs.map(refLabel),
    count: results.length,
    results,
    contested_topics: [...contestedIds].map((id) => ({ id, zh: byId.get(id)?.zh || id, note: byId.get(id)?.note || '' })),
    stances,
    related,
  };
}

function notFound(q, detected, refs, topics) {
  return {
    found: false,
    query: q,
    detected_topics: detected.map((t) => ({ id: t.id, zh: t.zh })),
    detected_refs: refs.map(refLabel),
    count: 0,
    results: [],
    message: '资料库里没有找到与这个问题实质相关的讲道原文。请如实告诉用户「没有找到」，不要凭记忆补充讲员观点；可以建议换个问法，或从主题表里选一个相关主题。',
    topic_hint: topics.slice(0, 12).map((t) => t.zh),
  };
}

async function loadStances(db, topicIds, byId) {
  const tl = topicIds.map((t) => `'${String(t).replace(/'/g, '')}'`).join(',');
  const { results } = await db.prepare(`select topic,speaker,summary,evidence from stances where topic in (${tl}) order by topic, speaker`).all();
  return results.map((r) => ({ topic: r.topic, topic_zh: byId.get(r.topic)?.zh || r.topic, speaker: r.speaker, summary: r.summary, evidence: safeJson(r.evidence, []) }));
}

function safeJson(s, d) {
  try {
    return JSON.parse(s);
  } catch {
    return d;
  }
}

function cardOf(s) {
  return {
    id: s.id,
    speaker: s.speaker_zh,
    date: s.date || '',
    title: s.title_zh || s.title_en,
    title_original: s.title_en || '',
    series: s.series || '',
    scripture: s.scripture_raw || '',
    main_passage: s.main_passage || '',
    thesis: s.thesis,
    outline: safeJson(s.outline, []),
    key_verses: safeJson(s.key_verses, []),
    applications: safeJson(s.applications, []),
    source_url: s.source_url || '',
    tingdao_url: s.tingdao_url || '',
    has_audio: !!s.has_audio,
    lang: s.lang,
    cite: shortCite(s),
  };
}

export async function getSermonCard(db, id) {
  const sid = String(id || '').trim().replace(/#\d+$/, '');
  const { results } = await db.prepare('select * from sermons where id=?1').bind(sid).all();
  if (!results.length) return { found: false, message: `资料库里没有这篇讲道（${sid}）。` };
  const topics = await loadTopics(db);
  const byId = new Map(topics.map((t) => [t.id, t]));
  const { results: tp } = await db.prepare('select topic, level from sermon_topics where sermon_id=?1').bind(sid).all();
  const { results: ch } = await db.prepare('select idx, gist, topics, refs from chunks where sermon_id=?1 order by idx').bind(sid).all();
  return {
    found: true,
    card: cardOf(results[0]),
    topics: tp.map((t) => ({ id: t.topic, zh: byId.get(t.topic)?.zh || t.topic, level: t.level })),
    blocks: ch.map((c) => ({ n: c.idx, gist_zh: c.gist, topics: safeJson(c.topics, []), refs: safeJson(c.refs, []) })),
    tip: '要读某一段原文，用 search_theology_library 检索，或打开 source_url。',
  };
}

export async function getTopic(db, idOrName) {
  const topics = await loadTopics(db);
  const want = String(idOrName || '').trim();
  const t = topics.find((x) => x.id === want) || topics.find((x) => x.zh === want) || topics.find((x) => x.zh.includes(want) && want.length >= 2);
  if (!t) return { found: false, message: '没有这个主题。', topics: topics.map((x) => ({ id: x.id, zh: x.zh, group: x.grp, contested: !!x.contested })) };
  const { results: row } = await db.prepare('select overview from topics where id=?1').bind(t.id).all();
  const { results: ss } = await db
    .prepare(`select s.id,s.speaker,s.speaker_zh,s.date,s.title_zh,s.title_en,s.thesis,s.scripture_raw,s.source_url,s.tingdao_url,s.has_audio
              from sermon_topics st join sermons s on s.id=st.sermon_id where st.topic=?1 and st.level='core' order by s.date desc limit 40`)
    .bind(t.id).all();
  const perSpeaker = new Map();
  const picked = [];
  for (const s of ss) {
    const n = perSpeaker.get(s.speaker) || 0;
    if (n >= 4) continue;
    perSpeaker.set(s.speaker, n + 1);
    picked.push({ id: s.id, speaker: s.speaker_zh, date: s.date || '', title: s.title_zh || s.title_en, thesis: s.thesis, cite: shortCite(s) });
  }
  const { results: cnt } = await db.prepare('select count(*) as n from sermon_topics where topic=?1').bind(t.id).all();
  const stances = t.contested ? await loadStances(db, [t.id], new Map([[t.id, t]])) : [];
  const related = topicClues(new Map(topics.map((x) => [x.id, x])), t.id);
  return {
    found: true,
    related,
    topic: { id: t.id, zh: t.zh, group: t.grp, contested: !!t.contested, note: t.note },
    sermon_count: cnt[0]?.n || 0,
    overview_md: row[0]?.overview || '',
    sermons: picked,
    stances,
  };
}

export async function listTopics(db) {
  const topics = await loadTopics(db);
  const { results } = await db.prepare('select topic, count(*) as n from sermon_topics group by topic').all();
  const n = new Map(results.map((r) => [r.topic, r.n]));
  return { topics: topics.map((t) => ({ id: t.id, zh: t.zh, group: t.grp, contested: !!t.contested, sermons: n.get(t.id) || 0 })) };
}

export async function getChapter(db, ref) {
  const k = parseChapterKey(ref);
  if (!k) return { found: false, message: '没有识别出章节，请用「罗马书 8」或 ROM.8 这样的写法。' };
  const key = `${k.book}.${k.ch}`;
  const { results } = await db
    .prepare(`select s.id,s.speaker_zh,s.date,s.title_zh,s.title_en,s.thesis,s.scripture_raw,s.source_url,s.tingdao_url,s.has_audio, ci.kind, ci.rank
              from chapter_index ci join sermons s on s.id=ci.sermon_id where ci.chapter=?1 order by ci.rank limit 30`)
    .bind(key).all();
  let rows = results;
  let note;
  if (!rows.length) {
    // 本章没有直接引到它的讲道：借同卷最近的章（标 kind=near），不返回空
    const r = await db
      .prepare(`select s.id,s.speaker_zh,s.date,s.title_zh,s.title_en,s.thesis,s.scripture_raw,s.source_url,s.tingdao_url,s.has_audio, 'near' as kind, ci.rank
                from chapter_index ci join sermons s on s.id=ci.sermon_id where ci.chapter like ?1
                order by abs(cast(substr(ci.chapter, instr(ci.chapter,'.')+1) as int) - ?2), ci.rank limit 10`)
      .bind(`${k.book}.%`, Number(k.ch)).all();
    rows = r.results;
    if (rows.length) note = '本章没有直接讲解它的讲道，以下是同卷相邻章节的讲道。';
  }
  return {
    found: rows.length > 0,
    chapter: key,
    label: `${BOOK_ZH[k.book] || k.book} ${k.ch} 章`,
    ...(note ? { note } : {}),
    related: relatedClues(new Map((await loadTopics(db)).map((x) => [x.id, x])), { chapters: [key] }),
    sermons: rows.map((s) => ({ id: s.id, speaker: s.speaker_zh, date: s.date || '', title: s.title_zh || s.title_en, thesis: s.thesis, kind: s.kind, has_audio: !!s.has_audio, cite: shortCite(s) })),
  };
}

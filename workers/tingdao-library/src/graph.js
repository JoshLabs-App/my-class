// 「顺着关联带出相邻主题与经文」：检索 / 主题综述 / 章节三个接口在结果旁边附一份 related 线索。
// 数据来自 graph.generated.js（scripts/library/relations_build.py 生成：主题共现、各主题最常引用的经文、各章最常讲到的主题）。
// 线索只是继续查的方向，不是讲员观点也不是检索到的原文；不含链接，所以不会被当成出处。
import { GRAPH } from './graph.generated.js';
import { BOOK_ZH } from './refs.js';

export const RELATED_NOTE = '这是顺着关联带出的相邻线索（只是继续检索的方向），不是讲员观点，也不是已检索到的原文。要引用，请先用 search_theology_library 按线索再查，查不到就如实说没有找到，不要凭记忆补充。';

const MAX_TOPICS = 4;
const MAX_SCRIPTURES = 5;

/**
 * seeds: Map<topicId, weight>（用户问到 / 结果里常出现的主题）；chapters: ['ROM.8', ...]
 * contestedOk：本次问题本来就涉及争议议题，相邻线索里才可以出现争议议题（并标出来）
 */
export function relatedClues(byId, { seeds = new Map(), chapters = [], contestedOk = false, exclude = new Set() } = {}) {
  const score = new Map();
  const why = new Map();
  const add = (id, s, reason) => {
    if (exclude.has(id) || !byId.get(id)) return;
    if (byId.get(id).contested && !contestedOk) return;
    score.set(id, (score.get(id) || 0) + s);
    if (!why.has(id)) why.set(id, reason);
  };
  for (const [seed, w] of seeds) {
    const base = byId.get(seed);
    (GRAPH.rel[seed] || []).forEach(([b, n], r) => add(b, (w * (n >= 20 ? 1 : 0.7)) / (1 + r * 0.25), `和「${base?.zh || seed}」常在同一篇讲道里一起讲（${n} 篇）`));
  }
  for (const ch of chapters) {
    (GRAPH.ch[ch] || []).forEach((t, r) => add(t, 1.2 / (1 + r * 0.3), `${chapterLabel(ch)}的讲道常讲到这个主题`));
  }
  const topics = [...score.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_TOPICS)
    .map(([id]) => ({ id, zh: byId.get(id).zh, contested: !!byId.get(id).contested, why: why.get(id) }));
  const scriptures = [];
  const seen = new Set();
  const push = (ref, reason) => {
    if (scriptures.length < MAX_SCRIPTURES && !seen.has(ref)) {
      seen.add(ref);
      scriptures.push({ ref, why: reason });
    }
  };
  // 用户问的是某段经文：先放前后章，再放主题最常引用的经文
  for (const ch of chapters.slice(0, 2)) {
    const [book, n] = ch.split('.');
    const z = BOOK_ZH[book];
    if (z && Number(n) > 1) push(`${z} ${Number(n) - 1} 章`, `${chapterLabel(ch)}的前一章`);
    if (z) push(`${z} ${Number(n) + 1} 章`, `${chapterLabel(ch)}的后一章`);
  }
  const seedOrder = [...seeds.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  for (const seed of seedOrder.slice(0, 3)) for (const ref of (GRAPH.scr[seed] || []).slice(0, 2)) push(ref, `「${byId.get(seed)?.zh || seed}」讲道里最常引用`);
  return { note: RELATED_NOTE, topics, scriptures };
}

function chapterLabel(ch) {
  const [book, n] = ch.split('.');
  return `${BOOK_ZH[book] || book} ${n} 章`;
}

/** 主题 id → 它自己的相邻线索（主题综述接口用） */
export function topicClues(byId, topicId) {
  const t = byId.get(topicId);
  return relatedClues(byId, { seeds: new Map([[topicId, 3]]), contestedOk: !!t?.contested, exclude: new Set([topicId]) });
}

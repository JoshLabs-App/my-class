// 搜索框「边输入边出结果」：整份讲道索引（每篇一条）读进内存，模糊匹配后返回。
// 容错：简繁（逐字对照）、中英、错字（二元组重叠）、英文拼错（编辑距离 1~2）、经文写法（约3:16 / 约翰福音三章 / John 3:16 / Jn3.16）。
// 不用 D1、不用向量，零额外费用。索引由 scripts/library/export_suggest.py 导出到 R2 library/suggest-index.json。
import { PY_CHARS, PY_SYL } from './pinyin.generated.js';
import { T2S_FROM, T2S_TO } from './t2s.generated.js';
import { BOOK_CODES, BOOK_ZH, bookByExactName, parseRefs } from './refs.js';

const T2S = new Map();
for (let i = 0; i < T2S_FROM.length; i++) T2S.set(T2S_FROM[i], T2S_TO[i]);
const CJK = /[㐀-鿿]/;
const LATIN = /[a-z0-9]/;

// 同音 / 近音字：拼音去声调，再合并常见的南方口音混淆（zh/z ch/c sh/s、n/l、ang/an eng/en ing/in）
const PY = new Map();
{
  const syl = PY_SYL.split(' ');
  for (let i = 0; i < PY_CHARS.length; i++) {
    PY.set(PY_CHARS[i], syl[i].replace(/^zh/, 'z').replace(/^ch/, 'c').replace(/^sh/, 's').replace(/^n(?=[aeiouü])/, 'l').replace(/ang$/, 'an').replace(/eng$/, 'en').replace(/ing$/, 'in'));
  }
}
// 形近字：同一组当成同一个字
const SHAPE_GROUPS = ['己已巳', '末未', '戊戌戍', '日曰', '土士', '干千于', '夫天', '大太犬', '人入', '刀力', '目自', '白百', '贝见', '午牛', '间问闻', '辩辨辫', '买卖', '拔拨', '采菜', '恩思', '往住', '侍待', '候侯', '治冶', '题提', '洗冼', '徒徙', '祷祝', '祈折', '灵炅', '悔侮', '改攻', '义乂', '诫戒', '诲海', '约钓', '翰瀚', '贤坚', '婚昏', '姻困', '恕怒', '洁结', '浸侵', '灾炎', '圣呈', '赎续', '赦救', '逾愉', '渝愉', '祭察'];
const SHAPE = new Map();
for (const g of SHAPE_GROUPS) for (const c of g) if (!SHAPE.has(c)) SHAPE.set(c, g[0]);
const shapeStr = (s) => Array.from(s, (c) => SHAPE.get(c) || c).join('');
function phonPairs(s) {
  const out = new Set();
  for (let i = 0; i < s.length - 1; i++) {
    const a = PY.get(s[i]);
    const b = PY.get(s[i + 1]);
    if (a && b) out.add(`${a}|${b}`);
  }
  return out;
}

/** 逐字规范化：繁→简、全角→半角、大写→小写、标点→空格；长度和位置与原文一一对应（高亮要用） */
export function norm(s) {
  let out = '';
  for (const ch of String(s || '')) {
    let c = T2S.get(ch) || ch;
    if (c.length !== 1 || c.charCodeAt(0) > 0x7f) {
      const k = c.normalize('NFKC');
      c = k.length === 1 ? k : c;
    }
    c = c.toLowerCase();
    out += CJK.test(c) || LATIN.test(c) ? c : ' ';
  }
  return out;
}

const CN = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
export function cnNum(s) {
  if (/^\d+$/.test(s)) return Number(s);
  let n = 0;
  let cur = 0;
  for (const ch of s) {
    if (ch === '百') {
      n += (cur || 1) * 100;
      cur = 0;
    } else if (ch === '十') {
      n += (cur || 1) * 10;
      cur = 0;
    } else if (ch in CN) cur = cur * 10 + CN[ch];
    else return NaN;
  }
  return n + cur;
}

/** 把「约翰福音三章16节」「约3.16」「一百一十九篇」这类写法统一成「约翰福音3:16」，再交给 parseRefs */
const t2sOnly = (s) => Array.from(String(s || ''), (c) => T2S.get(c) || c).join('');
export function normalizeRefText(q) {
  let s = t2sOnly(q).replace(/[：﹕]/g, ':').replace(/[－–—~～至到]/g, '-');
  s = s.replace(/(?<=[\d零〇一二两三四五六七八九十百])\s*[张掌障彰漳]/g, '章').replace(/(?<=[\d零〇一二两三四五六七八九十百])\s*[偏遍]/g, '篇');
  s = s.replace(/[零〇一二两三四五六七八九十百]+(?=\s*[章篇节])/g, (m) => String(cnNum(m)));
  s = s.replace(/(\d+)\s*[章篇]\s*(\d+)\s*节?/g, '$1:$2').replace(/(\d)\.(\d)/g, '$1:$2').replace(/(\d+)\s*[章篇节]/g, '$1').replace(/(?<=[A-Za-z\u4e00-\u9fff])\s*(\d{1,3})\s+(\d{1,3})(?!\d)/g, '$1:$2');
  return s;
}

const ALIASES = {
  mac: ['麦克阿瑟', '约翰麦克阿瑟', '麥克阿瑟', '馬克阿瑟', 'macarthur', 'john macarthur', 'gty'],
  piper: ['派博', '派柏', '约翰派博', 'piper', 'john piper', 'desiring god'],
  gaolu: ['高路', '高路牧师', 'gaolu', 'gao lu'],
};
const ALIAS_NORM = Object.entries(ALIASES).map(([k, v]) => [k, v.map(norm).map((x) => x.trim()).sort((a, b) => b.length - a.length)]);

function speakerOf(token) {
  const t = norm(token).trim();
  if (!t) return null;
  for (const [k, list] of ALIAS_NORM) if (list.includes(t)) return k;
  return null;
}

const bigrams = (s) => {
  const out = [];
  for (let i = 0; i < s.length - 1; i++) if (s[i] !== ' ' && s[i + 1] !== ' ') out.push(s.slice(i, i + 2));
  return out;
};
const words = (s) => s.split(/[^a-z0-9]+/).filter((w) => w.length >= 2);

/** 编辑距离是否 ≤ max（允许相邻互换算 1 次） */
function within(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return false;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length] <= max;
}

export function buildIndex(raw) {
  const topics = raw.topics || {};
  const vocab = new Set();
  const docs = raw.docs.map((d, i) => {
    const tpNames = (d.tp || []).flatMap((id) => (topics[id] ? [topics[id][0], topics[id][1], ...(topics[id][2] || [])] : []));
    const tn = norm(d.t);
    const en = norm(d.e);
    const mn = norm([d.s, d.p, d.b, d.d.slice(0, 4), ...tpNames].join(' '));
    const sn = norm(d.sm);
    for (const w of words(`${tn} ${en} ${mn}`)) vocab.add(w);
    const bref = parseRefs(normalizeRefText(d.b || ''))[0] || null;
    return { i, d, bref, tn, en, mn, sn, tnS: shapeStr(tn), pt: phonPairs(tn), pm: phonPairs(mn), tw: new Set(words(`${tn} ${en}`)), mw: new Set(words(mn)), time: d.d };
  });
  return { docs, vocab: [...vocab], builtAt: raw.built_at, topics };
}

const expandCache = new Map();
function expandWord(idx, w) {
  const hit = expandCache.get(idx.builtAt + w);
  if (hit) return hit;
  const max = w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0;
  const out = new Set([w]);
  for (const v of idx.vocab) {
    if (v === w) continue;
    if (v.startsWith(w) || (max && within(w, v, max)) || (w.length >= 5 && w.startsWith(v) && v.length >= 4)) out.add(v);
  }
  if (expandCache.size > 3000) expandCache.clear();
  expandCache.set(idx.builtAt + w, out);
  return out;
}

const bookMatch = (r, book) => r[0] === book;
function refScore(doc, ref) {
  let best = 0;
  for (const r of doc.d.r || []) {
    if (!bookMatch(r, ref.book)) continue;
    const cited = r[3] === 1;
    if (ref.ch == null) best = Math.max(best, cited ? 3 : 5);
    else if (r[1] <= ref.ch && ref.ch <= r[2]) best = Math.max(best, (cited ? 6 : 10) - (r[2] - r[1] > 3 ? 2 : 0));
  }
  if (best && ref.v1 && doc.bref && doc.bref.book === ref.book && doc.bref.ch === ref.ch) {
    // 主经文落在这一节上：排最前；只写了章的主经文略加分
    if (doc.bref.v1 && doc.bref.v1 <= ref.v1 && ref.v1 <= (doc.bref.v2 || doc.bref.v1)) best += 4 + 2 / (1 + (doc.bref.v2 || doc.bref.v1) - doc.bref.v1);
    else if (!doc.bref.v1) best += 1;
  }
  return best;
}

function bookFromName(q) {
  const t = t2sOnly(String(q || '').trim());
  if (t.length < 2) return null; // 单字简称（约、该、创）太容易和错字混淆，要写全名或带章号
  return bookByExactName(t);
}

export function suggest(idx, params = {}) {
  const t0 = Date.now();
  const limit = Math.min(Math.max(Number(params.limit) || 10, 1), 20);
  const offset = Math.max(Number(params.offset) || 0, 0);
  let q = String(params.q || '').slice(0, 100).trim();
  const filt = { speaker: params.speaker ? speakerOf(params.speaker) || params.speaker.toLowerCase() : null, book: null, topic: params.topic || '', type: params.type || 'all', lang: params.lang || '' };
  if (params.book) filt.book = BOOK_CODES.includes(String(params.book).toUpperCase()) ? String(params.book).toUpperCase() : parseRefs(`${params.book} 1`)[0]?.book || null;

  // 讲员名从查询里拿出来当筛选
  let rest = q;
  for (const [k, list] of ALIAS_NORM) {
    for (const a of list) {
      const re = new RegExp(`(^|\\s)${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`, 'i');
      if (a.length >= 2 && re.test(norm(rest))) {
        filt.speaker = filt.speaker || k;
        rest = rest.replace(new RegExp(a.split('').join('\\s*'), 'i'), ' ');
        break;
      }
    }
  }
  rest = rest.trim();

  // 经文：约3:16 / 约翰福音三章 / John 3:16
  const ntext = normalizeRefText(rest);
  const refs = parseRefs(ntext);
  let refMode = null;
  let text = rest;
  if (refs.length) {
    refMode = refs[0];
    text = ntext.replace(/(?<![A-Za-z0-9])[A-Za-z一-鿿]+\.?\s*\d+(?:\s*:\s*\d+(?:\s*-\s*\d+)?)?/, ' ').trim();
  } else {
    const bk = bookFromName(rest);
    if (bk) {
      refMode = { book: bk, ch: null };
      text = '';
    }
  }
  const nq = norm(text);
  const cjkRuns = nq.match(/[㐀-鿿]+/g) || [];
  const grams = [...new Set(cjkRuns.flatMap(bigrams))];
  const singles = cjkRuns.filter((r) => r.length === 1);
  const qWords = (nq.match(/[a-z0-9]+/g) || []).filter((w) => w.length >= 2);
  const expanded = qWords.map((w, i) => ({ w, set: expandWord(idx, w), last: i === qWords.length - 1 }));
  const units = grams.length + qWords.length + singles.length;
  const hasText = units > 0;

  const hits = [];
  for (const doc of idx.docs) {
    if (filt.speaker && doc.d.p !== filt.speaker) continue;
    if (filt.type === 'audio' && !doc.d.a) continue;
    if (filt.type === 'text' && doc.d.a) continue;
    if (filt.lang && doc.d.l !== filt.lang) continue;
    if (filt.topic && !(doc.d.tp || []).includes(filt.topic)) continue;
    if (filt.book && !(doc.d.r || []).some((r) => r[0] === filt.book)) continue;
    let score = 0;
    let rs = 0;
    if (refMode) {
      rs = refScore(doc, refMode);
      if (!rs) continue;
      score += rs;
    }
    if (hasText) {
      let got = 0;
      const hay = `${doc.tn} ${doc.en}`;
      for (const g of grams) {
        if (hay.includes(g)) got += 3;
        else if (doc.mn.includes(g)) got += 2;
        else if (doc.sn.includes(g)) got += 1;
      }
      for (const s1 of singles) if (hay.includes(s1)) got += 2;
      for (const e of expanded) {
        let b = 0;
        for (const v of e.set) {
          if (doc.tw.has(v)) b = Math.max(b, v === e.w ? 3 : 2.5);
          else if (doc.mw.has(v)) b = Math.max(b, 2);
          if (b === 3) break;
        }
        if (!b && doc.sn.includes(e.w)) b = 1;
        got += b;
      }
      const cov = got / (units * 3);
      const need = units <= 1 ? 0.6 : units === 2 ? 0.5 : 0.4;
      if (cov < need) continue;
      score += cov * 10;
      const phrase = nq.replace(/\s+/g, '');
      if (phrase.length >= 2 && doc.tn.replace(/\s+/g, '').includes(phrase)) score += 4;
      if (phrase.length >= 1 && doc.tn.replace(/\s+/g, '').startsWith(phrase)) score += 2;
    }
    if (!hasText && !refMode && !filt.speaker && !filt.topic && !filt.book && !params.q && filt.type === 'all' && !filt.lang) {
      score = 0;
    }
    if (doc.d.sm) score += 0.3;
    hits.push({ doc, score, rs });
  }
  hits.sort((a, b) => b.score - a.score || (a.doc.time < b.doc.time ? 1 : -1) || a.doc.i - b.doc.i);
  // 精确结果不够：降级到近似（同音 / 近音 / 形近 / 字序错位），排在精确结果后面
  let approxN = 0;
  if (hasText && cjkRuns.some((r) => r.length >= 2) && hits.length < offset + limit) {
    const seen = new Set(hits.map((h) => h.doc.i));
    const extra = approximate(idx, cjkRuns, seen, filt);
    approxN = extra.length;
    hits.push(...extra);
  }
  const page = hits.slice(offset, offset + limit).map(({ doc, approx }) => ({ ...shape(doc, grams, expanded, idx.topics), ...(approx ? { approx: true } : {}) }));
  return { q, total: hits.length, took_ms: Date.now() - t0, ...(approxN ? { fuzzy: true } : {}), items: page, ...(refMode ? { ref: { book: refMode.book, chapter: refMode.ch ?? null } } : {}) };
}

function shape(doc, grams, expanded, topics) {
  const d = doc.d;
  const title = d.t;
  const nt = doc.tn;
  const mark = new Array(nt.length).fill(false);
  for (const g of grams) for (let p = nt.indexOf(g); p >= 0; p = nt.indexOf(g, p + 1)) mark[p] = mark[p + 1] = true;
  for (const e of expanded) {
    for (const v of e.set) for (let p = nt.indexOf(v); p >= 0; p = nt.indexOf(v, p + 1)) for (let k = 0; k < v.length; k++) mark[p + k] = true;
  }
  const hl = [];
  for (let i = 0; i < mark.length; i++) {
    if (!mark[i]) continue;
    let j = i;
    while (j < mark.length && mark[j]) j++;
    hl.push([i, j]);
    i = j;
  }
  const b = d.b || (d.r?.[0] ? `${BOOK_ZH[d.r[0][0]] || d.r[0][0]} ${d.r[0][1]}` : '');
  return { k: d.k, t: title, s: d.s, d: d.d, b, sm: d.sm || '', audio: Boolean(d.a), url: d.u, src: d.o, tp: (d.tp || []).map((id) => topics?.[id]?.[0] || id), hl };
}

/** 近似匹配：每个中文片段（≥2 字）按 同音/近音二元组、形近字二元组、字序错位（字集覆盖且挨得近）打分，取最好的一种 */
function approximate(idx, runs, seen, filt) {
  const grams = [];
  const phon = [];
  const shapes = [];
  for (const r of runs) {
    if (r.length < 2) continue;
    const g = bigrams(r);
    grams.push(...g);
    phon.push(...phonPairs(r));
    shapes.push(...bigrams(shapeStr(r)));
  }
  const full = runs.filter((r) => r.length >= 3);
  const out = [];
  for (const doc of idx.docs) {
    if (seen.has(doc.i)) continue;
    if (filt.speaker && doc.d.p !== filt.speaker) continue;
    if (filt.type === 'audio' && !doc.d.a) continue;
    if (filt.type === 'text' && doc.d.a) continue;
    if (filt.lang && doc.d.l !== filt.lang) continue;
    if (filt.topic && !(doc.d.tp || []).includes(filt.topic)) continue;
    if (filt.book && !(doc.d.r || []).some((r) => r[0] === filt.book)) continue;
    let best = 0;
    if (phon.length) {
      let got = 0;
      for (const p of phon) got += doc.pt.has(p) ? 3 : doc.pm.has(p) ? 2 : 0;
      best = Math.max(best, got / (phon.length * 3));
    }
    if (shapes.length) {
      let got = 0;
      for (const g of shapes) got += doc.tnS.includes(g) ? 3 : 0;
      best = Math.max(best, (got / (shapes.length * 3)) * 0.95);
    }
    for (const r of full) {
      const uniq = [...new Set(r)];
      const pos = uniq.map((c) => doc.tn.indexOf(c)).filter((p) => p >= 0);
      if (pos.length / uniq.length >= 0.75 && pos.length >= 3 && Math.max(...pos) - Math.min(...pos) <= r.length + 3) best = Math.max(best, (pos.length / uniq.length) * 0.85);
    }
    if (best >= 0.6) out.push({ doc, score: best, approx: true });
  }
  out.sort((a, b) => b.score - a.score || (a.doc.time < b.doc.time ? 1 : -1));
  return out;
}

// 分词：中文连续字取相邻两字（二元组），英文取单词。和 scripts/library/export_library.py 的 tok() 必须一致。
const EN_STOP = new Set('a an the of to in on at for and or but is are was were be been being it its this that these those with as by from not no what how why does do did say says said about'.split(' '));

export function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const zh = [];
  const en = [];
  for (const m of s.matchAll(/[㐀-鿿]+|[a-z0-9]+(?:'[a-z]+)?/g)) {
    const w = m[0];
    if (w.charCodeAt(0) >= 0x3400) {
      if (w.length === 1) zh.push(w);
      else for (let i = 0; i < w.length - 1; i++) zh.push(w.slice(i, i + 2));
    } else if (w.length >= 2) {
      en.push(w.replace(/'s$/, ''));
    }
  }
  return { zh, en };
}

// 提问里的虚词：先换成空格，再取二元组，免得「什么时候」「怎样」这类词把不相干的段落搜出来
const ZH_STOP = ['为什么', '是不是', '有没有', '能不能', '可不可以', '什么时候', '怎么样', '什么', '怎么', '怎样', '如何', '是否', '可以', '应该', '一个', '这个', '那个', '我们', '你们', '他们', '请问', '告诉我', '想知道', '讲员', '讲道', '发生', '关于', '认为', '觉得', '怎么看', '的', '了', '是', '吗', '呢', '吧', '在', '有', '和', '与', '及', '或', '对', '会', '能', '要', '我', '你', '他', '她', '它'];
const ZH_STOP_RE = new RegExp(ZH_STOP.join('|'), 'g');

/** 查询词：去掉英文虚词；单个汉字不进索引所以不查（主题命中另算） */
export function queryTerms(text) {
  const { zh, en } = tokenize(String(text || '').replace(ZH_STOP_RE, ' '));
  const zhT = [...new Set(zh.filter((t) => t.length === 2))];
  const enT = [...new Set(en.filter((w) => !EN_STOP.has(w) && w.length >= 3))];
  return { zh: zhT.slice(0, 40), en: enT.slice(0, 20) };
}

export function ftsQuery(terms) {
  const all = [...terms.zh, ...terms.en].map((t) => `"${t.replace(/"/g, '')}"`);
  return all.length ? all.join(' OR ') : '';
}

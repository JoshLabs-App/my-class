/**
 * 构建期性能分包与首页 SSG 预渲染辅助模块：
 * 1. buildCompactCatalog：去重系列默认字段，导出 ~186 KB gzip 紧凑完整目录
 * 2. buildBootCatalog：裁出 ~15 KB gzip 极速首屏启动目录（仅含首页直出、书卷/讲员外壳与 31 天金句窗口）
 * 3. renderHomeSsg：静态预渲染首页首屏骨架与真实最新内容，消除冷访客“正在加载…”白屏等待
 */

const MEDIA_BASE = 'https://td-media.askbible.me';

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const SPEAKER_MAP = {
  gaolu: '高路',
  高牧师: '高路',
  'John MacArthur': '麦克阿瑟',
  麦克阿瑟英文: '麦克阿瑟',
  英文原声: '麦克阿瑟',
  保罗华许: '保罗华许',
  'Paul Washer': '保罗华许',
  钟马田: '钟马田',
  'Martyn Lloyd-Jones': '钟马田',
  司布真: '司布真',
  'Charles Spurgeon': '司布真',
  史普罗: '史普罗',
  'R.C. Sproul': '史普罗',
  陈鸽: '陈鸽',
  孙大中: '孙大中',
  孙宏广: '孙宏广',
  林慈信: '林慈信',
  康来昌: '康来昌',
  刘志雄: '刘志雄',
  陈终道: '陈终道',
  寇绍涵: '寇绍涵',
  唐崇荣: '唐崇荣',
  黄迦勒: '黄迦勒',
  张慕皑: '张慕皑',
  于宏洁: '于宏洁',
  焦源濂: '焦源濂',
  大卫鲍森: '大卫鲍森',
  周联华: '周联华',
  胡恩德: '胡恩德',
  吴勇: '吴勇',
  约翰派博: '约翰派博',
  'John Piper': '约翰派博',
  罗比: '罗比',
  'Robby Gallaty': '罗比',
};

const AVATARS = {
  特会讲员小组: 'panel',
  麦克阿瑟: 'macarthur',
  罗比: 'robbie',
  卡尔: 'karl',
  高路: 'gaolu',
  寇绍涵: 'kou',
  布兰登: 'brandon',
  欧文: 'owen',
  '贾斯汀·彼得斯': 'peters',
  '约翰·麦克阿瑟': 'macarthur',
  '琼妮·艾瑞克森·达达': 'joni',
  'R.C.史鲍尔': 'sproul',
  '康拉德·姆贝韦': 'mbewe',
  '汤姆·彭宁顿': 'pennington',
  '内森·布塞尼茨': 'busenitz',
  '菲尔·约翰逊': 'johnson',
  '约翰·派博': 'piper',
};

const canonSpeaker = (n) => SPEAKER_MAP[n] || n;
const spName = (n) => (canonSpeaker(n) === '高路' ? '高牧师' : canonSpeaker(n));
const absMedia = (p) => (!p ? '' : /^https?:\/\//i.test(p) ? p : `${MEDIA_BASE}/${String(p).replace(/^\/+/, '')}`);
const speakerAvatarUrl = (teacher) => {
  const k = Object.keys(AVATARS).find((n) => String(teacher || '').startsWith(n));
  return k ? `/avatars/${AVATARS[k]}-sm.webp` : '';
};

const SVG_SEARCH =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>';
const SVG_PLAY =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" stroke="none" d="M7 4.8v14.4a1 1 0 0 0 1.5.86l11.2-7.2a1 1 0 0 0 0-1.72L8.5 3.94A1 1 0 0 0 7 4.8Z"/></svg>';
const SVG_CHEV =
  '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

function modeVal(arr, fn) {
  const counts = new Map();
  let best = '';
  let bestN = 0;
  for (const x of arr) {
    const v = fn(x);
    if (v === undefined) continue;
    const n = (counts.get(v) || 0) + 1;
    counts.set(v, n);
    if (n > bestN) {
      best = v;
      bestN = n;
    }
  }
  return best;
}

export function buildCompactCatalog(doc) {
  return {
    ...doc,
    compact: 1,
    books: (doc.books || []).map((b) => ({
      ...b,
      series: (b.series || []).map((s) => {
        const ls = s.lessons || [];
        const def = [
          modeVal(ls, (l) => l.teacher),
          modeVal(ls, (l) => l.teacherName),
          modeVal(ls, (l) => l.speakerName),
          modeVal(ls, (l) => l.edition),
        ];
        return {
          ...s,
          _d: def,
          lessons: ls.map((l) => {
            const out = { ...l };
            if (out.teacher === def[0]) delete out.teacher;
            if (out.teacherName === def[1]) delete out.teacherName;
            if (out.speakerName === def[2]) delete out.speakerName;
            if (out.edition === def[3]) delete out.edition;
            if (Array.isArray(out.audioAlts)) {
              out.audioAlts = out.audioAlts.map((a) =>
                a.note ? [a.label, a.audioUrl, a.dur, a.readingKey || '', a.note] : a.readingKey ? [a.label, a.audioUrl, a.dur, a.readingKey] : [a.label, a.audioUrl, a.dur],
              );
            }
            return out;
          }),
        };
      }),
    })),
  };
}

/**
 * 骨架索引包（catalog-zh-index.json）：books 仅保留元数据 + series 骨架（id/teacher/lessonCount/聚合讲员 sp），
 * lessons 全部拆到按卷分片 data/v2/books/<key>.json。索引体积不随课程数增长，课级明细按需加载。
 * shards 表（bookKey→sha256）内嵌在索引里，运行时按 sha 增量拉取（IDB 已缓存且 sha 一致的卷零流量）。
 */
export function buildIndexCatalog(doc) {
  const shards = {};
  for (const b of doc.books || []) {
    if ((b.series || []).some((s) => (s.lessons || []).length)) shards[b.key] = ''; // 占位，sha 由 build.mjs 回填
  }
  return {
    schemaVersion: doc.schemaVersion,
    generatedAt: doc.generatedAt,
    index: 1,
    shards,
    aliases: doc.aliases || {},
    sourceOrgs: doc.sourceOrgs || {},
    speakers: doc.speakers || [],
    readingModules: doc.readingModules || [],
    topics: doc.topics || [],
    verses: doc.verses || [],
    // 按章目录（chapterView）随课程变多，留在各卷分片里，不进索引
    books: (doc.books || []).map(({ chapterView: _chapterView, ...b }) => ({
      ...b,
      series: (b.series || []).map((s) => {
        const ls = s.lessons || [];
        const sp = [...new Set(ls.map((l) => l.speakerName).filter(Boolean))];
        const out = {
          id: s.id,
          teacher: s.teacher,
          shortTeacher: s.shortTeacher,
          lessonCount: ls.length,
        };
        if (s.flat) out.flat = true;
        if (s.speakerName) out.speakerName = s.speakerName;
        if (sp.length) out.sp = sp;
        return out;
      }),
    })),
  };
}

/** 单卷分片：该卷全部 series 的紧凑 lessons（复用 buildCompactCatalog 的 _d/audioAlts 去重），运行时 expandCompactDoc 无损还原。 */
export function buildBookShard(doc, bookKey) {
  const b = (doc.books || []).find((x) => x.key === bookKey);
  if (!b) return null;
  const compact = buildCompactCatalog({ schemaVersion: doc.schemaVersion, books: [b] }); // 机构说明只在索引里放一份
  return { ...compact, shard: 1, key: bookKey };
}

function collectBootTargets(doc) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const cutoffIso = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
  let latest = null;
  let latestHope = null;
  let hopeCount = 0;
  const recent = [];

  for (const b of doc.books || []) {
    for (const s of b.series || []) {
      for (const l of s.lessons || []) {
        if (l.hope) {
          hopeCount++;
          if (!latestHope || (l.day || '') > (latestHope.day || '')) latestHope = l;
        }
        if (b.category !== '笔记' && l.day && l.audioUrl) {
          if (l.day <= todayIso && (!latest || l.day > latest.day)) latest = { ...l, bookName: b.name };
          if (l.day >= cutoffIso && l.day <= todayIso) recent.push([l.day, l]);
        }
      }
    }
  }
  recent.sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
  const keepIds = new Set();
  if (latest) keepIds.add(latest.id);
  if (latestHope) keepIds.add(latestHope.id);
  for (const [, l] of recent.slice(0, 8)) keepIds.add(l.id);
  return { latest, latestHope, hopeCount, keepIds };
}

export function buildBootCatalog(doc) {
  const allVerses = doc.verses || [];
  const totalV = allVerses.length;
  const now = new Date();
  const dayIdx = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(now.getUTCFullYear(), 0, 1)) / 86_400_000);
  const winLen = Math.min(totalV, 31);
  const baseIdx = totalV ? ((dayIdx - 2) % totalV + totalV) % totalV : 0;
  const verses = [];
  for (let i = 0; i < winLen; i++) verses.push(allVerses[(baseIdx + i) % totalV]);

  const { hopeCount, keepIds } = collectBootTargets(doc);
  const usedOrgKeys = new Set();

  const slimLesson = (l) => {
    if (l.src?.[0]) usedOrgKeys.add(l.src[0]);
    const out = {
      id: l.id,
      key: l.key,
      idx: l.idx,
      title: l.title,
      edition: l.edition,
      teacher: l.teacher,
      teacherName: l.teacherName,
      speakerName: l.speakerName,
    };
    if (l.short) out.short = l.short;
    if (l.hope) out.hope = l.hope;
    if (l.day) out.day = l.day;
    if (l.audioUrl) out.audioUrl = l.audioUrl;
    if (l.audioDur) out.audioDur = l.audioDur;
    if (l.startSec) out.startSec = l.startSec;
    if (l.cover) out.cover = l.cover;
    if (l.src) out.src = l.src;
    return out;
  };

  const books = (doc.books || []).map((b) => {
    const outB = {
      key: b.key,
      slug: b.slug,
      category: b.category,
      name: b.name,
      initial: b.initial,
      lessonCount: b.lessonCount,
      series: (b.series || []).map((s) => {
        const ls = s.lessons || [];
        const slim = ls.filter((l) => keepIds.has(l.id)).map(slimLesson);
        const sOut = {
          id: s.id,
          teacher: s.teacher,
          shortTeacher: s.shortTeacher,
          lessonCount: ls.length,
          speakerName: ls[0]?.speakerName || '',
          lessons: slim,
        };
        if (s.flat) sOut.flat = true;
        return sOut;
      }),
    };
    if (b.shortId != null) outB.shortId = b.shortId;
    if (b.cover) outB.cover = b.cover;
    if (b.added) outB.added = b.added;
    if (b.albumRank != null) outB.albumRank = b.albumRank;
    if (b.earliestDate) outB.earliestDate = b.earliestDate;
    if (b.latestDate) outB.latestDate = b.latestDate;
    return outB;
  });

  const sourceOrgs = {};
  for (const k of usedOrgKeys) {
    if (doc.sourceOrgs?.[k]) sourceOrgs[k] = doc.sourceOrgs[k];
  }

  return {
    schemaVersion: doc.schemaVersion,
    generatedAt: doc.generatedAt,
    boot: 1,
    hopeCount,
    verseBaseIdx: baseIdx,
    verseTotal: totalV,
    aliases: {},
    sourceOrgs,
    speakers: doc.speakers || [],
    readingModules: doc.readingModules || [],
    topics: doc.topics || [],
    verses,
    books,
  };
}

function ssgSpeakerMark(teacher, size) {
  const src = speakerAvatarUrl(teacher);
  const img = src ? `<img src="${esc(src)}" alt="" decoding="async" onerror="this.remove()" />` : '';
  return `<div class="speaker-mark" style="width:${size}px;height:${size}px;font-size:${size * 0.5}px" aria-hidden="true">${esc([...teacher][0] || '')}${img}</div>`;
}

function ssgCover(char, size, category) {
  return `<div class="cover" data-cat="${esc(category)}" style="width:${size}px;height:${size}px;border-radius:${size * 0.21}px" aria-hidden="true"><span style="font-size:${size * 0.5}px">${esc(char)}</span></div>`;
}

function ssgBookCover(b, size = 44) {
  if (!b.cover) return ssgCover(b.initial, size, b.category);
  return `<div class="cover" data-cat="${esc(b.category)}" style="width:${size}px;height:${size}px;border-radius:${size * 0.21}px" aria-hidden="true"><span style="font-size:${size * 0.5}px">${esc(b.initial)}</span><img class="cover-img" src="${esc(absMedia(b.cover))}" alt="" loading="lazy" decoding="async" onerror="this.remove()" /></div>`;
}

function ssgRow({ href, title, caption, badge, lead, trail }) {
  return `<a class="row" href="${href}">${lead || ''}<div class="row-main"><div class="row-title"><span>${esc(title)}</span>${badge ? `<span class="badge">${esc(badge)}</span>` : ''}</div>${caption ? `<div class="row-caption">${esc(caption)}</div>` : ''}</div>${trail || ''}</a>`;
}

export function renderHomeSsg(doc, assetVersion) {
  const navbarHtml = `<img class="wordmark" data-ssg="1" src="/app/wordmark-ink.webp?v=${assetVersion}" alt="听到" decoding="async" /><div class="nav-spacer"></div><a class="icon-btn" href="#/search" aria-label="搜索">${SVG_SEARCH}</a>`;
  let html = `<p class="tagline">信道是从听道而来，听道是从神的话语而来 · 罗 10:17</p>`;

  const verses = doc.verses || [];
  if (verses.length) {
    const now = new Date();
    const dayIdx = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(now.getUTCFullYear(), 0, 1)) / 86_400_000);
    const pair = verses[dayIdx % verses.length];
    if (pair) {
      html += `<section class="verse"><p class="verse-label">每日一句</p><p class="verse-text">${esc(pair[1])}</p><p class="verse-ref">${esc(pair[0])}</p></section>`;
    }
  }

  const { latest, latestHope, hopeCount } = collectBootTargets(doc);
  if (latest) {
    const heroTitle = latest.title.startsWith('第') ? `${latest.bookName} ${latest.title}` : latest.title;
    html += `<section class="hero"><p class="hero-sub">最新讲道 · ${esc(spName(latest.speakerName))}</p><h2 class="hero-title">${esc(heroTitle)}</h2><p class="hero-sub">${esc([latest.day, latest.edition].filter(Boolean).join(' · '))}</p><a class="btn" href="#/lesson/${latest.key}">${SVG_PLAY} 开始听</a></section>`;
  }

  const sunRows = [];
  const years = (doc.books || []).filter((b) => b.category === '主日');
  if (years.length) {
    const n = years.reduce((a, b) => a + b.lessonCount, 0);
    const maxDay = years.map((b) => b.latestDate).filter(Boolean).sort().pop();
    sunRows.push(ssgRow({ href: '#/gaolu', title: '高牧师 · 主日讲道', caption: `${years.length} 个年份 · ${n} 篇${maxDay ? ` · 最新 ${maxDay}` : ''}`, lead: ssgSpeakerMark('高路', 44), trail: SVG_CHEV }));
  }
  if (latestHope) {
    sunRows.push(ssgRow({ href: '#/hope', title: '希望圣经教会 · 主日讲道', caption: `${hopeCount} 篇 · 最新 ${[latestHope.day, latestHope.title].filter(Boolean).join(' ')}`, lead: ssgCover('望', 44, '主日'), trail: SVG_CHEV }));
  }
  if (sunRows.length) html += `<h2 class="section-title">主日讲道</h2><section class="card">${sunRows.join('')}</section>`;

  const newAlbums = (doc.books || [])
    .filter((b) => b.category === '系列' && b.added)
    .sort((a, b) => (a.added < b.added ? 1 : a.added > b.added ? -1 : 0))
    .slice(0, 6);
  if (newAlbums.length) {
    const tiles = newAlbums
      .map((b) => {
        const m = /^\d{4}-(\d\d)-(\d\d)/.exec(b.added);
        const flat = Boolean(b.series?.[0]?.flat);
        const cap = m ? `${Number(m[1])} 月 ${Number(m[2])} 日上架 · ${b.lessonCount} ${flat ? '场' : '课'}` : `${b.lessonCount} 课`;
        const img = b.cover ? `<img class="cover-img" src="${esc(absMedia(b.cover))}" alt="" loading="lazy" decoding="async" onerror="this.remove()" />` : '';
        return `<a class="album" href="#/book/${b.key}"><div class="cover album-art" data-cat="系列" aria-hidden="true"><span>${esc(b.initial)}</span>${img}</div><strong>${esc(b.name)}</strong><span>${esc(cap)}</span></a>`;
      })
      .join('');
    html += `<h2 class="section-title between"><span>新上架</span><a class="section-more" href="#/albums?tab=new">看更多</a></h2><div class="album-shelf">${tiles}</div>`;
  }

  const speakers = (doc.speakers || []).slice(0, 4);
  if (speakers.length >= 2) {
    const spHtml = speakers
      .map((s) =>
        ssgRow({
          href: `#/speaker/${s.key}`,
          title: spName(canonSpeaker(s.name)) || s.fullName,
          caption: `${(s.books || []).slice(0, 3).join('、')}${(s.books || []).length > 3 ? ` 等 ${s.books.length} 卷` : ''} · ${s.lessonCount} 课`,
          lead: ssgSpeakerMark(canonSpeaker(s.name), 64),
          trail: SVG_CHEV,
        }),
      )
      .join('');
    html += `<h2 class="section-title between"><span>讲员</span><a class="text-btn" href="#/speakers">全部讲员</a></h2><section class="card">${spHtml}</section>`;
  }

  const starters = ['创世记', '约翰福音', '罗马书']
    .map((n) => (doc.books || []).find((b) => b.name === n && b.category !== '英文'))
    .filter(Boolean);
  if (starters.length) {
    html +=
      `<h2 class="section-title">从一卷书开始</h2><section class="card">` +
      starters.map((b) => ssgRow({ href: `#/book/${b.key}`, title: b.name, caption: `${(b.series || []).length} 个系列 · ${b.lessonCount} 课`, lead: ssgBookCover(b), trail: SVG_CHEV })).join('') +
      `</section>`;
  }

  return { navbarHtml, viewHtml: html };
}

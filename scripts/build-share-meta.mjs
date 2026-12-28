/**
 * 分享链接预览用的「课 key → [标题, 第二行, 预览图?]」表（预览图：封面 → 讲员卡 → 不写 = App 图，D-27），构建时写进 dist/data/share-meta.json，
 * 由 functions/index.js 在服务器端填进 og 标签（微信等抓预览不跑 JS）。见 docs/DECISIONS.md D-3。
 *
 * v2 重构后彻底去除 vm.runInContext 抠 app.js 源码，直接采用确定性纯函数。
 */
import fs from 'node:fs';
import path from 'node:path';

const DUPLICATED_ROUNDS = new Set(['彼得前后书', '使徒行传']);
// 与配音室 src/canon.mjs MIXED_TEACHER_SERIES 保持一致：潘立群代讲的约翰福音上10、下2
// 按官网顺序并入高路牧师系列重编号（第10课、第14课），不单独成系列。
const MIXED_TEACHER_SERIES = [
  { category: '新约', name: '约翰福音', seriesTeacher: '高路牧师', guestTeachers: new Set(['潘立群']) },
];
function seriesTeacherFor(book, lesson) {
  const rule = MIXED_TEACHER_SERIES.find((r) => r.category === book.category && r.name === book.name);
  if (rule && (lesson.teacherName === rule.seriesTeacher || rule.guestTeachers.has(lesson.teacherName))) {
    return rule.seriesTeacher;
  }
  return lesson.teacherName;
}
const KEY_ALIASES = { '1do13ct': 'vxawws', '1p6zq7l': '1moscji', '19m5q1b': '1lssmvp' };
const SPEAKER_AVATAR = {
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
};

function hashKey(s) {
  let h = 0x811c9dc5;
  const str = String(s);
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

const bookKey = (b) => hashKey(`${b.category}|${b.name}`);
const epOf = (l) => {
  const m = /第\s*(\d+)\s*场/.exec(l.label);
  return m ? Number(m[1]) : null;
};
const fullTitle = (b, l) => (l.title.startsWith('第') ? `${b.name} ${l.title}` : l.title);

function audioStem(u) {
  if (!u) return '';
  const p = String(u).split(/[?#]/)[0];
  const file = p.slice(p.lastIndexOf('/') + 1);
  let name = file;
  try {
    name = decodeURIComponent(file);
  } catch {}
  return name.replace(/\.(mp3|m4a|aac|wav|ogg)$/i, '');
}

const lessonId = (l) => audioStem(l.audioUrl) + (l.lesson || '') + (l.date || '') + (l.teacher || '');
const displayDate = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !v.startsWith('1900-') ? v : null);

function makeLesson(raw, speaker, speakerLabel) {
  const label = raw.displayLabel ?? raw.lesson;
  const teacherRaw = String(raw.teacher || '').replace(/ /g, '').replace(/牧師/g, '牧师');
  return {
    raw,
    id: lessonId(raw),
    label,
    title: String(label).replace(/^第(\d+)课$/, '第 $1 课'),
    day: displayDate(raw.date),
    teacher: raw.teacher || '',
    teacherName: teacherRaw || '未署名',
    speakerName:
      speakerLabel ||
      { kou: '寇绍涵', macarthur: '麦克阿瑟', 'gty-en': '麦克阿瑟英文', hope: '罗比' }[speaker] ||
      '高路',
    cover: raw.cover || null,
  };
}

function makeBook(b, lessons, extra = {}) {
  const name = String(b.title).split(' – ')[0].replace(/ /g, '');
  return {
    title: b.title,
    slug: b.slug,
    category: b.category,
    lessonCount: extra.lessonCount ?? b.lessonCount ?? lessons.length,
    latestDate: displayDate(extra.latestDate ?? b.latestDate),
    earliestDate: displayDate(extra.earliestDate ?? b.earliestDate),
    speaker: b.speaker || null,
    name,
    lessons,
  };
}

function groupBy(list, keyFn) {
  const m = new Map();
  for (const x of list) {
    const k = keyFn(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

function dropRepeatedRound(lessons) {
  let last = 0;
  const out = [];
  for (const l of lessons) {
    const m = String(l.label).match(/^第(\d+)课/);
    const n = m ? Number(m[1]) : null;
    if (n != null && n < last) break;
    if (n != null) last = n;
    out.push(l);
  }
  return out;
}

function renumber(b0) {
  let b = b0;
  if (DUPLICATED_ROUNDS.has(b.name)) {
    const kept = new Set();
    for (const ls of groupBy(b.lessons, (l) => l.teacherName).values()) {
      dropRepeatedRound(ls).forEach((l) => kept.add(l.id));
    }
    const ls = b.lessons.filter((l) => kept.has(l.id));
    b = { ...b, lessons: ls, lessonCount: ls.length };
  }
  const numbered = /^([上下]\s*\d+|第\d+课.*)$/;
  const redo = new Set();
  for (const [t, ls] of groupBy(b.lessons, (l) => seriesTeacherFor(b, l))) {
    if (ls.every((l) => numbered.test(l.label)) && (ls.some((l) => /[上下]/.test(l.label)) || dropRepeatedRound(ls).length < ls.length)) {
      redo.add(t);
    }
  }
  if (!redo.size) return b;
  const n = {};
  return {
    ...b,
    lessons: b.lessons.map((l) => {
      const t = seriesTeacherFor(b, l);
      if (!redo.has(t)) return l;
      n[t] = (n[t] || 0) + 1;
      return { ...l, label: `第${n[t]}课`, title: `第 ${n[t]} 课` };
    }),
  };
}

function mergeSameName(rawBooks) {
  const groups = new Map();
  for (const b of rawBooks) {
    const lessons = (b.lessons || []).map((l) => makeLesson(l, b.speaker, b.speakerName));
    const book = makeBook(b, lessons);
    const k = `${book.category}|${book.name}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(book);
  }
  return [...groups.values()].map((g) => {
    if (g.length === 1) return g[0];
    const f = g[0];
    const dates = (xs) => xs.filter(Boolean).sort();
    const latest = dates(g.map((x) => x.latestDate));
    const earliest = dates(g.map((x) => x.earliestDate));
    return makeBook(f, g.flatMap((x) => x.lessons), {
      lessonCount: g.reduce((s, x) => s + x.lessonCount, 0),
      latestDate: latest[latest.length - 1] || null,
      earliestDate: earliest[0] || null,
    });
  });
}

export function appLib() {
  return { mergeSameName, renumber, hashKey, bookKey, epOf, fullTitle, lessonId, KEY_ALIASES, SPEAKER_AVATAR };
}

export function buildShareMeta(root) {
  const image = (l) => {
    const cover = l.cover || l.raw?.cover;
    if (cover) return `c:${cover}`;
    const names = Object.keys(SPEAKER_AVATAR);
    const who = names.find((n) => String(l.teacherName).startsWith(n)) || names.find((n) => String(l.speakerName).startsWith(n));
    return who && fs.existsSync(path.join(root, 'public/share', `${SPEAKER_AVATAR[who]}.jpg`)) ? `s:${SPEAKER_AVATAR[who]}` : null;
  };

  const raw = JSON.parse(fs.readFileSync(path.join(root, 'public/data/books-final.json'), 'utf8')).books;
  const dubbed = new Set();
  for (const b of raw) if (/中文配音/.test(b.title)) for (const l of b.lessons || []) dubbed.add(lessonId(l));

  let albums = new Map();
  try {
    albums = new Map(JSON.parse(fs.readFileSync(path.join(root, 'public/data/albums.json'), 'utf8')).albums.map((a) => [a.name, a]));
  } catch {}

  let catalogSpeakers = new Map();
  try {
    const v2 = JSON.parse(fs.readFileSync(path.join(root, 'public/data/v2/catalog-zh.json'), 'utf8'));
    catalogSpeakers = new Map((v2.speakers || []).map((sp) => [sp.name, sp]));
  } catch {}

  const speakerStats = new Map();
  const meta = {};
  for (const b of mergeSameName(raw).map(renumber)) {
    const a = b.category === '系列' || b.category === '笔记' ? albums.get(b.name) : null;
    meta[`b:${bookKey(b)}`] = [b.name, a?.desc || `${b.lessons.length} 篇`, ...(a?.cover ? [`c:${a.cover}`] : [])];
    for (const l of b.lessons) {
      speakerStats.set(l.speakerName, (speakerStats.get(l.speakerName) || 0) + 1);
      const title = fullTitle(b, l).replace(/ · (\d+[:：])/, ` · ${b.name} $1`);
      const sp =
        l.speakerName === '麦克阿瑟英文'
          ? '麦克阿瑟牧师（英文原声）'
          : (l.speakerName.endsWith('牧师') ? l.speakerName : `${l.speakerName}牧师`) + (dubbed.has(l.id) ? '（中文配音）' : '');
      const series = l.teacherName.split('·')[1];
      const where = !series ? b.name : /^第\d+章/.test(series) ? `${b.name} ${series}` : series;
      const img = image(l);
      meta[hashKey(l.id)] = [title, [sp, where, l.day].filter(Boolean).join(' · '), ...(img ? [img] : [])];
    }
  }
  for (const [speakerName, count] of speakerStats.entries()) {
    const spMeta = catalogSpeakers.get(speakerName);
    const displayTitle =
      speakerName === '麦克阿瑟英文' ? '约翰·麦克阿瑟（英文原声）' : spMeta?.fullName || speakerName;
    const lessonCount = spMeta?.lessonCount ?? count;
    const descLine = [`${lessonCount} 课讲道`, spMeta?.info || ''].filter(Boolean).join(' · ');
    const avatarSlug = SPEAKER_AVATAR[spMeta?.fullName] || SPEAKER_AVATAR[speakerName];
    const img =
      avatarSlug && fs.existsSync(path.join(root, 'public/share', `${avatarSlug}.jpg`)) ? `s:${avatarSlug}` : null;
    meta[`s:${hashKey(speakerName)}`] = [displayTitle, descLine, ...(img ? [img] : [])];
  }
  for (const [old, now] of Object.entries(KEY_ALIASES)) for (const p of ['', 'b:']) if (meta[p + now] && !meta[p + old]) meta[p + old] = meta[p + now];
  return meta;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const m = buildShareMeta(path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'));
  const e = Object.entries(m);
  console.log(`${e.length} 课`);
  for (const k of process.argv.slice(2)) console.log(k, m[k]);
}

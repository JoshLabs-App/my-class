// 正反合终版目录引擎：
// 1) IndexedDB 持久缓存全量预编译中文成品包（catalog-zh.json），地下车库断网 100% 零转圈秒开；
// 2) 启动后台仅拉 397 字节 version.json 比对 SHA-256，未更新时 0 流量，有更新时校验 SHA-256 后原子落盘；
// 3) 英文 3,545 课独立按需加载（catalog-en.json）。

import { appAssetPath } from './endpoints.ts';
import { decodeAndVerifyBuf, fetchVerifiedJson, idbRead, idbReadRaw, idbWrite, idbWriteRaw, timeoutSig } from './catalog-io.ts';
import type { BookItem, CatalogZhDoc, LessonItem, ReadingModuleMeta, SeriesItem, SpeakerMeta, VersionManifest } from './types.ts';

const SPEAKER_AVATAR: Record<string, string> = {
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

const SPEAKER_FULL: Record<string, string> = {
  麦克阿瑟: '约翰·麦克阿瑟',
  麦克阿瑟英文: '约翰·麦克阿瑟（英文）',
  罗比: '罗比·西蒙斯',
  卡尔: '卡尔·惠廷斯托尔',
  布兰登: '布兰登·贝克曼',
  欧文: '欧文·库尔维茨',
};

const HANS_MAP: Record<string, string> = Object.fromEntries(
  [...'禱難愛復聖靈門屬勝應誕見證親帶領榮審國潔兒這認識義經樂與為們會說過來對後時從順謙讓實許約傳戰罰饒寬憐憫恆淚價裡長節團華書課講頌'].map(
    (c, i) => [c, '祷难爱复圣灵门属胜应诞见证亲带领荣审国洁儿这认识义经乐与为们会说过来对后时从顺谦让实许约传战罚饶宽怜悯恒泪价里长节团华书课讲颂'[i]],
  ),
);

export const hans = (s: string): string => String(s || '').replace(/[^\x00-\x7f]/g, (c) => HANS_MAP[c] || c);
export const canonicalSpeaker = (n: string): string =>
  ['麦克阿瑟', '约翰·麦克阿瑟', '麦克阿瑟（官方中文）', '麦克阿瑟英文'].includes(n) ? '麦克阿瑟' : n;
export const spName = (n: string): string => SPEAKER_FULL[n] || n;

/** 讲员台前封面 slug（同源 public/covers/speakers/<slug>.jpg）；无则 null。 */
export function speakerCoverSlug(teacher: string): string | null {
  const k = Object.keys(SPEAKER_AVATAR).find((n) => String(teacher || '').startsWith(n));
  return k ? SPEAKER_AVATAR[k] : null;
}

/** 分享图 / 短址一律用生产域名，不随预览、本地、原生壳来源变化。 */
export const PROD_ORIGIN = 'https://td.askbible.me';

export function avatarSlugFor(teacher: string): string | null {
  const k = Object.keys(SPEAKER_AVATAR).find((n) => String(teacher || '').startsWith(n));
  return k ? `avatars/${SPEAKER_AVATAR[k]}-v3.webp` : null;
}

export function hashKey(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

function expandCompactDoc(rawDoc: CatalogZhDoc & { compact?: number }): CatalogZhDoc {
  if (!rawDoc?.compact) return rawDoc;
  for (const b of rawDoc.books || []) {
    for (const s of b.series || []) {
      const d = (s as unknown as { _d?: [string, string, string, string] })._d;
      for (const l of s.lessons as unknown as Array<Record<string, unknown>>) {
        if (d) {
          if (l.teacher === undefined) l.teacher = d[0];
          if (l.teacherName === undefined) l.teacherName = d[1];
          if (l.speakerName === undefined) l.speakerName = d[2];
          if (l.edition === undefined) l.edition = d[3];
        }
        if (Array.isArray(l.audioAlts)) {
          l.audioAlts = (l.audioAlts as unknown[]).map((a) =>
            Array.isArray(a)
              ? { label: a[0], audioUrl: a[1], dur: a[2], ...(a[3] ? { readingKey: a[3] } : {}), ...(a[4] ? { note: a[4] } : {}) }
              : a,
          );
        }
      }
    }
  }
  return rawDoc;
}

export class CatalogStore {
  zhBooks: BookItem[] = [];
  englishBooks: BookItem[] = [];
  speakers: SpeakerMeta[] = [];
  readingModules: ReadingModuleMeta[] = [];
  topics: Array<[string, number]> = [];
  verses: Array<[string, string]> = [];
  aliases: Record<string, string> = { '1do13ct': 'vxawws', '1p6zq7l': '1moscji' };

  booksByKey = new Map<string, BookItem>();
  booksByShort = new Map<number, BookItem>();
  speakersByKey = new Map<string, SpeakerMeta>();
  speakersByShort = new Map<number, SpeakerMeta>();
  lessonsByKey = new Map<string, LessonItem>();
  lessonsById = new Map<string, LessonItem>();
  lessonsByShort = new Map<string, LessonItem>();

  private booksByCat = new Map<string, BookItem[]>();
  private _hopeLessons: LessonItem[] | null = null;
  private _latestDay = '';
  private _latestLesson: LessonItem | null = null;
  private searchBookIdx: Array<{ b: BookItem; norm: string; en: boolean }> | null = null;
  private searchLessonIdx: Array<{ l: LessonItem; norm: string; en: boolean }> | null = null;

  zhSha256 = '';
  enExpectedSha256 = '';
  ready = false;
  fullReady = false;
  hopeTotalCount = 0;
  lastSyncChanged = false;
  englishLoaded = false;
  englishLoading = false;
  englishError = '';

  private verseBaseIdx = -1;
  private verseTotal = 0;
  private fullTarget: { url: string; sha256: string } | null = null;
  private fullPromise: Promise<boolean> | null = null;
  // 骨架索引 + 按卷分片：index doc（lessons 空、series 带 sp 聚合）+ data/v2/books/<key>.json
  private indexLoaded = false;
  private shardsMap: Record<string, string> = {};
  private loadedShards = new Set<string>();
  private bookPending = new Set<string>();
  private sourceOrgs: Record<string, { name?: string; url?: string }[]> = {};

  onChange: (() => void) | null = null;

  // 1) 先从本地 IndexedDB 秒读完整中文目录；首次裸访若无 IDB 缓存则立即从 HTML 内联 #td-boot 0ms 同步启动
  hydrateFromInlineBoot(): boolean {
    if (typeof document === 'undefined') return false;
    const el = document.getElementById('td-boot');
    const txt = el?.textContent?.trim();
    if (!txt) return false;
    try {
      const doc = JSON.parse(txt) as CatalogZhDoc;
      if (doc?.schemaVersion === 2) {
        this.applyZhDoc(doc);
        el?.remove();
        return true;
      }
    } catch {}
    return false;
  }

  async hydrateFromCache(): Promise<boolean> {
    const rawEntry = await idbReadRaw('catalog-zh-raw');
    if (rawEntry?.raw) {
      try {
        const doc = expandCompactDoc(JSON.parse(rawEntry.raw) as CatalogZhDoc & { compact?: number });
        if (doc?.schemaVersion === 2) {
          this.zhSha256 = rawEntry.sha256;
          this.applyZhDoc(doc);
          // 骨架索引态：离线先合并 IDB 已缓存的分片（无网络也能出全量目录）
          if ((doc as unknown as { index?: number }).index) {
            const keys = Object.keys(this.shardsMap);
            const results = await Promise.all(keys.map((k) => this.loadShard(k, this.shardsMap[k])));
            this.fullReady = results.every(Boolean);
          }
          return true;
        }
      } catch {}
    }
    const cached = await idbRead<CatalogZhDoc>('catalog-zh');
    if (cached?.data?.schemaVersion === 2) {
      this.zhSha256 = cached.sha256;
      this.applyZhDoc(expandCompactDoc(cached.data));
      return true;
    }
    return this.hydrateFromInlineBoot();
  }

  // 2) 联网比对 400B version.json；首次 Web 裸访已由内联 #td-boot 秒出，后台延迟拉取完整目录并落盘 IDB
  async syncLatest(forceFresh = false): Promise<boolean> {
    this.lastSyncChanged = false;
    const isNative = typeof window !== 'undefined' && Boolean((window as unknown as { __TINGDAO_NATIVE__?: unknown }).__TINGDAO_NATIVE__);
    const coldBoot = !this.ready && !forceFresh && !isNative;
    const bootPrefetch = coldBoot
      ? fetch(appAssetPath('/data/v2/catalog-boot.json'), { cache: 'default', signal: timeoutSig(12000) })
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .catch(() => null)
      : null;
    try {
      const q = forceFresh ? `?fresh=${Date.now()}` : '';
      const vRes = await fetch(appAssetPath(`/data/v2/version.json${q}`), {
        cache: 'no-cache',
        signal: timeoutSig(8000),
      });
      if (vRes.ok) {
        const ver = (await vRes.json()) as VersionManifest;
        this.enExpectedSha256 = ver.en?.sha256 || '';
        // 优先骨架索引（课级明细拆到按卷分片）；旧 version.json 无 zhIndex 时回退 compact/full
        const target = ver.zhIndex?.sha256 ? ver.zhIndex : !isNative && ver.zhCompact?.sha256 ? ver.zhCompact : ver.zh;
        this.fullTarget = target;
        if (this.ready && this.fullReady && (target.sha256 === this.zhSha256 || ver.zh?.sha256 === this.zhSha256)) {
          return true; // SHA-256 完全一致，0 流量秒回
        }
        if (this.ready && !this.fullReady && !forceFresh && !isNative) {
          if (typeof setTimeout === 'function') setTimeout(() => void this.ensureFull(), 150);
          else void this.ensureFull();
          return true;
        }
        if (coldBoot && ver.zhBoot?.sha256) {
          let bootFetched: { sha256: string; raw: string; data: CatalogZhDoc } | null = null;
          if (bootPrefetch) {
            const buf = await bootPrefetch;
            if (buf) {
              try {
                bootFetched = await decodeAndVerifyBuf<CatalogZhDoc>(buf, ver.zhBoot.sha256, ver.zhBoot.url);
              } catch {
                bootFetched = null;
              }
            }
          }
          if (!bootFetched) bootFetched = await fetchVerifiedJson<CatalogZhDoc>(ver.zhBoot.url, ver.zhBoot.sha256, false);
          this.applyZhDoc(bootFetched.data);
          this.lastSyncChanged = true;
          this.onChange?.();
          if (typeof setTimeout === 'function') setTimeout(() => void this.ensureFull(), 120);
          else void this.ensureFull();
          return true;
        }
        const fetched = await fetchVerifiedJson<CatalogZhDoc>(target.url, target.sha256, forceFresh);
        const nextShards = (fetched.data as CatalogZhDoc & { index?: number; shards?: Record<string, string> }).index
          ? (fetched.data as CatalogZhDoc & { shards?: Record<string, string> }).shards || {}
          : null;
        // 手上已有完整目录时，新目录的各卷先在后台备齐，再一次换上、只重画一次（D-541）；没备齐就继续用旧的，下次再试
        const prepared = this.fullReady && nextShards ? await this.prepareShards(nextShards) : null;
        if (this.fullReady && nextShards && !prepared) return !forceFresh;
        this.zhSha256 = fetched.sha256;
        this.applyZhDoc(expandCompactDoc(fetched.data));
        if (prepared) {
          for (const [k, b] of prepared) {
            this.mergeShardBook(b);
            this.loadedShards.add(k);
          }
          this.fullReady = true;
        }
        this.lastSyncChanged = true;
        void idbWriteRaw('catalog-zh-raw', fetched.sha256, fetched.raw);
        this.onChange?.();
        // 骨架索引不含课级明细，后台装载分片补齐 fullReady
        if (!this.fullReady) {
          if (typeof setTimeout === 'function') setTimeout(() => void this.ensureFull(), 150);
          else void this.ensureFull();
        }
        return true;
      }
    } catch {
      if (forceFresh) return false;
    }

    if (this.ready) return true;
    try {
      const fetched = await fetchVerifiedJson<CatalogZhDoc>('catalog-zh.json', undefined, forceFresh);
      this.zhSha256 = fetched.sha256;
      this.applyZhDoc(expandCompactDoc(fetched.data));
      this.lastSyncChanged = true;
      void idbWriteRaw('catalog-zh-raw', fetched.sha256, fetched.raw);
      this.onChange?.();
      return true;
    } catch {
      return this.ready;
    }
  }

  // 后台/按需水合完整中文目录（boot 态点击书卷/课/搜索或后台空闲 120ms 自动拉取）
  // 骨架索引态：先取索引（若尚未载入），再按卷装载分片——IDB 已缓存且 sha 一致的卷零流量，仅变化的卷走网络
  async ensureFull(): Promise<boolean> {
    if (this.fullReady) return true;
    if (this.fullPromise) return this.fullPromise;
    this.fullPromise = (async () => {
      try {
        if (!this.indexLoaded) {
          const target = this.fullTarget || { url: 'catalog-zh.json', sha256: '' };
          try {
            const fetched = await fetchVerifiedJson<CatalogZhDoc>(target.url, target.sha256 || undefined, false);
            this.zhSha256 = fetched.sha256;
            this.applyZhDoc(expandCompactDoc(fetched.data));
            void idbWriteRaw('catalog-zh-raw', fetched.sha256, fetched.raw);
          } catch {
            try {
              const fallback = await fetchVerifiedJson<CatalogZhDoc>('catalog-zh.json', undefined, false);
              this.zhSha256 = fallback.sha256;
              this.applyZhDoc(expandCompactDoc(fallback.data));
              void idbWriteRaw('catalog-zh-raw', fallback.sha256, fallback.raw);
            } catch {
              return false;
            }
          }
        }
        if (!this.indexLoaded) return this.fullReady; // 回退已载入全量目录则视为完整
        // 并行装载分片（并发 8），IDB 命中直接合并，未命中走网络并按 sha 校验
        const keys = Object.keys(this.shardsMap);
        const todo = keys.filter((k) => !this.loadedShards.has(k));
        const CONC = 8;
        let failed = 0;
        for (let i = 0; i < todo.length; i += CONC) {
          const batch = todo.slice(i, i + CONC);
          const results = await Promise.all(batch.map((k) => this.loadShard(k, this.shardsMap[k])));
          failed += results.filter((r) => !r).length;
        }
        // 各卷都装齐才算完整目录；漏了这一步，首次访问从书卷页点进单卷会一直停在「正在载入完整目录」
        if (failed === 0 && keys.every((k) => this.loadedShards.has(k))) {
          this.fullReady = true;
        }
        // 全部装完只通知一次：228 卷逐批通知会让页面连续重画近 30 次（D-541）；正在看的那一卷由 ensureBook 先装先画
        if (todo.length) this.onChange?.();
        return this.fullReady;
      } finally {
        this.fullPromise = null;
      }
    })();
    return this.fullPromise;
  }

  /** 这一卷的课是否已经装上；不认识的卷要等完整目录才能下结论 */
  bookReady(key: string): boolean {
    return this.fullReady || this.loadedShards.has(key);
  }

  /** 先装正要看的这一卷（首次访问点进单卷不必等全部分卷下完），装上就通知重画 */
  async ensureBook(key: string): Promise<void> {
    if (!this.indexLoaded || !(key in this.shardsMap) || this.bookReady(key) || this.bookPending.has(key)) return;
    this.bookPending.add(key);
    try {
      if (await this.loadShard(key, this.shardsMap[key])) this.onChange?.();
    } finally {
      this.bookPending.delete(key);
    }
  }

  /** 取单卷分片：IDB 缓存优先（sha 一致），否则网络拉取并落盘；只取不合并 */
  private async readShard(key: string, expectedSha: string): Promise<BookItem | null> {
    try {
      let doc: CatalogZhDoc;
      const cached = await idbReadRaw(`book-${key}`);
      if (cached?.raw && (!expectedSha || cached.sha256 === expectedSha)) {
        doc = JSON.parse(cached.raw) as CatalogZhDoc;
      } else {
        const fetched = await fetchVerifiedJson<CatalogZhDoc>(`books/${key}.json`, expectedSha || undefined, false);
        doc = fetched.data;
        void idbWriteRaw(`book-${key}`, fetched.sha256, fetched.raw);
      }
      const rawBook = doc?.books?.[0];
      if (!rawBook || rawBook.key !== key) return null;
      return expandCompactDoc(doc).books[0];
    } catch {
      return null;
    }
  }

  /** 装载单卷分片并合并进骨架 book */
  private async loadShard(key: string, expectedSha: string): Promise<boolean> {
    const book = await this.readShard(key, expectedSha);
    if (!book) return false;
    this.mergeShardBook(book);
    this.loadedShards.add(key);
    return true;
  }

  /** 把新目录的各卷全部取到内存，不动正在显示的目录；缺一卷就返回 null */
  private async prepareShards(shards: Record<string, string>): Promise<Map<string, BookItem> | null> {
    const out = new Map<string, BookItem>();
    const keys = Object.keys(shards);
    const CONC = 8;
    for (let i = 0; i < keys.length; i += CONC) {
      const batch = keys.slice(i, i + CONC);
      const books = await Promise.all(batch.map((k) => this.readShard(k, shards[k])));
      for (let j = 0; j < batch.length; j++) {
        const book = books[j];
        if (!book) return null;
        out.set(batch[j], book);
      }
    }
    return out;
  }

  private applyZhDoc(doc: CatalogZhDoc & { index?: number; shards?: Record<string, string> }): void {
    this.fullReady = !doc.boot && !doc.index;
    this.hopeTotalCount = doc.hopeCount || 0;
    this.verseBaseIdx = doc.verseBaseIdx ?? -1;
    this.verseTotal = doc.verseTotal || 0;
    this.aliases = { ...this.aliases, ...(doc.aliases || {}) };
    this.sourceOrgs = doc.sourceOrgs || {};
    if (doc.index) {
      this.indexLoaded = true;
      this.shardsMap = doc.shards || {};
      this.loadedShards.clear(); // 索引重建后需重新合并分片（IDB 命中的卷零网络）
    }
    const orgs = doc.sourceOrgs || {};
    const mergedSpeakers = new Map<string, SpeakerMeta>();
    for (const raw of doc.speakers || []) {
      const canon = canonicalSpeaker(raw.name);
      const prev = mergedSpeakers.get(canon);
      if (!prev) {
        mergedSpeakers.set(canon, {
          ...raw,
          name: canon,
          fullName: spName(canon) || raw.fullName,
          books: [...(raw.books || [])],
        });
      } else {
        prev.lessonCount += raw.lessonCount || 0;
        for (const bk of raw.books || []) if (!prev.books.includes(bk)) prev.books.push(bk);
        if (raw.latestDate && (!prev.latestDate || raw.latestDate > prev.latestDate)) prev.latestDate = raw.latestDate;
        if (!prev.avatar && raw.avatar) prev.avatar = raw.avatar;
        if (!prev.info && raw.info) prev.info = raw.info;
        if (prev.shortId == null && raw.shortId != null) prev.shortId = raw.shortId;
      }
    }
    this.speakers = [...mergedSpeakers.values()];
    this.readingModules = doc.readingModules || [];
    this.topics = doc.topics || [];
    this.verses = doc.verses || [];

    this.zhBooks = doc.books.map((b) => {
      const series: SeriesItem[] = b.series.map((s) => {
        const rawLessons = s.lessons || [];
        const lessons: LessonItem[] = rawLessons.map((l) => this.enrichLesson(l, b, s, orgs, rawLessons.length));
        const out: SeriesItem = {
          ...s,
          flat: Boolean(s.flat),
          lessons,
        };
        if (!rawLessons.length && s.lessonCount != null) out.lessonCount = s.lessonCount;
        return out;
      });
      return {
        ...b,
        series,
      };
    });

    this.rebuildIndexes();
    this.ready = true;
  }

  /** 课级 enrich（bookKey/seriesId 等派生字段），索引骨架态与分片合并态共用 */
  private enrichLesson(l: LessonItem, b: BookItem, s: SeriesItem, orgs: Record<string, { name?: string; url?: string }[]>, seriesCount: number): LessonItem {
    const orgInfo = l.src?.[0] ? orgs[l.src[0]] : undefined;
    return {
      ...l,
      pdfLabel: l.pdfLabel || (l.fileUrl ? '讲章' : undefined),
      bookKey: b.key,
      bookName: b.name,
      bookCategory: b.category,
      bookInitial: b.initial,
      seriesId: s.id,
      seriesTeacher: s.teacher,
      seriesCount,
      seriesFlat: Boolean(s.flat),
      guide: l.guide ? { title: l.guide[0], caption: l.guide[1], md: l.guide[2] } : undefined,
      source: orgInfo ? { ...orgInfo, orig: l.src?.[1] || null } : undefined,
    };
  }

  /** 分片合并：把某卷的紧凑 lessons 展开并填进骨架 book，增量更新课级索引 */
  private mergeShardBook(rawBook: BookItem): void {
    const target = this.booksByKey.get(rawBook.key);
    if (!target) return;
    if (rawBook.chapterView) target.chapterView = rawBook.chapterView;
    const orgs = this.sourceOrgs;
    for (let i = 0; i < target.series.length; i++) {
      const s = target.series[i];
      const rawS = rawBook.series[i];
      if (!rawS) continue;
      const rawLessons = rawS.lessons || [];
      s.lessons = rawLessons.map((l) => this.enrichLesson(l, target, s, orgs, rawLessons.length));
      for (const l of s.lessons) {
        this.lessonsByKey.set(l.key, l);
        this.lessonsById.set(l.id, l);
        if (l.short) this.lessonsByShort.set(String(l.short), l);
      }
    }
    // 课级派生缓存全部失效，由下次访问惰性重建
    this._hopeLessons = null;
    this._latestDay = '';
    this._latestLesson = null;
    this.searchBookIdx = null;
    this.searchLessonIdx = null;
  }

  private rebuildIndexes(): void {
    this.booksByKey.clear();
    this.booksByShort.clear();
    this.speakersByKey.clear();
    this.speakersByShort.clear();
    this.lessonsByKey.clear();
    this.lessonsById.clear();
    this.lessonsByShort.clear();
    this.booksByCat.clear();
    this._hopeLessons = null;
    this._latestDay = '';
    this._latestLesson = null;
    this.searchBookIdx = null;
    this.searchLessonIdx = null;

    for (const sp of this.speakers) {
      this.speakersByKey.set(sp.key, sp);
      if (sp.shortId != null) this.speakersByShort.set(sp.shortId, sp);
    }

    for (const b of this.zhBooks) {
      let arr = this.booksByCat.get(b.category);
      if (!arr) {
        arr = [];
        this.booksByCat.set(b.category, arr);
      }
      arr.push(b);
    }

    for (const b of [...this.zhBooks, ...this.englishBooks]) {
      this.booksByKey.set(b.key, b);
      if (b.shortId != null) this.booksByShort.set(b.shortId, b);
      for (const s of b.series) {
        for (const l of s.lessons) {
          this.lessonsByKey.set(l.key, l);
          this.lessonsById.set(l.id, l);
          if (l.short) this.lessonsByShort.set(String(l.short), l);
        }
      }
    }
  }

  async ensureEnglish(): Promise<void> {
    if (this.englishLoaded || this.englishLoading) return;
    this.englishLoading = true;
    this.englishError = '';
    this.onChange?.();
    try {
      interface EnDoc {
        books: Array<{ key: string; slug: string; name: string; initial: string; lessonCount: number; earliestDate?: string; latestDate?: string }>;
        lessons: Array<[string, string, number, number, string, string, string, string]>;
      }
      const cached = await idbRead<EnDoc>('catalog-en');
      let doc: EnDoc;
      if (cached?.data && (!this.enExpectedSha256 || cached.sha256 === this.enExpectedSha256)) {
        doc = cached.data;
      } else {
        const fetched = await fetchVerifiedJson<EnDoc>('catalog-en.json', this.enExpectedSha256 || undefined);
        doc = fetched.data;
        void idbWrite('catalog-en', fetched.sha256, doc);
      }

      const grouped = doc.books.map(() => [] as LessonItem[]);
      for (const [key, id, eIdx, idx, title, day, audioUrl, fileUrl] of doc.lessons) {
        const b = doc.books[eIdx];
        if (!b) continue;
        grouped[eIdx].push({
          id,
          key,
          bookKey: b.key,
          bookName: b.name,
          bookCategory: '英文',
          bookInitial: b.initial,
          idx,
          seriesId: `${b.slug}|John MacArthur`,
          seriesTeacher: 'John MacArthur',
          seriesCount: b.lessonCount,
          seriesFlat: false,
          title,
          day: day || null,
          edition: '英文原声',
          teacher: 'John MacArthur',
          teacherName: 'John MacArthur',
          speakerName: '麦克阿瑟英文',
          audioUrl,
          audioDur: 0,
          startSec: 0,
          fileUrl: fileUrl || undefined,
          pdfLabel: fileUrl ? '讲章' : undefined,
        });
      }

      this.englishBooks = doc.books.map((b, i) => ({
        key: b.key,
        slug: b.slug,
        category: '英文',
        name: b.name,
        initial: b.initial,
        lessonCount: b.lessonCount,
        earliestDate: b.earliestDate,
        latestDate: b.latestDate,
        series: [{ id: `${b.slug}|John MacArthur`, teacher: 'John MacArthur', shortTeacher: 'MacArthur', flat: false, lessons: grouped[i] }],
      }));
      this.englishLoaded = true;
      this.rebuildIndexes();
    } catch {
      this.englishError = '英文课程表下载失败，请检查网络后重试';
    } finally {
      this.englishLoading = false;
      this.onChange?.();
    }
  }

  todayVerse(): { ref: string; text: string } | null {
    if (!this.verses.length) return null;
    const now = new Date();
    const dayIdx = Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(now.getFullYear(), 0, 1)) / 86_400_000);
    if (this.verseBaseIdx >= 0 && this.verseTotal > 0) {
      const off = ((dayIdx % this.verseTotal) - this.verseBaseIdx + this.verseTotal) % this.verseTotal;
      if (off < this.verses.length && this.verses[off]) {
        return { ref: this.verses[off][0], text: this.verses[off][1] };
      }
    }
    const pair = this.verses[dayIdx % this.verses.length];
    return pair ? { ref: pair[0], text: pair[1] } : null;
  }

  lessonByAnyKey(keyOrAlias: string | null | undefined): LessonItem | null {
    if (!keyOrAlias) return null;
    return this.lessonsByKey.get(keyOrAlias) || this.lessonsByKey.get(this.aliases[keyOrAlias]) || null;
  }

  bookByArg(arg: string): BookItem | null {
    const decoded = decodeURIComponent(arg || '');
    const byKey = this.booksByKey.get(arg) || this.booksByKey.get(this.aliases[arg]);
    if (byKey) return byKey;
    for (const b of this.allBooks(true)) {
      if (b.slug === decoded || b.name === decoded) return b;
    }
    return null;
  }

  speakerByArg(arg: string): SpeakerMeta | null {
    const decoded = decodeURIComponent(arg || '').replace(/牧师$/, '');
    if (this.speakersByKey.has(arg)) return this.speakersByKey.get(arg)!;
    for (const s of this.speakers) {
      if (s.name === canonicalSpeaker(decoded) || s.fullName === decoded) return s;
    }
    return null;
  }

  parseShortPathname(pathname: string): { book?: string; lesson?: string; speaker?: string } | null {
    const m = /^\/(s?)(\d+)(?:\/(\d+))?\/?$/.exec(pathname);
    if (!m) return null;
    if (m[1]) {
      const sp = this.speakersByShort.get(Number(m[2]));
      return sp ? { speaker: sp.key } : {};
    }
    if (m[3]) {
      const l = this.lessonsByShort.get(`${Number(m[2])}/${Number(m[3])}`);
      return l ? { lesson: l.key } : {};
    }
    // 并掉的书卷：旧号在别名表里指到新书卷（D-529）
    const b = this.booksByShort.get(Number(m[2])) || this.booksByKey.get(this.aliases[String(Number(m[2]))]);
    return b ? { book: b.key } : {};
  }

  shortShareUrl(type: 'b' | 'l' | 's', key: string, fixedOrigin?: string): string | null {
    const rawOrigin = typeof location !== 'undefined' ? location.origin : '';
    const origin = fixedOrigin || (/^https?:\/\/(?!tingdao-pack\.)/.test(rawOrigin) ? rawOrigin : PROD_ORIGIN);
    if (type === 'b') {
      const id = this.booksByKey.get(key)?.shortId;
      return id != null ? `${origin}/${id}` : null;
    }
    if (type === 's') {
      const id = this.speakersByKey.get(key)?.shortId;
      return id != null ? `${origin}/s${id}` : null;
    }
    const sh = this.lessonsByKey.get(key)?.short;
    return sh ? `${origin}/${sh}` : null;
  }

  allBooks(includeEnglish = false): BookItem[] {
    return includeEnglish && this.englishBooks.length ? [...this.zhBooks, ...this.englishBooks] : this.zhBooks;
  }

  booksIn(category: string, speaker: string | null = null, includeEnglish = false): BookItem[] {
    const catKey = category === '专辑' || category === '专题' ? '系列' : category;
    const base =
      !includeEnglish || !this.englishBooks.length
        ? this.booksByCat.get(catKey) || []
        : this.allBooks(true).filter((b) => b.category === catKey);
    if (!speaker) return base;
    const target = canonicalSpeaker(speaker);
    // 骨架态用 series.sp 聚合过滤；已装载明细的卷仍走逐课判断（两态结果一致）
    return base.filter((b) =>
      b.series.some((s) =>
        s.lessons.length
          ? s.lessons.some((l) => canonicalSpeaker(l.speakerName) === target)
          : (s.sp || []).some((n) => canonicalSpeaker(n) === target),
      ),
    );
  }

  latestLesson(todayIso: string): LessonItem | null {
    if (this._latestDay === todayIso) return this._latestLesson;
    let best: LessonItem | null = null;
    for (const b of this.zhBooks) {
      if (b.category === '笔记') continue;
      for (const s of b.series) {
        for (const l of s.lessons) {
          if (l.day && l.audioUrl && l.day <= todayIso && (!best || l.day > best.day!)) best = l;
        }
      }
    }
    this._latestDay = todayIso;
    this._latestLesson = best;
    return best;
  }

  speakerHasEnglish(speaker: string, includeEnglish = false): boolean {
    if (!includeEnglish) return false;
    const canon = canonicalSpeaker(speaker);
    if (this.englishLoaded) return this.booksIn('英文', canon, true).length > 0;
    return canon === '麦克阿瑟';
  }

  nextLessonInSeries(lesson: LessonItem): LessonItem | null {
    const book = this.booksByKey.get(lesson.bookKey);
    if (!book) return null;
    for (const s of book.series) {
      const i = s.lessons.findIndex((x) => x.id === lesson.id);
      if (i >= 0) return s.lessons[i + 1] || null;
    }
    return null;
  }

  hopeLessons(): LessonItem[] {
    if (this._hopeLessons) return this._hopeLessons;
    const out: LessonItem[] = [];
    for (const b of this.zhBooks) {
      for (const s of b.series) {
        for (const l of s.lessons) {
          if (l.hope) out.push(l);
        }
      }
    }
    this._hopeLessons = out.sort((a, b) => ((a.day || '') < (b.day || '') ? 1 : (a.day || '') > (b.day || '') ? -1 : 0));
    return this._hopeLessons;
  }

  private ensureSearchIndex(): void {
    if (this.searchBookIdx && this.searchLessonIdx) return;
    const booksIdx: Array<{ b: BookItem; norm: string; en: boolean }> = [];
    const lessonsIdx: Array<{ l: LessonItem; norm: string; en: boolean }> = [];
    for (const b of this.allBooks(true)) {
      const en = b.category === '英文';
      booksIdx.push({ b, norm: hans(b.name.toLowerCase()), en });
      for (const s of b.series) {
        for (const l of s.lessons) {
          lessonsIdx.push({
            l,
            en,
            norm: hans(`${b.name} ${l.title} ${l.teacherName} ${spName(l.speakerName)} ${l.edition} ${l.day || ''}`.toLowerCase()),
          });
        }
      }
    }
    this.searchBookIdx = booksIdx;
    this.searchLessonIdx = lessonsIdx;
  }

  search(query: string, includeEnglish = false): { books: BookItem[]; lessons: LessonItem[] } {
    const k = hans(query.trim().toLowerCase());
    if (!k) return { books: [], lessons: [] };
    this.ensureSearchIndex();
    const books: BookItem[] = [];
    for (const it of this.searchBookIdx!) {
      if ((includeEnglish || !it.en) && it.norm.includes(k)) books.push(it.b);
    }
    const lessons: LessonItem[] = [];
    for (const it of this.searchLessonIdx!) {
      if ((includeEnglish || !it.en) && it.norm.includes(k)) lessons.push(it.l);
    }
    return { books, lessons };
  }
}

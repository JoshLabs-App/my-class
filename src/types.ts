// 听到（Tingdao）v2 统一类型契约（正反合 3 文件单包版）

export interface AudioAlt {
  label: string;
  audioUrl: string;
  dur: number;
  /** 文稿 key：外链音轨（非 audio/ 域）无法从 URL 推导文稿名时，显式指定 reading/<key>.json */
  readingKey?: string;
  /** 版本说明（如「AI 潮语朗读（试验版）」），选中该版本时课页显示 */
  note?: string;
}

export interface SourceOrgInfo {
  org: string;
  orgZh: string;
  site: string;
  copyright: string;
  intro?: string | null;
  text: string;
}

export interface LessonSourceResolved extends SourceOrgInfo {
  orig?: { t?: string; s?: string; d?: string; u?: string } | null;
}

export interface LessonGuideInfo {
  title: string;
  caption: string;
  md: string;
}

export interface LessonItem {
  id: string;
  key: string;
  bookKey: string;
  bookName: string;
  bookCategory: string;
  bookInitial: string;
  idx: number;
  seriesId: string;
  seriesTeacher: string;
  seriesCount: number;
  seriesFlat: boolean;
  short?: string;
  hope?: number;
  title: string;
  day?: string | null;
  edition: string;
  teacher: string;
  teacherName: string;
  speakerName: string;
  audioUrl?: string;
  originalAudioUrl?: string;
  audioLabel?: string;
  audioDur?: number;
  audioAlts?: AudioAlt[];
  fileUrl?: string;
  pdfLabel?: string;
  videoUrl?: string;
  startSec?: number;
  cover?: string;
  tsv?: string;
  /** 文稿 key：显式指定 reading/<key>.json，优先于从音轨文件名推导（用于外链音轨） */
  readingKey?: string;
  noteId?: string;
  noteMd?: string;
  guide?: LessonGuideInfo;
  source?: LessonSourceResolved;
}

export interface SeriesItem {
  id: string;
  teacher: string;
  shortTeacher: string;
  flat?: boolean;
  speakerName?: string;
  lessonCount?: number;
  /** 骨架索引态（index:1）才有的卷内讲员聚合（原始 speakerName 去重），供 booksIn 零明细过滤 */
  sp?: string[];
  lessons: LessonItem[];
}

export interface BookItem {
  key: string;
  shortId?: number;
  slug: string;
  category: string;
  name: string;
  initial: string;
  cover?: string;
  desc?: string;
  added?: string;
  albumRank?: number;
  lessonCount: number;
  earliestDate?: string;
  latestDate?: string;
  chapterView?: {
    intro: string[];
    chapters: Array<[number, Array<[string, string, string?]>]>;
  };
  series: SeriesItem[];
}

export interface SpeakerMeta {
  name: string;
  key: string;
  shortId?: number | null;
  fullName: string;
  isPastor: boolean;
  avatar?: string | null;
  info?: string | null;
  lessonCount: number;
  books: string[];
  latestDate: string | null;
}

export interface ReadingModuleMeta {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  href: string;
  chapterCount: number;
}

export interface CatalogZhDoc {
  schemaVersion: number;
  generatedAt: string;
  boot?: number;
  hopeCount?: number;
  verseBaseIdx?: number;
  verseTotal?: number;
  aliases: Record<string, string>;
  sourceOrgs: Record<string, SourceOrgInfo>;
  speakers: SpeakerMeta[];
  readingModules: ReadingModuleMeta[];
  topics: Array<[string, number]>;
  verses: Array<[string, string]>;
  books: Array<{
    key: string;
    shortId?: number;
    slug: string;
    category: string;
    name: string;
    initial: string;
    cover?: string;
    desc?: string;
    added?: string;
    albumRank?: number;
    lessonCount: number;
    earliestDate?: string;
    latestDate?: string;
    chapterView?: BookItem['chapterView'];
    series: Array<{
      id: string;
      teacher: string;
      shortTeacher: string;
      flat?: boolean;
      lessons: Array<
        Omit<LessonItem, 'bookKey' | 'bookName' | 'bookCategory' | 'bookInitial' | 'seriesId' | 'seriesTeacher' | 'seriesCount' | 'seriesFlat' | 'guide' | 'source'> & {
          guide?: [string, string, string];
          src?: [string, { t?: string; s?: string; d?: string; u?: string }?];
        }
      >;
    }>;
  }>;
}

export interface VersionManifest {
  schemaVersion: number;
  generatedAt: string;
  zh: { url: string; sha256: string; bytes: number; gzipBytes: number };
  zhCompact?: { url: string; sha256: string; bytes: number; gzipBytes: number };
  zhBoot?: { url: string; sha256: string; bytes: number; gzipBytes: number };
  /** 骨架索引包（books 仅元数据+series 骨架，lessons 拆到按卷分片 books/<key>.json） */
  zhIndex?: { url: string; sha256: string; bytes: number; gzipBytes: number };
  en: { url: string; sha256: string; bytes: number; gzipBytes: number };
}

export interface ProgressEntry {
  position: number;
  duration: number;
  finished: boolean;
  lastPlayed: number;
}

export interface FavoriteEntry {
  lessonId: string;
  at: number;
  t?: number;
}

export interface SentenceMarkEntry {
  lessonId: string;
  s: number;
  i: number;
  q: string;
  at: number;
}

export interface NoteEntry {
  id: string;
  lessonId: string;
  time: number;
  text: string;
  created: number;
}

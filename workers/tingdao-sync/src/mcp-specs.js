// 听到 MCP 静态注册表：站点常量、书卷缩写、领域索引、Tools/Resources/Prompts 规格（从 mcp-core.js 原样搬出）。

export const SITE_ORIGIN = 'https://td.askbible.me';
export const AUDIO_ORIGIN = 'https://td-audio.askbible.me/';
export const CATALOG_URLS = {
  zh: `${SITE_ORIGIN}/data/v2/catalog-zh.json`,
  en: `${SITE_ORIGIN}/data/v2/catalog-en.json`,
};

export const catalogCache = { zh: { data: null, at: 0 }, en: { data: null, at: 0 } };

// 常用圣经书卷简称映射（用于 search_by_scripture 智能解析“罗8:28”“约3:16”等）
export const BOOK_ABBREVS = [
  ['创世记', ['创', 'gen', 'genesis']],
  ['出埃及记', ['出', 'exo', 'exodus']],
  ['利未记', ['利', 'lev', 'leviticus']],
  ['民数记', ['民', 'num', 'numbers']],
  ['申命记', ['申', 'deut', 'deuteronomy']],
  ['约书亚记', ['书', 'josh', 'joshua']],
  ['士师记', ['士', 'judg', 'judges']],
  ['路得记', ['得', 'ruth']],
  ['撒母耳记上', ['撒上', '1sam']],
  ['撒母耳记下', ['撒下', '2sam']],
  ['列王纪上', ['王上', '1kgs']],
  ['列王纪下', ['王下', '2kgs']],
  ['历代志上', ['代上', '1chr']],
  ['历代志下', ['代下', '2chr']],
  ['以斯拉记', ['拉', 'ezra']],
  ['尼希米记', ['尼', 'neh', 'nehemiah']],
  ['以斯帖记', ['斯', 'esth', 'esther']],
  ['约伯记', ['伯', 'job']],
  ['诗篇', ['诗', 'ps', 'psa', 'psalm', 'psalms']],
  ['箴言', ['箴', 'prov', 'proverbs']],
  ['传道书', ['传', 'eccl', 'ecclesiastes']],
  ['雅歌', ['歌', 'song']],
  ['以赛亚书', ['赛', 'isa', 'isaiah']],
  ['耶利米书', ['耶', 'jer', 'jeremiah']],
  ['耶利米哀歌', ['哀', 'lam']],
  ['以西结书', ['结', 'ezek', 'ezekiel']],
  ['但以理书', ['但', 'dan', 'daniel']],
  ['何西阿书', ['何', 'hos']],
  ['约珥书', ['珥', 'joel']],
  ['阿摩司书', ['摩', 'amos']],
  ['俄巴底亚书', ['俄', 'obad']],
  ['约拿书', ['拿', 'jonah']],
  ['弥迦书', ['弥', 'micah']],
  ['那鸿书', ['鸿', 'nahum']],
  ['哈巴谷书', ['哈', 'hab']],
  ['西番雅书', ['番', 'zeph']],
  ['哈该书', ['该', 'hag']],
  ['撒迦利亚书', ['亚', 'zech']],
  ['玛拉基书', ['玛', 'mal']],
  ['马太福音', ['太', 'matt', 'matthew']],
  ['马可福音', ['可', 'mark']],
  ['路加福音', ['路', 'luke']],
  ['约翰福音', ['约', 'john']],
  ['使徒行传', ['徒', 'acts']],
  ['罗马书', ['罗', 'rom', 'romans']],
  ['哥林多前书', ['林前', '1cor']],
  ['哥林多后书', ['林后', '2cor']],
  ['加拉太书', ['加', 'gal', 'galatians']],
  ['以弗所书', ['弗', 'eph', 'ephesians']],
  ['腓立比书', ['腓', 'phil', 'philippians']],
  ['歌罗西书', ['西', 'col', 'colossians']],
  ['帖撒罗尼迦前书', ['帖前', '1thess']],
  ['帖撒罗尼迦后书', ['帖后', '2thess']],
  ['提摩太前书', ['提前', '1tim']],
  ['提摩太后书', ['提后', '2tim']],
  ['提多书', ['多', 'titus']],
  ['腓利门书', ['门', 'phlm']],
  ['希伯来书', ['来', 'heb', 'hebrews']],
  ['雅各书', ['雅', 'jas', 'james']],
  ['彼得前书', ['彼前', '1pet']],
  ['彼得后书', ['彼后', '2pet']],
  ['约翰一书', ['约一', '约壹', '1john']],
  ['约翰二书', ['约二', '约贰', '2john']],
  ['约翰三书', ['约三', '约叁', '3john']],
  ['犹大书', ['犹', 'jude']],
  ['启示录', ['启', 'rev', 'revelation']],
];

export const DOMAIN_INDEX = {
  catalog: {
    summary: '检索 66 卷圣经讲道目录、讲员、主题标签、经文反查与单课详情（中英双语）',
    tier: 0,
    tools: ['browse_catalog', 'search_sermons', 'search_by_scripture', 'get_lesson_detail'],
  },
  transcript: {
    summary: '分段读取讲道文字稿（含众包勘误合并）与跨课检索讲道原话时间戳引用',
    tier: 0,
    tools: ['get_lesson_transcript', 'search_transcript_quotes'],
  },
  study: {
    summary: '读取个人收听进度、收藏与时间戳笔记（需 Bearer Token 或个人 td_mcp_ 密钥）',
    tier: 0,
    tools: ['get_user_study_state'],
  },
  community: {
    summary: '查看听友动态流（≤5 条）与近期热门讲道',
    tier: 0,
    tools: ['get_community_pulse'],
  },
  proposals: {
    summary: '两阶段安全写入：提交笔记、收藏、专题听单或文字稿勘误提案至收件箱，须端内 1 秒确认入库',
    tier: 1,
    tools: ['propose_note', 'propose_bookmark', 'propose_playlist', 'propose_transcript_edit'],
  },
};

export const TOOL_SPECS = [
  {
    name: 'get_system_manifest',
    domain: 'meta',
    tier: 0,
    description: '返回听到（Tingdao）轻量能力域索引、URL直达协议与安全边界（<250 Token）。先调此工具再按需展开域工具。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'expand_domain_tools',
    domain: 'meta',
    tier: 0,
    description: '按需展开指定能力域（catalog | transcript | study | community | proposals）的完整工具参数 Schema。',
    inputSchema: {
      type: 'object',
      properties: { domain: { type: 'string', enum: ['catalog', 'transcript', 'study', 'community', 'proposals'] } },
      required: ['domain'],
    },
  },
  {
    name: 'browse_catalog',
    domain: 'catalog',
    tier: 0,
    description: '浏览全站书卷/专辑、讲员列表、高频主题标签或专题查经读物（只读）。',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['books', 'speakers', 'topics', 'reading_modules'], default: 'books' },
        query: { type: 'string', description: '可选过滤词' },
        lang: { type: 'string', enum: ['zh', 'en'], default: 'zh' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 25 },
      },
    },
  },
  {
    name: 'search_sermons',
    domain: 'catalog',
    tier: 0,
    description: '按关键词、书卷名或讲员检索听到讲道目录，返回真实短链、音频直链与文字稿可用标识（只读）。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '标题、经文或主题关键词' },
        book: { type: 'string', description: '圣经书卷名（如：罗马书、约翰福音）' },
        speaker: { type: 'string', description: '讲员名（如：麦克阿瑟、寇绍涵、高路）' },
        hasTranscriptOnly: { type: 'boolean', description: '是否仅返回带有文字稿的课程', default: false },
        lang: { type: 'string', enum: ['zh', 'en'], default: 'zh' },
        limit: { type: 'integer', minimum: 1, maximum: 30, default: 10 },
      },
    },
  },
  {
    name: 'search_by_scripture',
    domain: 'catalog',
    tier: 0,
    description: '按圣经经文引用（如“罗8:28”“约15”“诗篇 23”“Rom 8”）智能反查对应书卷讲道与相关经文金句（只读）。',
    inputSchema: {
      type: 'object',
      properties: {
        reference: { type: 'string', description: '圣经书卷名或经文引用（支持中文全称、简称及英文）' },
        limit: { type: 'integer', minimum: 1, maximum: 30, default: 10 },
      },
      required: ['reference'],
    },
  },
  {
    name: 'get_lesson_detail',
    domain: 'catalog',
    tier: 0,
    description: '按 lessonId / key / short（如 52/1）获取单课讲道详情、音频直链、文字稿可用性与同系列上下课（只读）。',
    inputSchema: {
      type: 'object',
      properties: {
        lessonId: { type: 'string', description: '课程 ID、短 key 或短网址（如 52/1）' },
        lang: { type: 'string', enum: ['zh', 'en'], default: 'zh' },
      },
      required: ['lessonId'],
    },
  },
  {
    name: 'get_lesson_transcript',
    domain: 'transcript',
    tier: 0,
    description: '分段读取单课讲道文字稿（自动合并最新众包勘误），每段附带可点击的时间戳直达链接（只读）。',
    inputSchema: {
      type: 'object',
      properties: {
        lessonId: { type: 'string', description: '课程 ID、短 key 或短网址（如 32/35）' },
        startSec: { type: 'number', minimum: 0, description: '起始秒数（可选）' },
        endSec: { type: 'number', minimum: 0, description: '结束秒数（可选）' },
        query: { type: 'string', description: '可选：仅筛选包含该关键词的段落' },
        maxChars: { type: 'integer', minimum: 500, maximum: 24000, default: 8000 },
      },
      required: ['lessonId'],
    },
  },
  {
    name: 'search_transcript_quotes',
    domain: 'transcript',
    tier: 0,
    description: '跨多篇讲道文字稿精准检索讲道原话，返回命中原句与时间戳直达链接（只读）。建议配合 book 或 speaker 缩小范围。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要检索的原话、神学词或经文关键词' },
        book: { type: 'string', description: '限定圣经书卷名（推荐填写以提速）' },
        speaker: { type: 'string', description: '限定讲员名' },
        lessonIds: { type: 'array', items: { type: 'string' }, description: '可选：指定要搜索的课程 ID/短码列表' },
        maxLessons: { type: 'integer', minimum: 1, maximum: 12, default: 6 },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 8 },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_theology_library',
    domain: 'library',
    tier: 0,
    description: '在麦克阿瑟、派博、高路的讲道原文里检索最相关的 5-10 个段落（含讲员、日期、经文、主题标签、原文链接）。回答必须引用返回的出处；found=false 就明说查不到。用户问某个神学问题、某段经文、某个主题、某位讲员怎么看时用。支持中文或英文提问。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '问题或关键词，中英文均可，如「称义和成圣的区别」「MacArthur on spiritual gifts」' },
        topic: { type: 'string', description: '可选：限定主题（主题 id 或中文名，如 justification / 称义；用 list_theology_topics 查看）' },
        reference: { type: 'string', description: '可选：限定经文，如「罗马书 8」「Eph 5:21-33」' },
        speaker: { type: 'string', description: '可选：限定讲员（麦克阿瑟 / 派博 / 高路）' },
        limit: { type: 'integer', minimum: 5, maximum: 10, default: 6 },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_sermon_card',
    domain: 'library',
    tier: 0,
    description: '读取一篇讲道的摘要卡：核心论点、要点提纲、关键经文、适用场景、主题标签、每段要点。id 来自检索结果（如 mac:80-278 或 mac:80-278#3）。',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: '讲道 id' } }, required: ['id'] },
  },
  {
    name: 'get_topic_overview',
    domain: 'library',
    tier: 0,
    description: '读取一个神学主题的综述页（各讲员的讲法、代表讲道、争议议题的各方立场）。主题用 id 或中文名，如 justification / 称义 / 末世。',
    inputSchema: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] },
  },
  {
    name: 'list_theology_topics',
    domain: 'library',
    tier: 0,
    description: '列出资源库的主题分类（男人、女人、婚姻、家庭、苦难、福音、称义、圣灵、祷告、末世等），带每个主题的讲道篇数与是否争议议题。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_chapter_sermons',
    domain: 'library',
    tier: 0,
    description: '按圣经章节（如「罗马书 8」「ROM.8」）列出资源库里讲这一章的讲道（有音频的与纯文字的），各带摘要和链接。',
    inputSchema: { type: 'object', properties: { reference: { type: 'string' } }, required: ['reference'] },
  },
  {
    name: 'get_user_study_state',
    domain: 'study',
    tier: 0,
    description: '读取当前登录听友的收听进度、收藏统计与最近听道笔记（只读，需 Authorization: Bearer <token>）。',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 } },
    },
  },
  {
    name: 'get_community_pulse',
    domain: 'community',
    tier: 0,
    description: '获取最新听友动态流（≤5 条）与近 7 天热门讲道（只读）。',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 10, default: 5 } },
    },
  },
  {
    name: 'propose_note',
    domain: 'proposals',
    tier: 1,
    description: '两阶段安全写入：起草一条带时间戳的听道笔记，进入 mcp_proposals 收件箱待本人在端内确认后入库。',
    inputSchema: {
      type: 'object',
      properties: {
        lessonId: { type: 'string' },
        timeSec: { type: 'number', minimum: 0, default: 0 },
        text: { type: 'string', minLength: 1, maxLength: 2000 },
      },
      required: ['lessonId', 'text'],
    },
  },
  {
    name: 'propose_bookmark',
    domain: 'proposals',
    tier: 1,
    description: '两阶段安全写入：提案收藏一节讲道（可附带时间戳），进入收件箱待端内确认后加入收藏夹。',
    inputSchema: {
      type: 'object',
      properties: {
        lessonId: { type: 'string' },
        timeSec: { type: 'number', minimum: 0, default: 0 },
        reason: { type: 'string', maxLength: 200 },
      },
      required: ['lessonId'],
    },
  },
  {
    name: 'propose_playlist',
    domain: 'proposals',
    tier: 1,
    description: '两阶段安全写入：为听友编排一份专题听单（如 3 天灵修听单），返回一键导入播放队列直达链接并进入端内收件箱。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 80, description: '听单名称（如：平安与信靠 3 日听单）' },
        lessonIds: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 15, description: '按收听顺序排列的课程 ID/短码' },
        reason: { type: 'string', maxLength: 300, description: '编排思路与收听建议' },
      },
      required: ['title', 'lessonIds'],
    },
  },
  {
    name: 'propose_transcript_edit',
    domain: 'proposals',
    tier: 1,
    description: '两阶段安全写入：提交讲道文字稿修订建议，进入 mcp_proposals 收件箱待端内确认后生效。',
    inputSchema: {
      type: 'object',
      properties: {
        lessonId: { type: 'string' },
        sSec: { type: 'number', minimum: 0 },
        wasText: { type: 'string', minLength: 1, maxLength: 500 },
        bodyText: { type: 'string', minLength: 1, maxLength: 500 },
      },
      required: ['lessonId', 'sSec', 'wasText', 'bodyText'],
    },
  },
];

export const MCP_RESOURCES = [
  {
    uri: 'tingdao://catalog/summary',
    name: '听到课程总览',
    description: '全站书卷数、讲员数、讲道总数与高频主题摘要',
    mimeType: 'application/json',
  },
  {
    uri: 'tingdao://catalog/speakers',
    name: '听到讲员名录',
    description: '全部讲员列表、主讲书卷与课程数量',
    mimeType: 'application/json',
  },
  {
    uri: 'tingdao://catalog/topics',
    name: '听到高频主题标签',
    description: '全站查经与讲道主题词频列表',
    mimeType: 'application/json',
  },
];

export const MCP_PROMPTS = [
  {
    name: 'bible_study_guide',
    description: '查经小组备课助手：围绕指定经文/书卷从听到找讲道、读文字稿，输出核心要点、时间戳直达链接与 5 个小组讨论题',
    arguments: [{ name: 'passage', description: '经文或书卷章节，如“罗马书 8 章”或“约 15:1-8”', required: true }],
  },
  {
    name: 'sermon_compare',
    description: '跨讲员解经对照：对比多位牧师对同一卷书或经文的讲解重点，附原话时间戳引用',
    arguments: [{ name: 'topic_or_passage', description: '要对比的经文或神学主题', required: true }],
  },
  {
    name: 'situational_playlist',
    description: '情境化寻道听单：根据听友当前处境或情绪，编排 3 篇循序渐进的讲道并生成一键播放队列链接',
    arguments: [{ name: 'situation', description: '当前处境或主题，如“工作焦虑、失眠”“婚姻沟通”', required: true }],
  },
  {
    name: 'devotional_recap',
    description: '个人灵修复盘：读取我的近期收听进度与笔记，总结本周收获并起草补充笔记提案',
    arguments: [],
  },
  {
    name: 'transcript_proofread',
    description: '文字稿经文校对：读取指定讲道文字稿，检查圣经人名地名与经文引用错别字，并批量提交勘误提案',
    arguments: [{ name: 'lessonId', description: '课程短码或 ID（如 32/35）', required: true }],
  },
];

// ── JSON-RPC 小工具 ──
export function fmtClock(sec) {
  const t = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(t / 60);
  const s = String(t % 60).padStart(2, '0');
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function rpcOk(id, result) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

export function rpcErr(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  return { jsonrpc: '2.0', id: id ?? null, error: err };
}

export function toolText(obj, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

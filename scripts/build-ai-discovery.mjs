#!/usr/bin/env node
/**
 * 听到（Tingdao）公网 AI 发现与可收录静态资产离线生成器
 *
 * 从 public/data/v2/catalog-zh.json 与 public/data/short-ids.json 确定性生成：
 * - robots.txt（放行主流搜索与 AI 检索爬虫）
 * - sitemap.xml（收录首页、专题、全部书卷短链、讲员短链与课程短链）
 * - llms.txt（AI 时代站点总览与引用规范）
 * - llms-full.txt（全量讲员与书卷/专辑无截断索引）
 * - .well-known/mcp.json（Remote MCP 自动发现清单）
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const ORIGIN = 'https://td.askbible.me';

function xmlEsc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export async function buildAiDiscovery(distDir) {
  const catalogPath = path.join(distDir, 'data/v2/catalog-zh.json');
  const catalog = JSON.parse(await fs.readFile(catalogPath, 'utf8'));
  const today = (catalog.generatedAt || new Date().toISOString()).slice(0, 10);

  const books = catalog.books || [];
  const speakers = catalog.speakers || [];
  const topics = catalog.topics || [];
  const readingModules = catalog.readingModules || [];

  let totalLessons = 0;
  const lessonUrls = [];
  const bookUrls = [];
  const speakerUrls = [];

  for (const b of books) {
    if (b.shortId != null) {
      bookUrls.push({ loc: `${ORIGIN}/${b.shortId}`, name: b.name, category: b.category || '', count: b.lessonCount || 0 });
    }
    for (const s of b.series || []) {
      for (const l of s.lessons || []) {
        totalLessons += 1;
        if (l.short) {
          lessonUrls.push(`${ORIGIN}/${l.short}`);
        }
      }
    }
  }

  for (const sp of speakers) {
    if (sp.shortId != null) {
      speakerUrls.push({
        loc: `${ORIGIN}/s${sp.shortId}`,
        name: sp.fullName || sp.name,
        count: sp.lessonCount || 0,
        info: sp.info || '',
      });
    }
  }

  // 1. robots.txt（全放行搜索引擎与主流 AI 爬虫，仅隔离用户认证/同步/后台接口）
  const robotsTxt = [
    '# 听到（Tingdao）— Open Web：欢迎搜索引擎与 AI 检索助手收录、引用公开讲道目录',
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/auth/',
    'Disallow: /api/sync',
    'Disallow: /api/account',
    'Disallow: /api/admin/',
    'Disallow: /api/push/',
    'Disallow: /api/mcp/',
    '',
    ...[
      'Googlebot',
      'Bingbot',
      'Applebot',
      'Applebot-Extended',
      'Google-Extended',
      'GPTBot',
      'OAI-SearchBot',
      'ChatGPT-User',
      'ClaudeBot',
      'Claude-SearchBot',
      'anthropic-ai',
      'PerplexityBot',
      'CCBot',
    ].flatMap((ua) => [`User-agent: ${ua}`, 'Allow: /', '']),
    `Sitemap: ${ORIGIN}/sitemap.xml`,
    `# AI Site Guide: ${ORIGIN}/llms.txt`,
    `# Full AI Index: ${ORIGIN}/llms-full.txt`,
    `# MCP Server: ${ORIGIN}/.well-known/mcp.json`,
    '',
  ].join('\n');

  // 2. sitemap.xml（首页 + 专题 + 书卷 + 讲员 + 全站短链课程）
  const urlEntries = [
    { loc: `${ORIGIN}/`, priority: '1.0', changefreq: 'daily' },
    { loc: `${ORIGIN}/web/`, priority: '0.9', changefreq: 'daily' },
    { loc: `${ORIGIN}/about`, priority: '0.6', changefreq: 'monthly' },
    { loc: `${ORIGIN}/legal/privacy`, priority: '0.4', changefreq: 'monthly' },
    { loc: `${ORIGIN}/legal/terms`, priority: '0.4', changefreq: 'monthly' },
    { loc: `${ORIGIN}/METHODOLOGY/`, priority: '0.7', changefreq: 'monthly' },
    { loc: `${ORIGIN}/strong-home/`, priority: '0.7', changefreq: 'monthly' },
    { loc: `${ORIGIN}/MEN/`, priority: '0.7', changefreq: 'monthly' },
    { loc: `${ORIGIN}/MEN-LIFE/`, priority: '0.7', changefreq: 'monthly' },
    { loc: `${ORIGIN}/MEN-PORTRAITS/`, priority: '0.7', changefreq: 'monthly' },
    { loc: `${ORIGIN}/WOMEN-V2/`, priority: '0.7', changefreq: 'monthly' },
    { loc: `${ORIGIN}/WOMEN-V4/`, priority: '0.7', changefreq: 'monthly' },
    { loc: `${ORIGIN}/JOHN/`, priority: '0.7', changefreq: 'monthly' },
    ...bookUrls.map((b) => ({ loc: b.loc, priority: '0.8', changefreq: 'weekly' })),
    ...speakerUrls.map((s) => ({ loc: s.loc, priority: '0.7', changefreq: 'weekly' })),
    ...lessonUrls.map((loc) => ({ loc, priority: '0.6', changefreq: 'monthly' })),
  ];

  const sitemapXml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urlEntries
      .map(
        (u) =>
          `  <url><loc>${xmlEsc(u.loc)}</loc><lastmod>${today}</lastmod><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`,
      )
      .join('\n') +
    '\n</urlset>\n';

  // 3. llms.txt（AI 易读站点地图、MCP 工具说明与引用规范）
  const topSpeakers = [...speakerUrls].sort((a, b) => b.count - a.count).slice(0, 15);
  const topBooks = [...bookUrls].sort((a, b) => b.count - a.count).slice(0, 30);
  const topTopics = topics.slice(0, 20).map((t) => (Array.isArray(t) ? `${t[0]}(${t[1]})` : String(t)));

  const llmsTxt = [
    '# 听到（Tingdao）',
    '',
    '> 华人基督徒主日班讲道集与查经资源站（免费、无广告、跨端同步）。Open Web 全开放、可收录、可引用、可嵌入的公开内容平台，收录 66 卷圣经逐章查经、专题讲道、听道文字稿与查经读物。',
    '',
    `- 官网：${ORIGIN}/`,
    `- 完整全量索引：${ORIGIN}/llms-full.txt`,
    `- 规模：${books.length} 个书卷与专辑 · ${speakers.length} 位讲员 · ${totalLessons} 课讲道`,
    `- 更新日期：${today}`,
    '',
    '## AI 与 Agent 接入方式（推荐）',
    '',
    `- **Remote MCP 端点**：\`${ORIGIN}/mcp\`（JSON-RPC 2.0，协议版本 \`2025-03-26\`，CORS \`*\` 全开放）`,
    `- **MCP 自动发现清单**：${ORIGIN}/.well-known/mcp.json`,
    '- **公开只读能力（免登录）**：`get_system_manifest`、`expand_domain_tools`、`browse_catalog`、`search_sermons`、`search_by_scripture`、`get_lesson_detail`、`get_lesson_transcript`、`search_transcript_quotes`、`get_community_pulse`',
    '- **个人同步与两阶段安全提案（需听友在「我的 → 连接我的 AI」生成个人密钥 `Bearer td_mcp_...`）**：`get_user_study_state`、`propose_note`、`propose_bookmark`、`propose_playlist`、`propose_transcript_edit`（所有写操作均先隔离落入收件箱，由听友在端内一键确认后入库）',
    `- **Markdown 直读**：支持 \`Accept: text/markdown\`、\`?format=md\`，或直接访问 \`.md\` 路径后缀（如 \`${ORIGIN}/52/1.md\`、\`${ORIGIN}/52.md\`、\`${ORIGIN}/s1.md\`）。`,
    `- **开放跨域只读数据（CORS \`*\`）**：\`${ORIGIN}/data/v2/catalog-zh.json\`、\`${ORIGIN}/data/v2/catalog-en.json\`、\`${ORIGIN}/data/short-ids.json\``,
    `- **跨站纯净嵌入（iframe）**：在任意页面或短链追加 \`?embed=1\`（如 \`${ORIGIN}/52/1?embed=1\`），自动隐藏底部导航栏与安装引导条，未设 \`X-Frame-Options\` 与限制性 \`frame-ancestors\`。`,
    '',
    '## URL 短链与端内直达协议',
    '',
    `- 书卷 / 专辑：\`${ORIGIN}/<书卷短号>\`（如 \`${ORIGIN}/52\`、\`${ORIGIN}/52.md\`）`,
    `- 单课讲道：\`${ORIGIN}/<书卷短号>/<课号>\`（如 \`${ORIGIN}/52/1\`、\`${ORIGIN}/52/1.md\`）`,
    `- 精确时间戳直达播放：\`${ORIGIN}/52/1?t=860&rate=1.25&autoplay=1\``,
    `- AI 专题听单队列导入：\`${ORIGIN}/?queue=52/1,52/2,32/35\``,
    `- 讲员主页：\`${ORIGIN}/s<讲员短号>\`（如 \`${ORIGIN}/s1\`、\`${ORIGIN}/s1.md\`）`,
    '',
    '## 主要讲员',
    ...topSpeakers.map((s) => `- [${s.name}](${s.loc})：${s.count} 课${s.info ? `（${s.info}）` : ''}`),
    '',
    '## 热门书卷与专辑',
    ...topBooks.map((b) => `- [${b.name}](${b.loc})：${b.category ? `${b.category} · ` : ''}${b.count} 课`),
    '',
    '## 高频主题标签',
    topTopics.join(' · '),
    '',
    '## 专题读物',
    `- [专题课方法论](${ORIGIN}/METHODOLOGY/)：6,818 篇本地经节索引与五步查经方法论`,
    ...readingModules.map((m) => `- [${m.title}](${ORIGIN}${m.href})：${m.subtitle || ''}`),
    '',
  ].join('\n');

  // 4. llms-full.txt（全量讲员与书卷/专辑无截断索引）
  const allSpeakersSorted = [...speakerUrls].sort((a, b) => b.count - a.count);
  const categoryOrder = ['旧约', '新约', '系列', '笔记', '英文'];
  const booksByCategory = new Map();
  for (const b of bookUrls) {
    const cat = b.category || '其他';
    if (!booksByCategory.has(cat)) booksByCategory.set(cat, []);
    booksByCategory.get(cat).push(b);
  }
  const orderedCategories = [
    ...categoryOrder.filter((c) => booksByCategory.has(c)),
    ...[...booksByCategory.keys()].filter((c) => !categoryOrder.includes(c)),
  ];

  const llmsFullTxt = [
    '# 听到（Tingdao）— 全量开放索引 (llms-full.txt)',
    '',
    '> 对人类与 AI 同等开放、可收录、可引用、可嵌入的公开内容平台（Open, Crawl-Friendly, Citable, and Embeddable Web）。',
    '',
    `- 官网：${ORIGIN}/`,
    `- 精简导览：${ORIGIN}/llms.txt`,
    `- 更新日期：${today}`,
    `- 总规模：${books.length} 个书卷与专辑 · ${speakers.length} 位讲员 · ${totalLessons} 课讲道`,
    '',
    '## Open Web 四维开放规范',
    '',
    '- **SEO & AI-Crawler Friendly**：`robots.txt` 全放行搜索引擎与主流 AI 爬虫，全站无 `noindex`，每页提供唯一 `<link rel="canonical">`、OpenGraph 与 JSON-LD 结构化数据。',
    '- **Open Citability & Machine-Readable**：支持永久短链、`llms.txt` / `llms-full.txt`、`.md` 后缀 / `?format=md` / `Accept: text/markdown` 直出，以及开放 Remote MCP (`/mcp`)。',
    `- **CORS-Open Public Read API**：\`/data/*\`、\`/llms.txt\`、\`/llms-full.txt\`、\`/mcp\` 及公开只读接口统一返回 \`Access-Control-Allow-Origin: *\`。`,
    `- **Frame-Friendly & Embeddable**：公开页面不设 \`X-Frame-Options\` 与限制性 \`frame-ancestors\`，支持 \`?embed=1\` 纯净嵌入模式。`,
    '',
    '## 公开只读数据与接口清单（CORS *）',
    '',
    `- 中文全量目录 JSON：\`${ORIGIN}/data/v2/catalog-zh.json\``,
    `- 英文目录 JSON：\`${ORIGIN}/data/v2/catalog-en.json\``,
    `- 永久短链映射表：\`${ORIGIN}/data/short-ids.json\``,
    `- Remote MCP 端点：\`${ORIGIN}/mcp\``,
    `- MCP 自动发现清单：\`${ORIGIN}/.well-known/mcp.json\``,
    `- 公开听友动态流：\`${ORIGIN}/api/home-feed\``,
    `- 热门讲道榜：\`${ORIGIN}/api/stats/hot\``,
    '',
    '## 永久短链、Markdown 与嵌入协议',
    '',
    `- 书卷 / 专辑：\`${ORIGIN}/<id>\` · Markdown：\`${ORIGIN}/<id>.md\` · 嵌入：\`${ORIGIN}/<id>?embed=1\``,
    `- 单课讲道：\`${ORIGIN}/<id>/<ep>\` · Markdown：\`${ORIGIN}/<id>/<ep>.md\` · 嵌入：\`${ORIGIN}/<id>/<ep>?embed=1\``,
    `- 精确时间点播放：\`${ORIGIN}/<id>/<ep>?t=860&rate=1.25&autoplay=1\``,
    `- 讲员主页：\`${ORIGIN}/s<id>\` · Markdown：\`${ORIGIN}/s<id>.md\` · 嵌入：\`${ORIGIN}/s<id>?embed=1\``,
    `- AI 听单队列导入：\`${ORIGIN}/?queue=52/1,52/2,32/35\``,
    '',
    `## 全部讲员（共 ${allSpeakersSorted.length} 位）`,
    ...allSpeakersSorted.map((s) => `- [${s.name}](${s.loc})（[Markdown](${s.loc}.md)）：${s.count} 课${s.info ? ` · ${s.info}` : ''}`),
    '',
    `## 全部书卷与专辑（共 ${bookUrls.length} 项）`,
    ...orderedCategories.flatMap((cat) => [
      '',
      `### ${cat}`,
      ...booksByCategory
        .get(cat)
        .map((b) => `- [${b.name}](${b.loc})（[Markdown](${b.loc}.md)）：${b.count} 课`),
    ]),
    '',
    '## 专题读物与独立子站',
    `- [专题课方法论](${ORIGIN}/METHODOLOGY/)：6,818 篇本地经节索引与五步查经方法论`,
    `- [关于听到 · 下载安装](${ORIGIN}/about)：多端安装与开放接入说明`,
    ...readingModules.map((m) => `- [${m.title}](${ORIGIN}${m.href})：${m.subtitle || ''}`),
    '',
    '## 高频主题标签',
    topics.map((t) => (Array.isArray(t) ? `${t[0]}(${t[1]})` : String(t))).join(' · '),
    '',
  ].join('\n');

  // 4. .well-known/mcp.json
  const mcpDiscovery = {
    schemaVersion: '1.0',
    name: 'tingdao-mcp',
    displayName: '听到（Tingdao）圣经讲道与查经 MCP',
    description: '检索 66 卷圣经讲道目录、按经文反查讲道、分段读取讲道文字稿与时间戳引用，并在用户授权下查询个人收听记录或提交笔记/听单/勘误提案。',
    homepage: `${ORIGIN}/`,
    llmsTxt: `${ORIGIN}/llms.txt`,
    protocol: 'mcp',
    protocolVersion: '2025-03-26',
    transport: {
      type: 'streamable-http',
      url: `${ORIGIN}/mcp`,
      method: 'POST',
    },
    authentication: {
      publicRead: true,
      personalTools: {
        type: 'bearer',
        prefix: 'td_mcp_',
        howToObtain: '登录听到网页或 App，进入「我的 → 连接我的 AI（MCP）」一键生成可吊销的个人密钥。',
      },
    },
    capabilities: {
      tools: true,
      resources: true,
      prompts: true,
    },
    domains: ['catalog', 'transcript', 'study', 'community', 'proposals'],
  };

  await fs.writeFile(path.join(distDir, 'robots.txt'), robotsTxt, 'utf8');
  await fs.writeFile(path.join(distDir, 'sitemap.xml'), sitemapXml, 'utf8');
  await fs.writeFile(path.join(distDir, 'llms.txt'), llmsTxt, 'utf8');
  await fs.writeFile(path.join(distDir, 'llms-full.txt'), llmsFullTxt, 'utf8');
  await fs.mkdir(path.join(distDir, '.well-known'), { recursive: true });
  await fs.writeFile(path.join(distDir, '.well-known/mcp.json'), `${JSON.stringify(mcpDiscovery, null, 2)}\n`, 'utf8');

  return {
    books: bookUrls.length,
    speakers: speakerUrls.length,
    lessons: lessonUrls.length,
    sitemapUrls: urlEntries.length,
  };
}

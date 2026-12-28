/**
 * 分享链接预览（Cloudflare Pages Function，只管首页 `/`）。见 docs/DECISIONS.md D-3。
 *
 * 微信 / WhatsApp 等抓预览不跑 JS，所以按 `?l=<课 key>` 在服务器端把这一篇的标题、讲员·系列·日期
 * 填进 <title> / description / og 标签；数据是构建时生成的 /data/share-meta.json（scripts/build-share-meta.mjs）。
 * 预览图按「这一课的封面 → 讲员卡 → App 图」取（D-27）。
 * `?b=<书卷 / 专辑 key>`（D-56）同理，表里存成 "b:<key>"。数字短网址 `/12`、`/12/3`、`/s5`（D-123）见 [[path]].js。
 * 没有 `?l=` 或查不到这一课：保持 index.html 里的首页文案，只把 og:url / og:image 补成当前域的绝对地址（抗封换域也对）。
 */
const VERSE = '听到 · 信道是从听道而来，听道是从神的话语而来。罗10:17';
const MEDIA = 'https://td-media.askbible.me/'; // 封面所在的 media 域
const PUBLIC_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type',
};

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function wantsMarkdown(request, url) {
  if (url.searchParams.get('format') === 'md') return true;
  const accept = (request.headers.get('Accept') || '').toLowerCase();
  return accept.includes('text/markdown') || accept.includes('text/x-markdown');
}

function buildJsonLd(url, metaKey, m, canonicalUrl, imageUrl) {
  if (!m) {
    return {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: '听到（Tingdao）',
      alternateName: 'Tingdao Bible Sermons',
      url: `${url.origin}/`,
      description: '华人基督徒主日班讲道集与查经资源站，收录 66 卷圣经讲道、听道文字稿与查经读物。',
      potentialAction: {
        '@type': 'SearchAction',
        target: `${url.origin}/#/search?q={search_term_string}`,
        'query-input': 'required name=search_term_string',
      },
    };
  }
  const [title, line] = m;
  const isSpeaker = String(metaKey || '').startsWith('s:');
  const isBook = String(metaKey || '').startsWith('b:');
  if (isSpeaker) {
    return {
      '@context': 'https://schema.org',
      '@type': 'Person',
      name: title,
      description: `${line} · ${VERSE}`,
      url: canonicalUrl,
      image: imageUrl,
      inLanguage: 'zh-CN',
      affiliation: { '@type': 'Organization', name: '听到（Tingdao）', url: `${url.origin}/` },
    };
  }
  if (isBook) {
    return {
      '@context': 'https://schema.org',
      '@type': 'PodcastSeries',
      name: title,
      description: `${line} · ${VERSE}`,
      url: canonicalUrl,
      image: imageUrl,
      inLanguage: 'zh-CN',
      publisher: { '@type': 'Organization', name: '听到（Tingdao）', url: `${url.origin}/` },
    };
  }
  return {
    '@context': 'https://schema.org',
    '@type': 'PodcastEpisode',
    name: title,
    description: `${line} · ${VERSE}`,
    url: canonicalUrl,
    image: imageUrl,
    inLanguage: 'zh-CN',
    partOfSeries: { '@type': 'PodcastSeries', name: line.split(' · ')[0] || '听到讲道集', url: `${url.origin}/` },
    publisher: { '@type': 'Organization', name: '听到（Tingdao）', url: `${url.origin}/` },
  };
}

function buildMarkdownDoc(url, metaKey, m, canonicalUrl) {
  if (!m) {
    return [
      '# 听到（Tingdao）',
      '',
      `> ${VERSE}`,
      '',
      '华人基督徒主日班讲道集与查经资源站（Open Web 全开放、可收录、可引用、可嵌入），收录 66 卷圣经逐章查经、专题讲道与文字稿。',
      '',
      `- 首页：${url.origin}/`,
      `- AI 站点指南：${url.origin}/llms.txt`,
      `- 全量索引：${url.origin}/llms-full.txt`,
      `- 开放目录 JSON (CORS *)：${url.origin}/data/v2/catalog-zh.json`,
      `- Remote MCP 端点：${url.origin}/mcp`,
      `- MCP 发现清单：${url.origin}/.well-known/mcp.json`,
      `- Sitemap：${url.origin}/sitemap.xml`,
      `- 纯净 iframe 嵌入：${url.origin}/?embed=1`,
      '',
    ].join('\n');
  }
  const [title, line] = m;
  const isSpeaker = String(metaKey || '').startsWith('s:');
  const isBook = String(metaKey || '').startsWith('b:');
  const typeLabel = isSpeaker ? '讲员主页' : isBook ? '圣经书卷 / 讲道专辑' : '单课讲道';
  const mdUrl = canonicalUrl.includes('?') ? `${canonicalUrl}&format=md` : `${canonicalUrl}.md`;
  const embedUrl = `${canonicalUrl}${canonicalUrl.includes('?') ? '&' : '?'}embed=1`;
  return [
    `# ${title}`,
    '',
    `- 信息：${line}`,
    `- 类型：${typeLabel}`,
    `- 永久链接：${canonicalUrl}`,
    `- Markdown 直读：${mdUrl}`,
    `- 纯净嵌入链接：${embedUrl}`,
    !isBook && !isSpeaker ? `- 指定时间点直达：${canonicalUrl}?t=0&autoplay=1` : null,
    `- 读取完整文字稿与跨课检索：通过 Remote MCP \`${url.origin}/mcp\` 调用 \`get_lesson_transcript\` / \`search_sermons\``,
    '',
    `> ${VERSE}`,
    '',
  ]
    .filter((x) => x !== null)
    .join('\n');
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: PUBLIC_CORS });
}

export async function onRequestHead(ctx) {
  const res = await onRequestGet(ctx);
  return new Response(null, { status: res.status, statusText: res.statusText, headers: res.headers });
}

export async function onRequestGet({ request, env, next, waitUntil }) {
  const url = new URL(request.url);
  const key = url.searchParams.get('l');
  const bk = url.searchParams.get('b');
  const hasAppQuery = ['l', 'b', 'embed', 'route', 'v', 'queue', 'view', 'from', 'tx', 'install_if_missing']
    .some((k) => url.searchParams.has(k));
  const ua = request.headers.get('user-agent') || '';
  const isNativePack =
    request.headers.get('x-packstore') === '1' ||
    /Dalvik|CFNetwork|Tingdao/i.test(ua);
  const isPlainSiteHome =
    url.pathname === '/' &&
    !hasAppQuery &&
    !wantsMarkdown(request, url) &&
    !isNativePack;
  if (isPlainSiteHome) {
    const siteRes = await env.ASSETS.fetch(new Request(new URL('/site-home.html', url), { method: 'GET' }));
    if (siteRes.ok) {
      const h = new Headers(siteRes.headers);
      h.set('Content-Type', 'text/html; charset=utf-8');
      h.set('Access-Control-Allow-Origin', '*');
      h.set('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400');
      return new Response(siteRes.body, { status: 200, headers: h });
    }
  }
  if (request.method === 'GET' && !key && !bk && !wantsMarkdown(request, url) && url.origin === 'https://td.askbible.me') {
    const edgeCache = typeof caches !== 'undefined' ? caches.default : null;
    if (edgeCache) {
      const cacheKey = new Request('https://td.askbible.me/?__app=1', { method: 'GET' });
      const hit = await edgeCache.match(cacheKey);
      if (hit) {
        const h = new Headers(hit.headers);
        h.set('X-TD-Cache', 'HIT');
        return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers: h });
      }
      const res = await preview(await next(), env, url, null, `${url.origin}/`, request);
      if (res.status === 200 && (res.headers.get('content-type') || '').includes('text/html')) {
        waitUntil?.(edgeCache.put(cacheKey, res.clone()));
      }
      return res;
    }
  }
  const ogUrl = key ? `${url.origin}/?l=${encodeURIComponent(key)}` : bk ? `${url.origin}/?b=${encodeURIComponent(bk)}` : `${url.origin}/`;
  return preview(await next(), env, url, key || bk ? (key || `b:${bk}`) : null, ogUrl, request);
}

let shareMetaCache = null;

async function getShareMeta(env, url) {
  if (shareMetaCache) return shareMetaCache;
  try {
    const r = await env.ASSETS.fetch(new URL('/data/share-meta.json', url));
    if (r.ok) shareMetaCache = await r.json();
  } catch {}
  return shareMetaCache;
}

/** 讲员分享图改版时递增版本号，让社交平台 / 边缘按新地址重新抓取（只给改过图的讲员加）。 */
const SHARE_VER = { gaolu: '20261225' };

/** 按 share-meta.json 里 metaKey 那一条填预览与结构化语义；查不到保持首页文案。[[path]].js（数字短网址）也用 */
export async function preview(res, env, url, metaKey, ogUrl, request = null, opts = {}) {
  let m = null;
  if (metaKey) {
    const dict = await getShareMeta(env, url);
    if (dict) m = dict[metaKey] || null;
  }

  const canonicalUrl = m ? ogUrl : `${url.origin}/`;
  const mdLinkUrl = canonicalUrl.includes('?') ? `${canonicalUrl}&format=md` : canonicalUrl === `${url.origin}/` ? `${url.origin}/?format=md` : `${canonicalUrl}.md`;

  // AI Agent / 爬虫请求 Markdown（Accept / ?format=md / .md 后缀）时直接返回纯净 Markdown 视图
  if (opts.forceMd || (request && wantsMarkdown(request, url))) {
    const md = buildMarkdownDoc(url, metaKey, m, canonicalUrl);
    return new Response(request?.method === 'HEAD' ? null : md, {
      status: 200,
      headers: {
        ...PUBLIC_CORS,
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
        Vary: 'Accept',
        Link: `<${url.origin}/.well-known/mcp.json>; rel="describedby", <${url.origin}/llms.txt>; rel="alternate"; type="text/plain"`,
      },
    });
  }

  if (!(res.headers.get('content-type') || '').includes('text/html')) return res;

  // 生产主域普通首页已在构建期预置 canonical / JSON-LD / noscript，直接跳过 HTMLRewriter 流式改写
  if (!m && url.origin === 'https://td.askbible.me') {
    const h = new Headers(res.headers);
    h.set('Access-Control-Allow-Origin', '*');
    h.set('Vary', 'Accept');
    h.set('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400');
    return new Response(res.body, { status: res.status, headers: h });
  }
  const set = (sel, v) => ({ element: (e) => e.setAttribute('content', v) });
  // 预览图（D-27）：这一课的横版封面（"c:"，在 media 域）→ 讲员卡（"s:"，本站 /share/）→ App 图
  const pic = String(m?.[2] || '');
  const image = pic.startsWith('c:')
    ? [`${MEDIA}${pic.slice(2)}`, 960, 540]
    : pic.startsWith('s:')
      ? [`${url.origin}/share/${pic.slice(2)}.jpg${SHARE_VER[pic.slice(2)] ? `?v=${SHARE_VER[pic.slice(2)]}` : ''}`, 1200, 630]
      : [`${url.origin}/icons/icon-512.png`, 512, 512];

  const jsonLd = JSON.stringify(buildJsonLd(url, metaKey, m, canonicalUrl, image[0])).replace(/</g, '\\u003c');
  const noscriptSummary = m
    ? `<noscript data-td-seo="1"><article><h1>${escHtml(m[0])}</h1><p>${escHtml(m[1])}</p><p>${escHtml(VERSE)}</p><p><a href="${escHtml(canonicalUrl)}">收听本课</a> · <a href="${escHtml(url.origin)}/llms.txt">AI 索引</a></p></article></noscript>`
    : `<noscript data-td-seo="1"><main><h1>听到（Tingdao）</h1><p>${escHtml(VERSE)}</p><p>主日班讲道集与 66 卷圣经查经资源站。</p></main></noscript>`;

  let rw = new HTMLRewriter()
    // 先移除构建期预置的首页 SEO 节点（避免子页出现重复 canonical / JSON-LD / noscript），保留字体降级 <noscript>
    .on('[data-td-seo]', { element: (e) => e.remove() })
    .on('link[rel="canonical"]', { element: (e) => e.remove() })
    .on('link[rel="alternate"][type="text/markdown"]', { element: (e) => e.remove() })
    .on('script[type="application/ld+json"]', { element: (e) => e.remove() })
    .on('meta[property="og:url"]', set('', canonicalUrl))
    .on('meta[property="og:image"]', set('', image[0]))
    .on('meta[property="og:image:width"]', set('', String(image[1])))
    .on('meta[property="og:image:height"]', set('', String(image[2])))
    // 横图要大卡片才显示得开
    .on('meta[name="twitter:card"]', set('', image[1] > image[2] ? 'summary_large_image' : 'summary'))
    .on('head', {
      element(e) {
        e.append(
          `<link rel="canonical" href="${escHtml(canonicalUrl)}" data-td-seo="1">` +
            `<link rel="alternate" type="text/markdown" href="${escHtml(mdLinkUrl)}" data-td-seo="1">` +
            `<script type="application/ld+json" data-td-seo="1">${jsonLd}</script>`,
          { html: true },
        );
      },
    })
    .on('body', {
      element(e) {
        e.prepend(noscriptSummary, { html: true });
      },
    });
  if (m) {
    const [title, line] = m;
    const desc = `${line}\n${VERSE}`;
    rw = rw
      .on('title', { element: (e) => e.setInnerContent(`${title} · 听到`) })
      .on('meta[name="description"]', set('', desc))
      .on('meta[property="og:title"]', set('', title))
      .on('meta[property="og:description"]', set('', desc));
  }
  const out = rw.transform(res);
  // 按篇内容不同，别让边缘缓存把一篇的预览发给另一篇；普通首页允许边缘短缓存
  const h = new Headers(out.headers);
  h.set('Access-Control-Allow-Origin', '*');
  h.set('Vary', 'Accept');
  if (m) h.set('Cache-Control', 'public, max-age=300');
  else h.set('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400');
  return new Response(out.body, { status: out.status, headers: h });
}

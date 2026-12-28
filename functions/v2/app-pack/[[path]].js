const MEDIA_BASE = 'https://td-media.askbible.me';
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
};

const MIME_BY_EXT = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  webmanifest: 'application/manifest+json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  ttf: 'font/ttf',
  woff2: 'font/woff2',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  txt: 'text/plain; charset=utf-8',
};

// 包文件只给原生壳下载、逐字节核 sha256：一律按二进制返回并禁止边缘改写，
// 否则 Cloudflare 邮箱混淆等会改 HTML（legal/support.html 的 mailto 被改写，D-315）
function packFileHeaders(headers) {
  headers.set('Content-Type', 'application/octet-stream');
  headers.set('Cache-Control', 'public, max-age=31536000, immutable, no-transform');
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
}

function isSafeRelPath(rel) {
  return Boolean(rel) && !rel.startsWith('/') && !rel.includes('..') && !rel.includes('\\') && !rel.includes('\0');
}

function jsonError(error, status) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache',
      ...CORS_HEADERS,
    },
  });
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestHead(ctx) {
  const res = await onRequestGet(ctx);
  return new Response(null, { status: res.status, statusText: res.statusText, headers: res.headers });
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const subPath = url.pathname.replace(/^\/v2\/app-pack\/?/, '');

  if (subPath === 'pack-manifest.json') {
    const [assetRes, r2Res] = await Promise.all([
      env.ASSETS.fetch(new URL('/v2/app-pack/pack-manifest.json', url)).catch(() => null),
      fetch(`${MEDIA_BASE}/v2/app-pack/pack-manifest.json?t=${Date.now()}`, {
        cf: { cacheTtl: 0, cacheEverything: false },
      }).catch(() => null),
    ]);
    let assetJson = null;
    let r2Json = null;
    if (assetRes?.ok) assetJson = await assetRes.clone().json().catch(() => null);
    if (r2Res?.ok) r2Json = await r2Res.clone().json().catch(() => null);

    // R2 清单优先于 Pages 静态产物（支持仅发 R2 热更包或 --promote-preview 秒切全量）
    const pick =
      r2Json && (!assetJson || Number(r2Json.builtAt || 0) >= Number(assetJson.builtAt || 0))
        ? r2Json
        : assetJson;
    if (!pick) return jsonError('manifest_not_found', 404);
    return new Response(JSON.stringify(pick), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store, no-cache',
        ...CORS_HEADERS,
      },
    });
  }

  if (subPath === 'pack-manifest-preview.json') {
    const upstream = await fetch(`${MEDIA_BASE}/v2/app-pack/pack-manifest-preview.json`, {
      cf: { cacheTtl: 0, cacheEverything: false },
    }).catch(() => null);
    if (!upstream || !upstream.ok) return jsonError('preview_manifest_not_found', upstream?.status || 404);
    return new Response(upstream.body, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store, no-cache',
        ...CORS_HEADERS,
      },
    });
  }

  const m = /^bundles\/([a-zA-Z0-9_-]{4,64})\/(.+)$/.exec(subPath);
  if (!m) return jsonError('invalid_pack_path', 404);
  const [, bundleId, rel] = m;
  if (!isSafeRelPath(rel)) return jsonError('invalid_relative_path', 400);

  let currentBundleId = '';
  try {
    const curRes = await env.ASSETS.fetch(new URL('/v2/app-pack/pack-manifest.json', url));
    if (curRes.ok) {
      const cur = await curRes.json();
      currentBundleId = String(cur?.bundleId || '');
    }
  } catch {}

  if (currentBundleId && bundleId === currentBundleId) {
    const fetchPath = rel === 'app-shell.html' ? '/app-shell.html' : `/${rel}`;
    let assetRes = await env.ASSETS.fetch(new URL(fetchPath, url)).catch(() => null);
    // Pages 对 *.html 做去后缀 308（about.html -> /about）：跟一次同源跳转取原文件，
    // 否则安卓/桌面壳逐文件 sha 校验失败、整包放弃（2026-12-12 三星收不到神学底栏的根因，D-315）
    if (assetRes && assetRes.status >= 300 && assetRes.status < 400) {
      const loc = assetRes.headers.get('Location');
      const next = loc ? new URL(loc, url) : null;
      assetRes = next && next.origin === url.origin ? await env.ASSETS.fetch(next).catch(() => null) : null;
    }
    if (assetRes?.ok) {
      const headers = new Headers(assetRes.headers);
      packFileHeaders(headers);
      for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v);
      return new Response(assetRes.body, { status: 200, headers });
    }
  }

  const upstream = await fetch(`${MEDIA_BASE}/v2/app-pack/bundles/${encodeURIComponent(bundleId)}/${rel}`).catch(() => null);
  if (!upstream || !upstream.ok) return jsonError('bundle_file_not_found', upstream?.status || 404);
  const headers = new Headers(upstream.headers);
  packFileHeaders(headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v);
  return new Response(upstream.body, { status: 200, headers });
}

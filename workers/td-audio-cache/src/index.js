// 听到（Tingdao）R2 音频边缘分片缓存加速层
// 解决 Cloudflare 默认不缓存 .m4a 导致每次起播/拖动均 DYNAMIC 回源 R2（单次 TTFB 0.3~8s）的问题；
// 开启 cacheEverything 后由全球边缘节点原生支持 HTTP 206 Byte-Range 分片缓存，/healthz.txt 探针不在路由内保持实时回源。

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, If-None-Match, If-Modified-Since',
  'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Length, Content-Range, ETag',
};

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return fetch(request);
    }

    const res = await fetch(request, {
      cf: {
        cacheEverything: true,
        cacheTtlByStatus: {
          '200-299': 2592000,
          '404': 60,
          '500-599': 0,
        },
      },
    });

    const headers = new Headers(res.headers);
    if (res.status === 200 || res.status === 206) {
      headers.set('Cache-Control', 'public, max-age=2592000, immutable');
    }
    for (const [k, v] of Object.entries(CORS_HEADERS)) {
      headers.set(k, v);
    }

    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  },
};

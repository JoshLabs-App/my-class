/**
 * 数字短网址（D-123）：`/12` 专辑 / 书卷、`/12/3` 第 12 号专辑第 3 课、`/s5` 讲员。
 * 号码表 /data/short-ids.json（scripts/assign-short-ids.mjs）；这里只负责把预览填对，
 * 页面本身照常返回 index.html，由 app.js 按路径打开对应页面。
 * 只有 _routes.json 里的 `/1*`…`/9*`、`/s1*`…`/s9*` 会进来（scripts/build.mjs 写），静态文件不走这里。
 */
import { preview, onRequestGet as home, onRequestHead as homeHead, onRequestOptions as homeOptions } from './index.js';

export { homeOptions as onRequestOptions };

export async function onRequestHead(ctx) {
  const res = await onRequestGet(ctx);
  return new Response(null, { status: res.status, statusText: res.statusText, headers: res.headers });
}

export async function onRequestGet(ctx) {
  const { request, env, next } = ctx;
  const url = new URL(request.url);
  const m = /^\/(s?)(\d+)(?:\/(\d+))?(\.md)?\/?$/.exec(url.pathname);
  // 本地 wrangler dev 下 `/` 也会落到这个兜底路由，交回首页那套（?l= / ?b=）
  if (!m) return url.pathname === '/' ? home(ctx) : next();
  const page = await env.ASSETS.fetch(new URL('/', url));
  let metaKey = null;
  try {
    const r = await env.ASSETS.fetch(new URL('/data/short-ids.json', url));
    if (r.ok) {
      const t = await r.json();
      const find = (o, v) => Object.keys(o || {}).find((k) => String(o[k]) === v);
      if (m[1]) {
        const sk = find(t.s, String(Number(m[2])));
        metaKey = sk ? `s:${sk}` : null;
      } else if (m[3]) metaKey = find(t.l, `${Number(m[2])}/${Number(m[3])}`) || null;
      else metaKey = (k => k && `b:${k}`)(find(t.b, String(Number(m[2]))));
    }
  } catch {}
  const short = `${url.origin}/${m[1]}${Number(m[2])}${m[3] ? `/${Number(m[3])}` : ''}`;
  return preview(new Response(page.body, page), env, url, metaKey, short, request, { forceMd: Boolean(m[4]) });
}

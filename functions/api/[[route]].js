// Cloudflare Pages 同源 API 路由（/api/*）
// 当 Pages 项目绑定了 D1 (DB) 时直接本地同源执行；若未配置绑定（或发信路由缺少 RESEND_API_KEY）则无缝代理至同账号 Worker (tingdao-sync.joshlabs.app)，保证主域 100% 同源抗封且零配置单点故障。

import { handleApiRequest } from '../../workers/tingdao-sync/src/core.js';

const WORKER_UPSTREAM = 'https://tingdao-sync.joshlabs.app';
const LIBRARY_UPSTREAM = 'https://tingdao-library.joshlabs.app'; // 神学资源库（D1 单独一库），同源 /api/library/* 转过去

export async function onRequest(ctx) {
  const incoming = new URL(ctx.request.url);
  if (incoming.pathname === '/api/library' || incoming.pathname.startsWith('/api/library/')) {
    const target = new URL(incoming.pathname + incoming.search, LIBRARY_UPSTREAM);
    const headers = new Headers(ctx.request.headers);
    headers.set('X-Real-Client-IP', ctx.request.headers.get('CF-Connecting-IP') || '');
    return fetch(new Request(target.toString(), { method: ctx.request.method, headers, body: ctx.request.method === 'GET' || ctx.request.method === 'HEAD' ? undefined : ctx.request.body }));
  }
  const needsMailKey = incoming.pathname.endsWith('/auth/send-code') && !ctx.env?.RESEND_API_KEY;
  if (ctx.env?.DB && !needsMailKey) {
    return handleApiRequest(ctx.request, ctx.env, ctx);
  }
  const target = new URL(incoming.pathname + incoming.search, WORKER_UPSTREAM);
  const headers = new Headers(ctx.request.headers);
  return fetch(
    new Request(target.toString(), {
      method: ctx.request.method,
      headers,
      body: ctx.request.method === 'GET' || ctx.request.method === 'HEAD' ? undefined : ctx.request.body,
    }),
  );
}

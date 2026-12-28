// Cloudflare Pages 同源 MCP 开放协议入口（/mcp）
// 复用 workers/tingdao-sync/src/core.js，无 D1 绑定时无缝代理至同账号 Worker (tingdao-sync.joshlabs.app)。

import { handleApiRequest } from '../workers/tingdao-sync/src/core.js';

const WORKER_UPSTREAM = 'https://tingdao-sync.joshlabs.app';

export async function onRequest(ctx) {
  if (ctx.env?.DB) {
    return handleApiRequest(ctx.request, ctx.env, ctx);
  }
  const incoming = new URL(ctx.request.url);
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

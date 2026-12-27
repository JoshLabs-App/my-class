// 听到（Tingdao）统一边缘同步与社区后端路由入口（Cloudflare Workers + Pages Functions 共用）
// 单向依赖：shared.js -> auth-oidc.js / push-vapid.js -> sync-lww.js / community-admin.js -> core.js

import {
  handleAuthLinkConfirm,
  handleAuthLinkInfo,
  handleAuthLogout,
  handleAuthSendCode,
  handleAuthVerifyCode,
  handleDeleteAccount,
  handleNickCheck,
  handleNickUpdate,
} from './auth-oidc.js';
import {
  handleAdminFeedbackStatus,
  handleAdminFeedbackSummary,
  handleAdminStats,
  handleAdminTranscriptEdits,
  handleAdminTranscriptRevert,
  handleGetFeedback,
  handleGetTranscriptEdits,
  handlePostFeedback,
  handlePostTranscriptEdits,
} from './community-admin.js';
import {
  handleMcpProposalDecide,
  handleMcpProposalsList,
  handleMcpRequest,
  handleMcpTokenCreate,
  handleMcpTokenRevoke,
  handleMcpTokensList,
} from './mcp-core.js';
import {
  dispatchHourlyPush as dispatchHourlyPushImpl,
  handlePushSubscribe,
  handlePushUnsubscribe,
} from './push-vapid.js';
import { renderEmailLinkConfirmPage } from './email-link-confirm-page.js';
import { CORS_HEADERS, canonLessonId as canonLessonIdImpl, json } from './shared.js';
import {
  handleGetActivity,
  handleGetTopics,
  handleHomeFeed,
  handleLike,
  handlePlay,
  handleStatsHot,
  handleStatsLessons,
  handleStatsTopLikes,
  handleSync,
  handleTopicClick,
  handleVisit,
} from './sync-lww.js';

export function canonLessonId(id) {
  return canonLessonIdImpl(id);
}

export async function dispatchHourlyPush(env, targetLocalHour) {
  return dispatchHourlyPushImpl(env, targetLocalHour);
}

async function cachedPublicGet(request, ctx, handler) {
  const edgeCache = typeof caches !== 'undefined' ? caches.default : null;
  if (!edgeCache) return await handler();
  const key = new Request(request.url, { method: 'GET' });
  const hit = await edgeCache.match(key);
  if (hit) {
    const h = new Headers(hit.headers);
    h.set('X-TD-Cache', 'HIT');
    return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers: h });
  }
  const res = await handler();
  if (res.status === 200) {
    ctx?.waitUntil?.(edgeCache.put(key, res.clone()));
  }
  return res;
}

export async function handleApiRequest(request, env, ctx) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api(?=\/|$)/, '') || '/';

  try {
    if (request.method === 'GET' && route === '/health') {
      return json({ ok: true, service: 'tingdao-sync', ts: Date.now() });
    }

    // ── 1. 认证与账号管理 ────────────────────────────────────────────────────────
    if (request.method === 'POST' && route === '/auth/send-code') {
      return await handleAuthSendCode(request, env);
    }
    if (request.method === 'POST' && route === '/auth/verify-code') {
      return await handleAuthVerifyCode(request, env, ctx);
    }
    if (request.method === 'GET' && route === '/auth/confirm') {
      return renderEmailLinkConfirmPage();
    }
    if (request.method === 'POST' && route === '/auth/link-info') {
      return await handleAuthLinkInfo(request, env);
    }
    if (request.method === 'POST' && route === '/auth/link-confirm') {
      return await handleAuthLinkConfirm(request, env);
    }
    if (request.method === 'POST' && route === '/auth/logout') {
      return await handleAuthLogout(request, env);
    }
    if (request.method === 'DELETE' && route === '/account') {
      return await handleDeleteAccount(request, env);
    }

    // ── 2. 听友公开昵称 ──────────────────────────────────────────────────────────
    if (request.method === 'POST' && route === '/nick/check') {
      return await handleNickCheck(request, env);
    }
    if (request.method === 'POST' && route === '/nick') {
      return await handleNickUpdate(request, env);
    }

    // ── 3. 行级 LWW 增量同步（多设备绝不互相冲掉进度）────────────────────────────
    if (request.method === 'POST' && route === '/sync') {
      return await handleSync(request, env, ctx);
    }

    // ── 4. 听友动态流、点赞、播放热度与统计 ────────────────────────────────────────
    if (request.method === 'GET' && route === '/home-feed') {
      return await cachedPublicGet(request, ctx, () => handleHomeFeed(url, env));
    }
    if (request.method === 'GET' && route === '/activity') {
      return await cachedPublicGet(request, ctx, () => handleGetActivity(url, env));
    }
    if (request.method === 'POST' && route === '/play') {
      return await handlePlay(request, env, ctx);
    }
    if (request.method === 'POST' && route === '/visit') {
      return await handleVisit(request, env);
    }
    if (request.method === 'POST' && route === '/like') {
      return await handleLike(request, env, ctx);
    }
    if (request.method === 'GET' && route === '/stats/hot') {
      return await cachedPublicGet(request, ctx, () => handleStatsHot(url, env));
    }
    if (request.method === 'GET' && route === '/stats/top-likes') {
      return await cachedPublicGet(request, ctx, () => handleStatsTopLikes(url, env));
    }
    if (request.method === 'POST' && route === '/stats/lessons') {
      return await handleStatsLessons(request, env);
    }
    if (request.method === 'GET' && route === '/topics') {
      return await cachedPublicGet(request, ctx, () => handleGetTopics(env));
    }
    if (request.method === 'POST' && route === '/topics/click') {
      return await handleTopicClick(request, env);
    }

    // ── 5. 文字版众包修订与定位报错 ────────────────────────────────────────────────
    if (request.method === 'GET' && route === '/transcript-edits') {
      return await handleGetTranscriptEdits(url, env);
    }
    if (request.method === 'POST' && route === '/transcript-edits') {
      return await handlePostTranscriptEdits(request, env, ctx);
    }
    if (request.method === 'POST' && route === '/feedback') {
      return await handlePostFeedback(request, env);
    }

    // ── 6. Web Push 每日提醒订阅 ──────────────────────────────────────────────────
    if (request.method === 'POST' && route === '/push/subscribe') {
      return await handlePushSubscribe(request, env);
    }
    if (request.method === 'POST' && route === '/push/unsubscribe') {
      return await handlePushUnsubscribe(request, env);
    }
    if (request.method === 'GET' && route === '/feedback') {
      return await handleGetFeedback(request, url, env);
    }

    // ── 7. 管理员专属后台数据条与反馈箱 / 修订回撤 ──────────────────────────────
    if (request.method === 'GET' && route === '/admin/feedback-summary') {
      return await handleAdminFeedbackSummary(request, url, env);
    }
    if (request.method === 'POST' && route === '/admin/feedback-status') {
      return await handleAdminFeedbackStatus(request, env);
    }
    if (request.method === 'GET' && route === '/admin/transcript-edits') {
      return await handleAdminTranscriptEdits(request, env);
    }
    if (request.method === 'POST' && route === '/admin/transcript-edits/revert') {
      return await handleAdminTranscriptRevert(request, env);
    }
    if (request.method === 'GET' && route === '/admin/stats') {
      return await handleAdminStats(request, env);
    }

    // ── 8. 开放式 MCP 协议底座（/mcp、个人 PAT 密钥管理与端内两阶段确认收件箱）──
    if (request.method === 'GET' && route === '/.well-known/openai-apps-challenge') {
      return new Response('1Dc9L5SEzjYdqcBfRaYLHRnUZ6Vf7aBc-koQ2nlKhqo\n', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
    if (route === '/mcp') {
      return await handleMcpRequest(request, env, ctx);
    }
    if (request.method === 'GET' && route === '/mcp/proposals') {
      return await handleMcpProposalsList(request, env);
    }
    if (request.method === 'POST' && route === '/mcp/proposals/decide') {
      return await handleMcpProposalDecide(request, env);
    }
    if (request.method === 'GET' && route === '/mcp/tokens') {
      return await handleMcpTokensList(request, env);
    }
    if (request.method === 'POST' && route === '/mcp/tokens') {
      return await handleMcpTokenCreate(request, env);
    }
    if (request.method === 'DELETE' && route === '/mcp/tokens') {
      return await handleMcpTokenRevoke(request, env);
    }

    return json({ error: 'Not found' }, 404);
  } catch (err) {
    console.error('[tingdao-sync]', route, err?.message || err);
    return json({ error: err?.message || '服务器处理异常' }, 500);
  }
}

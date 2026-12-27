import { dispatchHourlyPush, handleApiRequest } from './core.js';

export default {
  async fetch(request, env, ctx) {
    return handleApiRequest(request, env, ctx);
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      dispatchHourlyPush(env)
        .then((r) => console.log('[tingdao-sync:push]', JSON.stringify(r)))
        .catch((err) => console.error('[tingdao-sync:push] failed', err?.message || err)),
    );
  },
};

// 听到（Tingdao）按需懒加载模块：连接我的 AI（MCP 个人密钥 PAT + 一键复制配置 + AI 提案收件箱）
// 独立打包至 dist/app/ai-connect.js，不占首屏 48KB gzip 预算；100% 复用主站标准样式类，零野生色值。

interface AiConnectCtx {
  apiBase: string;
  token: string | null;
  openSheet: (html: string) => void;
  closeSheet: () => void;
  openLogin: () => void;
  toast: (msg: string) => void;
  copy: (text: string) => Promise<boolean>;
  syncNow: () => Promise<void>;
  catalog: {
    parseShortPathname: (p: string) => { lesson?: string } | null;
    lessonByAnyKey: (k: string | null | undefined) => { id: string; key: string; title: string; audioUrl?: string } | null;
  };
  player: {
    setQueue: (ls: unknown[]) => void;
    play: (l: unknown, s?: number | null) => void;
  };
}

interface ProposalItem {
  id: string;
  toolName: string;
  lessonId: string;
  summary: string;
  createdAt: number;
  payload: {
    title?: string;
    reason?: string;
    queueUrl?: string;
    lessons?: Array<{ key?: string; short?: string; title?: string }>;
  };
}

interface TokenItem {
  id: string;
  prefix: string;
  label: string;
  scope: 'read' | 'propose';
  createdAt: number;
  lastUsedAt: number | null;
}

const MCP_URL = 'https://td.askbible.me/mcp';
const FLOAT_APP_DISMISS_KEY = 'tingdao-float-app-dismiss-v1';
const IOS_APP_STORE_URL = 'https://apps.apple.com/app/id6812104595';

function mountFloatingAppDownloadPrompt(url: URL): boolean {
  const nativeHost = (window as Window & { __TINGDAO_NATIVE__?: { platform?: string; packStore?: unknown } }).__TINGDAO_NATIVE__;
  const isNative = Boolean(nativeHost?.packStore);
  const standalone =
    isNative ||
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;

  const ua = navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!standalone && url.searchParams.get('install_if_missing') === '1') {
    location.replace(isIos ? IOS_APP_STORE_URL : '/about.html');
    return true;
  }

  const fromAskBible = url.searchParams.get('from') === 'askbible';
  if (standalone && !(isNative && fromAskBible)) return false;
  try {
    if (window.sessionStorage.getItem(FLOAT_APP_DISMISS_KEY) === '1') return false;
  } catch {}
  if (!fromAskBible && !url.searchParams.has('l') && !url.searchParams.has('b')) return false;

  const $guide = document.querySelector<HTMLElement>('#install-guide');
  if (!$guide) return false;
  const $title = document.querySelector<HTMLElement>('#install-guide-title');
  const $lead = document.querySelector<HTMLElement>('#install-guide-lead');
  const $steps = document.querySelector<HTMLElement>('#install-guide-steps');
  const $primary = document.querySelector<HTMLElement>('#install-guide-primary');
  const $download = document.querySelector<HTMLAnchorElement>('#install-guide-download');
  const $returnLink = document.querySelector<HTMLAnchorElement>('#install-guide-return');
  const $dismiss = document.querySelector<HTMLButtonElement>('#install-guide-dismiss');

  if (isNative) {
    if ($title) $title.textContent = '来自 AskBible 伴读';
    if ($lead) $lead.textContent = '读完文稿或记完笔记可一键回到原章';
    if ($download) $download.hidden = true;
  } else {
    if ($title) $title.textContent = '下载「听到」App';
    if ($lead) $lead.textContent = '离线收听 · 锁屏连播 · 逐句文稿记笔记';
    if ($download) {
      $download.hidden = false;
      $download.href = isIos ? IOS_APP_STORE_URL : '/about.html';
      if (isIos) {
        $download.target = '_blank';
        $download.rel = 'noopener';
      }
    }
  }
  if ($steps) {
    $steps.hidden = true;
    $steps.innerHTML = '';
  }
  if ($primary) $primary.hidden = true;
  if ($returnLink) {
    const ref = (url.searchParams.get('ref') || '').trim();
    const m = /^([1-3]?[A-Za-z]{2,4})\.(\d+)$/.exec(ref);
    if (fromAskBible) {
      $returnLink.hidden = false;
      if (nativeHost?.platform === 'android' && m) {
        $returnLink.href = `askbible://verse?key=${m[1].toUpperCase()}.${Number(m[2])}.1`;
      } else {
        $returnLink.href = m ? `https://askbible.me/read/${m[1].toUpperCase()}/${Number(m[2])}` : 'https://askbible.me/';
      }
    } else {
      $returnLink.hidden = true;
    }
  }
  $dismiss?.addEventListener(
    'click',
    () => {
      try {
        window.sessionStorage.setItem(FLOAT_APP_DISMISS_KEY, '1');
      } catch {}
      document.body.classList.remove('install-float-open');
    },
    { once: true },
  );
  $guide.classList.add('install-banner--float');
  $guide.hidden = false;
  $guide.setAttribute('aria-hidden', 'false');
  document.body.classList.add('install-banner-open', 'install-float-open');
  return false;
}

function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function mcpConfigJson(bearer?: string): string {
  const server: Record<string, unknown> = {
    type: 'http',
    url: MCP_URL,
  };
  if (bearer) {
    server.headers = { Authorization: `Bearer ${bearer}` };
  }
  return JSON.stringify({ mcpServers: { tingdao: server } }, null, 2);
}

function fmtDate(ts: number | null): string {
  if (!ts) return '尚未使用';
  try {
    return new Date(ts).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

// 听友随机起名器（按需懒加载，不占首屏 48KB 预算）
let cachedWordLists: { mods: Array<{ zh: string; joke: boolean }>; places: string[]; nouns: string[]; people: string[] } | null = null;
export async function generateNicknames(
  wordsUrl: string,
  count: number,
  checkTaken: (xs: string[]) => Promise<string[]>,
  avoid: string[] = [],
): Promise<string[]> {
  if (!cachedWordLists) {
    const res = await fetch(wordsUrl);
    const words = await res.json();
    cachedWordLists = {
      mods: (words.mods as string[]).map((x) => {
        const [zh, en] = x.split('|');
        return { zh, joke: Boolean(en?.endsWith('*')) };
      }),
      places: (words.places as string[]).map((x) => x.split('|')[0]),
      nouns: (words.nouns as string[]).map((x) => x.split('|')[0]),
      people: (words.people as string[]).map((x) => x.split('|')[0]),
    };
  }
  const pick = <T>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];
  const { mods, places, nouns, people } = cachedWordLists;
  const once = (): string => {
    const r = Math.random();
    if (r < 0.6) {
      const isPerson = Math.random() >= 0.9;
      const n = isPerson ? pick(people) : pick(nouns);
      let m = pick(mods);
      while ((isPerson && m.joke) || m.zh.includes(n)) m = pick(mods);
      return m.zh + n;
    }
    if (r < 0.9) return pick(places) + (Math.random() < 0.9 ? pick(nouns) : pick(people));
    return `${pick(people)}的${pick(nouns)}`;
  };
  const cands = new Set<string>();
  for (let i = 0; cands.size < count * 2 && i < count * 40; i++) {
    const name = once();
    if (!avoid.includes(name)) cands.add(name);
  }
  const all = [...cands];
  const taken = new Set(await checkTaken(all).catch(() => []));
  return [...all.filter((x) => !taken.has(x)), ...all.filter((x) => taken.has(x))].slice(0, count);
}

export function handleAiDeepLinkAndWebMcp(ctx: {
  url: URL;
  catalog: {
    parseShortPathname: (p: string) => { lesson?: string } | null;
    lessonByAnyKey: (k: string | null | undefined) => { id: string; key: string; title: string; audioUrl?: string } | null;
    fullReady?: boolean;
    ensureFull?: () => Promise<void>;
    ensureEnglish?: () => Promise<void>;
  };
  player: {
    state: string;
    time: number;
    rate: number;
    current: { title?: string } | null;
    nextLesson: unknown;
    resume: () => void;
    pause: () => void;
    toggle: () => void;
    seek: (s: number) => void;
    setRate: (r: number) => void;
    setQueue: (ls: unknown[]) => void;
    play: (l: unknown, s?: number | null) => void;
  };
  toast: (msg: string) => void;
  targetLesson: { id: string; key: string; title: string; audioUrl?: string } | null;
  openTranscript?: (lesson?: unknown) => void;
}): void {
  const { url, catalog, player, toast } = ctx;
  if (mountFloatingAppDownloadPrompt(url)) return;
  let target = ctx.targetLesson;
  const wantOpenTranscript = url.searchParams.get('open') === 'transcript';
  if (!target && url.searchParams.get('en') === '1' && catalog.ensureEnglish) {
    void catalog.ensureEnglish().then(() => {
      const hit = catalog.lessonByAnyKey(url.searchParams.get('l'));
      if (hit) {
        location.hash = `#/lesson/${hit.key}`;
        if (wantOpenTranscript) ctx.openTranscript?.(hit);
      }
    });
  } else if (target && wantOpenTranscript) {
    ctx.openTranscript?.(target);
  }
  const qRaw = url.searchParams.get('queue');
  const r = url.searchParams.has('rate') ? Number(url.searchParams.get('rate')) : NaN;
  const t = url.searchParams.has('t') ? Number(url.searchParams.get('t')) : NaN;
  const auto = url.searchParams.get('autoplay') === '1';
  const applyQueueAndPlay = () => {
    let playTarget = target;
    if (qRaw) {
      const ls = qRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((c) => catalog.lessonByAnyKey(catalog.parseShortPathname(`/${c}`)?.lesson || c))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      if (ls.length) {
        player.setQueue(ls);
        if (!playTarget) {
          playTarget = ls[0];
          if (typeof location !== 'undefined') location.hash = `#/lesson/${playTarget.key}`;
        }
        toast(`已载入 AI 专题听单（共 ${ls.length} 课）`);
      }
    }
    if (Number.isFinite(r)) player.setRate(r);
    if (playTarget && (auto || Number.isFinite(t) || qRaw)) {
      player.play(playTarget, Number.isFinite(t) && t >= 0 ? t : null);
    }
  };
  if (qRaw && !catalog.fullReady && catalog.ensureFull) {
    void catalog.ensureFull().then(applyQueueAndPlay);
  } else {
    applyQueueAndPlay();
  }
  registerWebMcp({
    player,
    openByCode: (code, startSec = null) => {
      const hit = catalog.lessonByAnyKey(catalog.parseShortPathname(`/${code}`)?.lesson || code);
      if (!hit) return { ok: false, error: 'LESSON_NOT_FOUND' };
      location.hash = `#/lesson/${hit.key}`;
      player.play(hit, startSec);
      return { ok: true, title: hit.title };
    },
  });
}

export function registerWebMcp(ctx: {
  player: {
    state: string;
    time: number;
    rate: number;
    current: { title?: string } | null;
    nextLesson: unknown;
    resume: () => void;
    pause: () => void;
    toggle: () => void;
    seek: (s: number) => void;
    setRate: (r: number) => void;
    play: (l: unknown, s?: number | null) => void;
  };
  openByCode: (code: string, startSec?: number | null) => { ok: boolean; title?: string; error?: string };
}): void {
  const mc = (navigator as Navigator & { modelContext?: { registerTool?: (t: unknown) => void } }).modelContext;
  if (typeof mc?.registerTool !== 'function') return;
  try {
    mc.registerTool({
      name: 'tingdao_playback_control',
      description: '控制听到当前音频播放：play/pause/toggle/seek/rate/next',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['play', 'pause', 'toggle', 'seek', 'rate', 'next'] },
          seconds: { type: 'number' },
          rate: { type: 'number' },
        },
        required: ['action'],
      },
      execute: (a: { action?: string; seconds?: number; rate?: number }) => {
        const p = ctx.player;
        if (a.action === 'play') p.resume();
        else if (a.action === 'pause') p.pause();
        else if (a.action === 'toggle') p.toggle();
        else if (a.action === 'seek' && Number.isFinite(a.seconds)) p.seek(a.seconds!);
        else if (a.action === 'rate' && Number.isFinite(a.rate)) p.setRate(a.rate!);
        else if (a.action === 'next' && p.nextLesson) p.play(p.nextLesson, 0);
        return { ok: true, state: p.state, time: Math.floor(p.time), rate: p.rate, lesson: p.current?.title || null };
      },
    });
    mc.registerTool({
      name: 'tingdao_open_lesson',
      description: '打开并播放指定短码或 key 的听到课程（可选起始秒数）',
      inputSchema: {
        type: 'object',
        properties: { lessonId: { type: 'string' }, startSec: { type: 'number' } },
        required: ['lessonId'],
      },
      execute: (a: { lessonId?: string; startSec?: number }) =>
        ctx.openByCode(String(a.lessonId || '').trim(), Number.isFinite(a.startSec) ? a.startSec! : null),
    });
  } catch {}
}

export async function openAiConnectSheet(ctx: AiConnectCtx): Promise<void> {
  const api = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (ctx.token) headers.Authorization = `Bearer ${ctx.token}`;
    const res = await fetch(`${ctx.apiBase.replace(/\/+$/, '')}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `请求失败 (${res.status})`);
    return data as T;
  };

  let proposals: ProposalItem[] = [];
  let tokens: TokenItem[] = [];
  let freshToken: { token: string; label: string; scope: string } | null = null;
  let loading = Boolean(ctx.token);
  let errMsg = '';

  const renderPanel = () => {
    const loggedIn = Boolean(ctx.token);
    const freshHtml = freshToken
      ? `<div class="card" style="padding:12px;margin-bottom:14px">` +
        `<div class="meta">新密钥仅显示这一次，请立即复制保存：</div>` +
        `<input class="field" readonly value="${esc(freshToken.token)}" style="margin:8px 0;font-family:monospace;font-size:12px" />` +
        `<div style="display:flex;gap:8px">` +
        `<button class="btn" type="button" data-ai-act="copy-fresh-token">复制密钥</button>` +
        `<button class="btn ghost" type="button" data-ai-act="copy-fresh-cfg">复制完整 MCP 配置</button>` +
        `</div></div>`
      : '';

    let inboxHtml = '';
    if (!loggedIn) {
      inboxHtml =
        `<div class="card" style="padding:12px;margin-bottom:14px">` +
        `<p class="hint" style="margin:0 0 10px">未登录时，AI 已可直接通过下方端点免登录检索全站讲道与文字稿；登录后可解锁个人收听进度、笔记与 AI 提案收件箱。</p>` +
        `<button class="btn" type="button" data-ai-act="login">登录账号以启用个人 AI 同步</button>` +
        `</div>`;
    } else if (loading) {
      inboxHtml = `<p class="hint">正在读取 AI 提案与密钥…</p>`;
    } else {
      const pRows = proposals.length
        ? proposals
            .map(
              (p) =>
                `<div class="row" style="display:block;padding:12px">` +
                `<div style="font-weight:600;margin-bottom:4px">${esc(p.summary)}</div>` +
                `<div class="meta" style="margin-bottom:8px">${esc(p.toolName)} · ${fmtDate(p.createdAt)}</div>` +
                `<div style="display:flex;gap:8px">` +
                `<button class="btn" type="button" data-ai-act="approve" data-ai-id="${esc(p.id)}">${p.toolName === 'propose_playlist' ? '采纳并播放' : '采纳入库'}</button>` +
                `<button class="btn ghost" type="button" data-ai-act="reject" data-ai-id="${esc(p.id)}">忽略</button>` +
                `</div></div>`,
            )
            .join('')
        : `<div class="row"><div class="meta">暂无待确认的 AI 提案（AI 起草的笔记、听单或勘误会先停在这里等你拍板）</div></div>`;

      const tRows = tokens.length
        ? tokens
            .map(
              (t) =>
                `<div class="row" style="justify-content:space-between;gap:8px">` +
                `<div><div style="font-weight:500">${esc(t.label)} <span class="meta">(${t.scope === 'read' ? '只读' : '可读+提案'})</span></div>` +
                `<div class="meta">${esc(t.prefix)} · ${fmtDate(t.lastUsedAt)}</div></div>` +
                `<button class="sheet-link danger" type="button" data-ai-act="revoke" data-ai-id="${esc(t.id)}">吊销</button>` +
                `</div>`,
            )
            .join('')
        : `<div class="row"><div class="meta">尚未生成个人 MCP 密钥</div></div>`;

      inboxHtml =
        `<div class="section-head" style="margin:6px 0"><h3>AI 提案收件箱 (${proposals.length})</h3></div>` +
        `<div class="card" style="margin-bottom:14px">${pRows}</div>` +
        `<div class="section-head" style="margin:6px 0"><h3>个人 MCP 密钥</h3></div>` +
        freshHtml +
        `<div class="card" style="margin-bottom:10px">${tRows}</div>` +
        `<div style="display:flex;gap:8px;margin-bottom:14px">` +
        `<input id="ai-token-label" class="field" type="text" maxlength="32" placeholder="备注（如 Claude / Cursor）" style="flex:1" />` +
        `<button class="btn" type="button" data-ai-act="create-propose">生成密钥</button>` +
        `<button class="btn ghost" type="button" data-ai-act="create-read">只读</button>` +
        `</div>`;
    }

    const html =
      `<div class="sheet-head"><button class="sheet-link" type="button" data-action="close-sheet">完成</button><div class="nav-title">连接我的 AI（MCP）</div><span class="sheet-link"></span></div>` +
      `<p class="hint" style="margin-top:0">把「听到」接入 Claude Desktop、Cursor、ChatGPT 或任意 MCP 客户端，直接查经、读讲道文字稿、排听单与沉淀笔记。</p>` +
      (errMsg ? `<p class="status-line err">${esc(errMsg)}</p>` : '') +
      inboxHtml +
      `<div class="section-head" style="margin:6px 0"><h3>Remote MCP 接入地址</h3></div>` +
      `<div class="card" style="padding:12px">` +
      `<div class="meta" style="margin-bottom:8px;word-break:break-all">${MCP_URL}</div>` +
      `<div style="display:flex;gap:8px;flex-wrap:wrap">` +
      `<button class="btn ghost" type="button" data-ai-act="copy-url">复制端点地址</button>` +
      `<button class="btn ghost" type="button" data-ai-act="copy-public-cfg">复制公开只读配置 JSON</button>` +
      `</div></div>`;

    ctx.openSheet(html);
    const panel = document.querySelector('#sheet .sheet-panel') as HTMLElement | null;
    if (!panel) return;
    panel.onclick = async (ev) => {
      const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-ai-act]');
      if (!btn) return;
      const act = btn.dataset.aiAct || '';
      const id = btn.dataset.aiId || '';
      errMsg = '';
      try {
        if (act === 'login') {
          ctx.closeSheet();
          ctx.openLogin();
          return;
        }
        if (act === 'copy-url') {
          await ctx.copy(MCP_URL);
          ctx.toast('MCP 端点已复制');
          return;
        }
        if (act === 'copy-public-cfg') {
          await ctx.copy(mcpConfigJson());
          ctx.toast('公开只读 MCP 配置已复制');
          return;
        }
        if (act === 'copy-fresh-token' && freshToken) {
          await ctx.copy(freshToken.token);
          ctx.toast('个人密钥已复制');
          return;
        }
        if (act === 'copy-fresh-cfg' && freshToken) {
          await ctx.copy(mcpConfigJson(freshToken.token));
          ctx.toast('含个人密钥的 MCP 配置已复制');
          return;
        }
        if (act === 'create-propose' || act === 'create-read') {
          const input = panel.querySelector<HTMLInputElement>('#ai-token-label');
          const label = input?.value.trim() || '我的 AI 助手';
          const scope = act === 'create-read' ? 'read' : 'propose';
          const created = await api<{ token: string; id: string; prefix: string; label: string; scope: 'read' | 'propose'; createdAt: number }>(
            'POST',
            '/mcp/tokens',
            { label, scope },
          );
          freshToken = { token: created.token, label: created.label, scope: created.scope };
          tokens = [{ id: created.id, prefix: created.prefix, label: created.label, scope: created.scope, createdAt: created.createdAt, lastUsedAt: null }, ...tokens];
          ctx.toast('个人 MCP 密钥已生成');
          renderPanel();
          return;
        }
        if (act === 'revoke' && id) {
          await api('DELETE', '/mcp/tokens', { id });
          tokens = tokens.filter((t) => t.id !== id);
          ctx.toast('密钥已吊销');
          renderPanel();
          return;
        }
        if ((act === 'approve' || act === 'reject') && id) {
          const item = proposals.find((p) => p.id === id);
          await api('POST', '/mcp/proposals/decide', { id, action: act });
          proposals = proposals.filter((p) => p.id !== id);
          if (act === 'approve') {
            void ctx.syncNow();
            if (item?.toolName === 'propose_playlist' && item.payload?.lessons?.length) {
              const list = item.payload.lessons
                .map((l) => l.short || l.key || '')
                .filter(Boolean)
                .map((c) => ctx.catalog.lessonByAnyKey(ctx.catalog.parseShortPathname(`/${c}`)?.lesson || c))
                .filter((x): x is NonNullable<typeof x> => Boolean(x));
              if (list.length) {
                ctx.player.setQueue(list);
                ctx.player.play(list[0], 0);
                ctx.toast(`已采纳听单并开始播放（共 ${list.length} 课）`);
                ctx.closeSheet();
                return;
              }
            }
            ctx.toast('已采纳并写入你的数据');
          } else {
            ctx.toast('已忽略该提案');
          }
          renderPanel();
        }
      } catch (err) {
        errMsg = err instanceof Error ? err.message : '操作失败';
        renderPanel();
      }
    };
  };

  renderPanel();
  if (ctx.token) {
    try {
      const [pRes, tRes] = await Promise.all([
        api<{ proposals: ProposalItem[] }>('GET', '/mcp/proposals'),
        api<{ tokens: TokenItem[] }>('GET', '/mcp/tokens'),
      ]);
      proposals = pRes.proposals || [];
      tokens = tRes.tokens || [];
    } catch (err) {
      errMsg = err instanceof Error ? err.message : '读取失败';
    } finally {
      loading = false;
      renderPanel();
    }
  }
}

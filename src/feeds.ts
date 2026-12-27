// 听到（Tingdao）v2 社区互动与远程缓存层：热度、点赞、听友动态流（≤5条）、后台概览、热门主题与同系列推荐

import { appAssetPath } from './endpoints.ts';
import { catalog, nav, notifyTopicRanksLoaded, scheduleRender, sync, toast } from './runtime.ts';
import { readLocal, writeLocal } from './store.ts';
import { esc } from './transcript.ts';
import type { BookItem, LessonItem } from './types.ts';
import { ICON, bookHref, card, dayAgo, dayMs, lessonHref, row, sectionTitle, timeAgo } from './ui-kit.ts';

function readSwr<T>(key: string): { at: number; sig: string; data: T } | null {
  const c = readLocal<{ at?: number; sig?: string; data?: T } | null>(key, null);
  return c && c.data !== undefined ? { at: Number(c.at) || 0, sig: String(c.sig || ''), data: c.data } : null;
}
function writeSwr<T>(key: string, data: T): string {
  const sig = JSON.stringify(data);
  writeLocal(key, { at: Date.now(), sig, data });
  return sig;
}

let requireLoginFn: () => void = () => {};
export function onFeedRequireLogin(fn: () => void): void {
  requireLoginFn = fn;
}

export const hotCache = (() => {
  const swr = readSwr<Array<{ lesson_id: string; plays: number; liked: number }>>('td-feed-hot-v1');
  const map = new Map<string, { plays: number; liked: number }>();
  if (swr?.data) for (const r of swr.data) map.set(r.lesson_id, { plays: r.plays, liked: r.liked });
  let sig = swr?.sig || '';
  return {
    map,
    at: swr?.at || 0,
    applyRows(rows: Array<{ lesson_id: string; plays: number; liked: number }>): boolean {
      const compact = rows.map((r) => ({ lesson_id: r.lesson_id, plays: Number(r.plays) || 0, liked: Number(r.liked) || 0 }));
      this.map = new Map(compact.map((r) => [r.lesson_id, { plays: r.plays, liked: r.liked }]));
      this.at = Date.now();
      const nextSig = writeSwr('td-feed-hot-v1', compact);
      if (nextSig !== sig) {
        sig = nextSig;
        return true;
      }
      return false;
    },
    load(): void {
      if (Date.now() - this.at < 600_000) return;
      loadHomeFeed();
    },
  ofBook(b: BookItem): { plays: number; liked: number; score: number } {
    let plays = 0;
    let liked = 0;
    for (const s of b.series) {
      for (const l of s.lessons) {
        const h = this.map.get(l.id);
        if (h) {
          plays += h.plays;
          liked += h.liked;
        }
      }
    }
    return { plays, liked, score: plays + 3 * liked };
  },
  hit(lessonId: string): void {
    const day = new Date().toISOString().slice(0, 10);
    const seen = readLocal<Record<string, string>>('playCounted', {});
    if (seen[lessonId] === day) return;
    const keep: Record<string, string> = { [lessonId]: day };
    for (const [k, v] of Object.entries(seen)) if (v === day) keep[k] = v;
    writeLocal('playCounted', keep);
    sync.recordPlay(lessonId).catch(() => {});
  },
  };
})();

export const likesCache = (() => {
  const swr = readSwr<Array<{ lesson_id: string; likes: number }>>('td-feed-likes-v1');
  const counts = new Map<string, number>();
  if (swr?.data) for (const r of swr.data) counts.set(r.lesson_id, Number(r.likes));
  let sig = swr?.sig || '';
  return {
    counts,
    top: swr?.data || (null as Array<{ lesson_id: string; likes: number }> | null),
    topAt: swr?.at || 0,
    asked: new Set<string>(),
    count(id: string): number {
      return this.counts.get(id) || 0;
    },
    applyTop(rows: Array<{ lesson_id: string; likes: number }>): boolean {
      const normalized = rows.map((r) => ({ lesson_id: r.lesson_id, likes: Number(r.likes) || 0 }));
      this.top = normalized;
      this.topAt = Date.now();
      for (const r of normalized) this.counts.set(r.lesson_id, r.likes);
      const nextSig = writeSwr('td-feed-likes-v1', normalized);
      if (nextSig !== sig) {
        sig = nextSig;
        return true;
      }
      return false;
    },
    loadTop(): void {
      if (Date.now() - this.topAt < 600_000) return;
      loadHomeFeed();
    },
  ensure(id: string): void {
    if (this.asked.has(id)) return;
    this.asked.add(id);
    sync
      .fetchLessonStats([id])
      .then((rows) => {
        if (rows[0]) this.counts.set(id, Number(rows[0].likes || 0));
        scheduleRender();
      })
      .catch(() => {});
  },
  async toggle(lessonId: string | undefined): Promise<void> {
    if (!lessonId) return;
    if (!sync.user) {
      toast('登录后可以点赞');
      requireLoginFn();
      return;
    }
    const on = !sync.likes.has(lessonId);
    if (on) sync.likes.add(lessonId);
    else sync.likes.delete(lessonId);
    this.counts.set(lessonId, Math.max(0, this.count(lessonId) + (on ? 1 : -1)));
    this.topAt = 0;
    scheduleRender();
    try {
      const latestCount = await sync.setLike(lessonId, on);
      this.counts.set(lessonId, latestCount);
      scheduleRender();
    } catch {
      if (on) sync.likes.delete(lessonId);
      else sync.likes.add(lessonId);
      this.counts.set(lessonId, Math.max(0, this.count(lessonId) + (on ? -1 : 1)));
      toast('点赞未成功，请稍后再试');
      scheduleRender();
    }
  },
  };
})();

export const likeLabel = (id: string): string => {
  likesCache.ensure(id);
  return likesCache.count(id) ? String(likesCache.count(id)) : '点赞';
};

// ── 听友动态流（反面优化：仅展示 7 天内活跃互动 + 近期新课兜底，最多 5 条，温暖不刷屏不露冷清）──
const activityFeed = (() => {
  const swr = readSwr<Array<{ kind: string; lesson_id: string | null; s: number | null; q: string | null; who: string | null; at: number }>>('td-feed-act-v1');
  let sig = swr?.sig || '';
  return {
    rows: swr?.data || null,
    at: swr?.at || 0,
    applyEvents(events: Array<{ kind: string; lesson_id: string | null; s: number | null; q: string | null; who: string | null; at: number }>): boolean {
      this.rows = events;
      this.at = Date.now();
      const nextSig = writeSwr('td-feed-act-v1', events);
      if (nextSig !== sig) {
        sig = nextSig;
        return true;
      }
      return false;
    },
    load(): void {
      if (Date.now() - this.at < 180_000) return;
      loadHomeFeed();
    },
  };
})();

let homeFeedAt = 0;
let homeFeedPromise: Promise<void> | null = null;
function loadHomeFeed(): void {
  const now = Date.now();
  if (homeFeedPromise || now - homeFeedAt < 180_000) return;
  homeFeedAt = now;
  homeFeedPromise = sync
    .fetchHomeFeed()
    .then((res) => {
      const c1 = hotCache.applyRows(res.hot || []);
      const c2 = likesCache.applyTop(res.topLikes || []);
      const c3 = activityFeed.applyEvents(res.events || []);
      if (c1 || c2 || c3) scheduleRender();
    })
    .catch(() => {})
    .finally(() => {
      homeFeedPromise = null;
    });
}

const actTitle = (l: LessonItem): string => (/^第\s*\d+\s*[课场讲]$/.test(l.title) ? `${l.bookName} · ${l.title}` : l.title);
const actBy = (l: LessonItem): string => (l.speakerName ? `${l.speakerName} · ` : '');

let freshCache: { n: number; list: Array<{ at: number; title: string; caption: string; href: string }> } | null = null;

export function renderActivitySection(): string {
  activityFeed.load();
  const now = Date.now();
  const maxEventAgeMs = 7 * 86_400_000;
  const items: Array<{ at: number; html: string }> = [];
  const put = (at: number, icon: string, title: string, caption: string, link: { href?: string; action?: string; data?: string }) =>
    items.push({ at, html: row({ ...link, title, caption, lead: `<div class="lead-icon act">${icon}</div>` }) });

  const seen = new Set<string>();
  const edits = new Map<string, { at: number; l: LessonItem; who: string; n: number }>();
  let joins = 0;
  let joinAt = 0;
  const joinNames: string[] = [];

  for (const r of activityFeed.rows || []) {
    const at = Number(r.at) || 0;
    if (!(at > 0) || now - at > maxEventAgeMs) continue;
    if (r.kind === 'join') {
      joins++;
      joinAt = Math.max(joinAt, at);
      if (r.who && joinNames.length < 2) joinNames.push(r.who);
      continue;
    }
    const l = r.lesson_id ? catalog.lessonsById.get(r.lesson_id) : null;
    if (!l) continue;
    if (r.kind === 'edit') {
      const ex = edits.get(l.id);
      if (ex) ex.n++;
      else edits.set(l.id, { at, l, who: r.who || '听友', n: 1 });
      continue;
    }
    if (r.kind === 'mark' && r.q) {
      put(at, ICON.heart, `「${r.q}」`, `${actBy(l)}${r.who || '有听友'}收藏了「${actTitle(l)}」里的一句 · ${timeAgo(at)}`, {
        action: 'play-at',
        data: `data-id="${l.key}" data-t="${Number(r.s) || 0}"`,
      });
      continue;
    }
    if (seen.has(`${r.kind}|${l.id}`)) continue;
    seen.add(`${r.kind}|${l.id}`);
    const meta = ({ play: ['在听', ICON.play], like: ['点了赞', ICON.thumb], fav: ['收藏了', ICON.heart] } as Record<string, [string, string]>)[r.kind];
    if (meta) {
      put(at, meta[1], actTitle(l), `${actBy(l)}${r.who ? `${r.who} ` : '有听友'}${meta[0]} · ${timeAgo(at)}`, { href: lessonHref(l) });
    }
  }

  for (const e of edits.values()) {
    put(e.at, ICON.pencil, actTitle(e.l), `${actBy(e.l)}${e.who} 修订了文字版${e.n > 1 ? ` ${e.n} 段` : '一段'} · ${timeAgo(e.at)}`, { href: lessonHref(e.l) });
  }
  if (joins > 0) {
    const who = joinNames.join('、');
    const title = !who ? (joins > 1 ? `${joins} 位新听友加入` : '一位新听友加入') : joins > joinNames.length ? `${who} 等 ${joins} 位新听友加入` : `${who} 加入了`;
    put(joinAt, ICON.userPlus, title, timeAgo(joinAt), {});
  }

  // 近期新上架专辑与课程（按书卷数缓存结果，避免每次首页重绘扫描全库）
  if (!freshCache || freshCache.n !== catalog.zhBooks.length) {
    const list: Array<{ at: number; title: string; caption: string; href: string }> = [];
    for (const b of catalog.booksIn('专辑')) {
      const at = b.added ? dayMs(b.added.slice(0, 10)) : 0;
      if (at && now - at < 30 * 86_400_000 && at <= now) {
        list.push({ at, title: b.name, caption: `新专辑上线 · ${b.lessonCount} 课 · ${dayAgo(at)}`, href: bookHref(b) });
      }
    }
    for (const b of catalog.zhBooks) {
      if (b.category === '笔记') continue;
      for (const s of b.series) {
        for (const l of s.lessons) {
          const at = l.day ? dayMs(l.day) : 0;
          if (at && now - at < 14 * 86_400_000 && at <= now + 86_400_000) {
            list.push({ at, title: actTitle(l), caption: `新课上线 · ${b.name} · ${actBy(l)}${dayAgo(at)}`, href: lessonHref(l) });
          }
        }
      }
    }
    list.sort((x, y) => y.at - x.at);
    freshCache = { n: catalog.zhBooks.length, list: list.slice(0, 2) };
  }
  for (const f of freshCache.list) put(f.at, ICON.wave, f.title, f.caption, { href: f.href });

  if (!items.length) return '';
  items.sort((x, y) => y.at - x.at);
  return sectionTitle('听友动态') + card(items.slice(0, 5).map((x) => x.html).join(''));
}

const adminStats = {
  data: null as Record<string, number> | null,
  at: 0,
  uid: '',
  load(): void {
    const u = sync.user;
    if (!u) {
      this.data = null;
      return;
    }
    if (this.uid === u.id && Date.now() - this.at < 120_000) return;
    this.uid = u.id;
    this.at = Date.now();
    sync
      .fetchAdminStats()
      .then((d) => {
        this.data = d;
        scheduleRender();
      })
      .catch(() => {});
  },
};

export function isAdminSession(): boolean {
  adminStats.load();
  const email = (sync.user?.email || '').trim().toLowerCase();
  return email === 'hello@askbible.me' || Boolean(adminStats.data);
}

export function renderAdminStrip(): string {
  adminStats.load();
  const d = adminStats.data;
  if (!d) return '';
  const cell = (n: number, label: string, sub = '') => `<div class="admin-cell"><b>${Number(n) || 0}</b><span>${label}</span>${sub ? `<i>${sub}</i>` : ''}</div>`;
  return `<section class="admin-strip" aria-label="后台数据（仅管理员可见）">
    <div class="admin-head">后台数据 · 只有你看得到</div>
    <div class="admin-grid">${cell(d.visitors_today, '今日访客', `7 天 ${d.visitors_7d}`)}${cell(d.plays_today, '今日播放', `7 天 ${d.plays_7d} · 累计 ${d.plays_total}`)}${cell(d.users_total, '注册', `7 天新增 ${d.users_new_7d} · 活跃 ${d.users_active_7d}`)}${cell(d.reports_open, '待处理报错', `7 天修订 ${d.edits_7d}`)}</div>
  </section>`;
}

const mdCache = new Map<string, string | 'loading' | null>();
export function loadMarkdownDoc(relPath: string): string | 'loading' | null {
  if (mdCache.has(relPath)) return mdCache.get(relPath)!;
  mdCache.set(relPath, 'loading');
  fetch(appAssetPath(`/${relPath.replace(/^\/+/, '')}`), { cache: 'no-cache' })
    .then((r) => (r.ok ? r.text() : null))
    .catch(() => null)
    .then((txt) => {
      mdCache.set(relPath, txt);
      scheduleRender();
    });
  return 'loading';
}

export const readingPlanFeed = {
  plan: null as {
    planName: { zhCN: string };
    doneCount: number;
    totalCount: number;
    items: Array<{ itemKey: string; bookId: string; startChapter: number; label: { zhCN: string }; done: boolean }>;
  } | null,
  async load(token?: string | null): Promise<void> {
    try {
      const d = new Date();
      const tz = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const q = token ? `?tzDate=${tz}` : `?tzDate=${tz}&preview=1`;
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`https://sync.askbible.me/v1/sync/reading/summary${q}`, {
        credentials: 'include',
        headers,
        cache: 'no-store',
      });
      if (!res.ok) return;
      const j = await res.json().catch(() => null);
      if (j?.ok && Array.isArray(j.summary?.todayPlan?.items) && j.summary.todayPlan.items.length) {
        this.plan = j.summary.todayPlan;
        scheduleRender();
      }
    } catch {}
  },
  section(): string {
    const p = this.plan;
    if (!p || !p.items.length) return '';
    return (
      sectionTitle(`${p.planName.zhCN} · 今日 ${p.doneCount}/${p.totalCount}`) +
      card(
        p.items
          .map((it) =>
            row({
              href: `https://askbible.me/read/${encodeURIComponent(it.bookId)}/${it.startChapter}`,
              title: it.label.zhCN,
              caption: it.done ? '今日已读 · 点此在 AskBible 重温经文' : '点此前往 AskBible 阅读本章经文',
              badge: it.done ? '已读' : null,
              trail: ICON.chev,
            }),
          )
          .join(''),
      )
    );
  },
};

export const siblingApps = (() => {
  const swr = readSwr<{ page?: { title?: Record<string, string> }; apps: Array<{ id: string; icon?: string; name?: Record<string, string>; tagline?: Record<string, string>; web?: string; ios?: string; googlePlay?: string; android?: string }> }>('td-feed-sib-v1');
  let sig = swr?.sig || '';
  return {
    data: swr?.data || null,
    async load(): Promise<void> {
      if (swr && Date.now() - swr.at < 6 * 3600_000) return;
      try {
        const res = await fetch('https://media.askbible.me/sibling-apps/apps.json', { cache: 'default' });
        if (!res.ok) return;
        const d = await res.json();
        if (Array.isArray(d?.apps)) {
          this.data = d;
          const nextSig = writeSwr('td-feed-sib-v1', d);
          if (nextSig !== sig) {
            sig = nextSig;
            if (nav.tab === 'study') scheduleRender();
          }
        }
      } catch {}
    },
  target(a: { web?: string; ios?: string; googlePlay?: string; android?: string }): string | undefined {
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (ios) return a.ios || a.web;
    if (/Android/.test(ua)) return a.googlePlay || a.web || a.android;
    return a.web || a.ios || a.googlePlay || a.android;
  },
  section(): string {
    if (!this.data) return '';
    const pick = (m?: Record<string, string>) => (m && (m['zh-CN'] || m.en || Object.values(m)[0])) || '';
    const apps = this.data.apps.filter((a) => a.id !== 'tingdao' && this.target(a));
    if (!apps.length) return '';
    return (
      sectionTitle(pick(this.data.page?.title) || '同系列圣经软件') +
      card(
        apps
          .map(
            (a) =>
              `<a class="row sibling-row" data-sso-link="1" href="${esc(this.target(a))}" target="_blank" rel="noopener"><img class="sibling-icon" src="${esc(a.icon || '')}" alt="" loading="lazy" width="44" height="44"><div class="row-main"><div class="row-title"><span>${esc(pick(a.name))}</span></div><div class="row-caption sibling-caption">${esc(pick(a.tagline))}</div></div>${ICON.chev}</a>`,
          )
          .join(''),
      )
    );
  },
  };
})();

export const topicClicksCache = {
  map: new Map<string, number>(),
  at: 0,
  load(): void {
    if (Date.now() - this.at < 600_000) return;
    this.at = Date.now();
    sync
      .fetchTopicClicks()
      .then((rows) => {
        this.map = new Map(rows.map((r) => [r.word, Number(r.clicks)]));
        notifyTopicRanksLoaded();
      })
      .catch(() => {});
  },
  hit(w: string): void {
    const day = new Date().toISOString().slice(0, 10);
    const seen = readLocal<Record<string, string>>('topicClicked', {});
    if (seen[w] === day) return;
    seen[w] = day;
    writeLocal('topicClicked', seen);
    this.map.set(w, (this.map.get(w) || 0) + 1);
    sync.addTopicClick(w).catch(() => {});
  },
};

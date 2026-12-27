// 听到（Tingdao）中性 1–7 槽位软配置底栏渲染与强降级校验（读取 api-static/shell-tabs.json）

export interface ShellTabSlot {
  id: string;
  mode?: 'web' | 'external' | string;
  dock?: 'none' | 'playing-only' | string;
  reselect?: 'none' | 'root' | string;
  allowPureHide?: boolean;
  labels: Record<string, string>;
  iconSvgPath: string;
  iconSvgFill?: boolean;
  route: string;
}

export interface ShellTabsConfig {
  schemaVersion: number;
  showLabel?: boolean;
  slots: ShellTabSlot[];
}

const SAFE_SVG_PATH_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/;
const SAFE_ID_RE = /^[a-z0-9_-]{1,24}$/i;

function isSafeRoute(route: string): boolean {
  const s = route.trim();
  return s.startsWith('#/') || (s.startsWith('/') && !s.startsWith('//')) || s.startsWith('https://');
}

function escAttr(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);
}

export function validateShellTabs(raw: unknown): ShellTabsConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const cfg = raw as Partial<ShellTabsConfig>;
  if (cfg.schemaVersion !== 1 || !Array.isArray(cfg.slots)) return null;
  if (cfg.slots.length < 1 || cfg.slots.length > 7) return null;

  const seen = new Set<string>();
  const validSlots: ShellTabSlot[] = [];
  for (const s of cfg.slots) {
    if (!s || typeof s !== 'object') return null;
    if (typeof s.id !== 'string' || !SAFE_ID_RE.test(s.id) || seen.has(s.id)) return null;
    if (typeof s.route !== 'string' || !isSafeRoute(s.route)) return null;
    if (typeof s.iconSvgPath !== 'string' || !SAFE_SVG_PATH_RE.test(s.iconSvgPath)) return null;
    if (!s.labels || typeof s.labels !== 'object') return null;
    const label = s.labels['zh-Hans'] || s.labels['zh-Hant'] || s.labels.en || Object.values(s.labels)[0];
    if (typeof label !== 'string' || !label.trim()) return null;
    seen.add(s.id);
    validSlots.push(s as ShellTabSlot);
  }
  return { schemaVersion: 1, showLabel: Boolean(cfg.showLabel), slots: validSlots };
}

export function renderShellTabs(tabbar: HTMLElement, cfg: ShellTabsConfig, activeId: string): void {
  const showLabel = Boolean(cfg.showLabel);
  tabbar.classList.toggle('tabbar--with-labels', showLabel);
  tabbar.innerHTML = cfg.slots
    .map((slot) => {
      const label = slot.labels['zh-Hans'] || slot.labels['zh-Hant'] || slot.labels.en || slot.id;
      const isActive = slot.id === activeId;
      const extAttrs = slot.mode === 'external' || slot.route.startsWith('https://') ? ' target="_blank" rel="noopener"' : '';
      const svgAttr = slot.iconSvgFill ? ' fill="currentColor" stroke="none"' : '';
      return (
        `<a class="tab${isActive ? ' on' : ''}" href="${escAttr(slot.route)}" data-tab="${escAttr(slot.id)}" ` +
        `title="${escAttr(label)}" aria-label="${escAttr(label)}"${isActive ? ' aria-current="page"' : ''}${extAttrs}>` +
        `<svg viewBox="0 0 24 24" aria-hidden="true"${svgAttr}><path d="${escAttr(slot.iconSvgPath)}" /></svg>` +
        `<span>${escAttr(label)}</span>` +
        '</a>'
      );
    })
    .join('');
}

export async function loadAndApplyShellTabs(activeTab = 'home'): Promise<boolean> {
  if (typeof document === 'undefined' || typeof fetch !== 'function') return false;
  const tabbar = document.querySelector<HTMLElement>('.tabbar');
  if (!tabbar) return false;
  try {
    // 带构建号：老用户浏览器里旧 Service Worker 对同一 URL 是缓存优先，会把旧底栏配置盖回来（D-317）；
    // 换了 URL 旧缓存对不上只能走网络。原生壳按路径取包内文件，忽略查询串。
    const res = await fetch('/api-static/shell-tabs.json?v=__SHARE_V__', { cache: 'no-store' });
    if (!res.ok) return false;
    const parsed = validateShellTabs(await res.json());
    if (!parsed) return false;
    const curActive = tabbar.querySelector<HTMLElement>('.tab.on')?.dataset.tab || activeTab;
    renderShellTabs(tabbar, parsed, curActive);
    return true;
  } catch {
    return false;
  }
}

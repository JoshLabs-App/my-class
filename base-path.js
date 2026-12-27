const APP_BASE_META = 'app-base';

export function getAppBasePath() {
  const meta = document.querySelector(`meta[name="${APP_BASE_META}"]`)?.content;
  if (meta !== undefined && meta !== null) {
    const value = String(meta).trim();
    if (!value || value === '/') return '';
    return value.replace(/\/$/, '');
  }

  // 独立站部署在域名根（td.askbible.me），无路径前缀
  return '';
}

export function appAssetPath(relativePath) {
  const base = getAppBasePath();
  const path = relativePath.startsWith('/') ? relativePath : `/${relativePath}`;
  return `${base}${path}`;
}

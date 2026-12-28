// 全站共用「听到 App」底部悬浮条（单一来源：主站、MEN、JOHN、strong-home 都引用这一份）
// App 内（原生壳）不显示；点 × 后永久不再出现（localStorage）；点「打开」去 /about.html 安装页
// <script src="/app-bar.js" data-bottom="CSS 表达式"> 可改离底距离（主站要让出底栏）
(function () {
  if (window.__TINGDAO_NATIVE__ || /Tingdao/i.test(navigator.userAgent) || document.documentElement.dataset.embed === '1' || /[?&]embed=1(?:&|$)/.test(location.search)) return;
  var KEY = 'td-app-bar-closed';
  try { if (localStorage.getItem(KEY)) return; } catch (e) {}
  var me = document.currentScript;
  var bottom = (me && me.dataset.bottom) || '10px';
  var css = '.td-app-bar{position:fixed;left:10px;right:10px;z-index:70;bottom:calc(' + bottom + ' + env(safe-area-inset-bottom));max-width:440px;margin:0 auto;display:flex;align-items:center;gap:10px;padding:8px 8px 8px 10px;border-radius:14px;background:var(--hero-bg);color:var(--hero-fg);border:1px solid var(--hero-border);box-shadow:0 8px 22px var(--shadow-float);font:14px/1.3 -apple-system,"PingFang SC",sans-serif}' +
    '.td-app-bar img{border-radius:9px;flex:none}' +
    '.td-app-bar-text{flex:1;min-width:0;display:flex;flex-direction:column}' +
    '.td-app-bar-text b{font-size:15px}' +
    '.td-app-bar-text span{font-size:12px;color:var(--hero-sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.td-app-bar-open{flex:none;padding:8px 18px;border-radius:999px;text-decoration:none;background:var(--cta-bg);color:var(--cta-fg);font-weight:600}' +
    '.td-app-bar-close{flex:none;width:32px;height:32px;padding:6px;border:0;background:none;color:inherit;opacity:.8}' +
    '.td-app-bar-close svg{width:100%;height:100%;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}' +
    'body:has(#sheet:not([hidden])) .td-app-bar{display:none}' + // 弹窗打开时让开，不然会盖住登录窗口的发送按钮
    'body:has(#mini:not([hidden])) .td-app-bar{bottom:calc(' + bottom + ' + 112px + env(safe-area-inset-bottom))}' + // 迷你播放器在时上移避开，不压播放器文字（巡检 P1）
    'body.has-td-app-bar:not(:has(.bottom-dock)):not(:has(.tabbar)){padding-bottom:calc(76px + env(safe-area-inset-bottom))}';
  function mount() {
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    var bar = document.createElement('div');
    bar.className = 'td-app-bar';
    bar.innerHTML = '<img src="/icons/icon-192.png?v=v2" alt="" width="36" height="36">' +
      '<div class="td-app-bar-text"><b>听到 App</b><span>离线也能听，讲道与课程随身带</span></div>' +
      '<a class="td-app-bar-open" href="/about.html">打开</a>' +
      '<button class="td-app-bar-close" type="button" aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>';
    bar.querySelector('.td-app-bar-close').onclick = function () {
      // 不能在触摸中途直接删掉手指下的元素：iOS 微信会因此卡住整页上下滑。先隐藏，等松手后再移除并轻推滚动
      bar.style.visibility = 'hidden'; bar.style.pointerEvents = 'none';
      setTimeout(function () {
        bar.remove(); document.body.classList.remove('has-td-app-bar');
        window.scrollBy(0, 1); window.scrollBy(0, -1);
      }, 350);
      try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {}
    };
    document.body.appendChild(bar);
    document.body.classList.add('has-td-app-bar');
    window.__tdAppBar = true;
  }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();

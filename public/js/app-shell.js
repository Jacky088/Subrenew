// @ts-check
/**
 * 应用外壳交互：
 * - 浅色 / 深色主题切换按钮（顶栏与登录页）
 * - 操作“更多”菜单点击外部自动收起
 *
 * 主题与既有 theme-resources 的 localStorage('themeMode') 及 html.dark 类保持兼容；
 * 登录后在后台同步到系统配置 THEME_MODE（局部提交，不覆盖其它配置项）。
 */
(function () {
  var THEME_KEY = 'themeMode';

  function safeGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* ignore */ }
  }
  function isDark() {
    return document.documentElement.classList.contains('dark');
  }

  function updateToggleUI() {
    var btn = document.getElementById('theme-toggle-btn');
    if (!btn) return;
    var dark = isDark();
    var label = dark ? '切换到浅色主题' : '切换到深色主题';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
    var icon = btn.querySelector('i');
    if (icon) icon.className = dark ? 'fas fa-sun' : 'fas fa-moon';
    var text = btn.querySelector('.app-theme-label');
    if (text) text.textContent = dark ? '浅色' : '深色';
  }

  function syncConfigTheme(mode) {
    // 强制修改密码页不允许写配置；其余后台页面才同步主题到系统配置
    if (location.pathname.indexOf('/admin') !== 0) return;
    if (location.pathname.indexOf('/admin/change-password') === 0) return;
    try {
      fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ THEME_MODE: mode })
      }).catch(function () { /* 本地主题已生效，网络失败不打断 */ });
    } catch (e) { /* ignore */ }
  }

  function applyTheme(mode) {
    var next = mode === 'dark' ? 'dark' : 'light';
    var html = document.documentElement;
    if (next === 'dark') html.classList.add('dark');
    else html.classList.remove('dark');
    safeSet(THEME_KEY, next);
    var select = document.getElementById('themeModeSelect');
    if (select) select.value = next;
    updateToggleUI();
  }

  function toggleTheme() {
    var next = isDark() ? 'light' : 'dark';
    applyTheme(next);
    syncConfigTheme(next);
  }

  function bind() {
    var btn = document.getElementById('theme-toggle-btn');
    if (btn && !btn.dataset.themeBound) {
      btn.dataset.themeBound = 'true';
      btn.addEventListener('click', toggleTheme);
    }
    var select = document.getElementById('themeModeSelect');
    if (select && !select.dataset.themeSyncBound) {
      select.dataset.themeSyncBound = 'true';
      select.addEventListener('change', function () {
        setTimeout(updateToggleUI, 0);
      });
    }
    updateToggleUI();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }

  // 配置页保存后调用 window.updateAppTheme 会切换 html.dark，这里同步按钮图标/文案
  if (window.MutationObserver) {
    new MutationObserver(updateToggleUI).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class']
    });
  }

  // “更多”操作菜单：点击外部或按 Esc 收起
  document.addEventListener('click', function (event) {
    var target = event.target;
    if (target && target.closest) {
      var clickedItem = target.closest('.action-more-menu button');
      if (clickedItem) {
        var holder = clickedItem.closest('details');
        if (holder) holder.removeAttribute('open');
      }
    }
    var openMenus = document.querySelectorAll('details.action-more[open]');
    for (var i = 0; i < openMenus.length; i++) {
      var menu = openMenus[i];
      if (!menu.contains(event.target)) menu.removeAttribute('open');
    }
  });
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    var openMenus = document.querySelectorAll('details.action-more[open]');
    for (var i = 0; i < openMenus.length; i++) openMenus[i].removeAttribute('open');
  });

  window.toggleAppTheme = toggleTheme;
  window.addEventListener('storage', function (event) {
    if (event.key === THEME_KEY) {
      var mode = event.newValue === 'dark' ? 'dark' : 'light';
      if (mode === 'dark') document.documentElement.classList.add('dark');
      else document.documentElement.classList.remove('dark');
      updateToggleUI();
    }
  });
})();

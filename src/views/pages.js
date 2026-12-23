// 页面模板 - 使用 text import 避免嵌套模板字面量问题
import themeResourcesHtml from './theme-resources.html';
import loginPageHtml from './loginPage.html';
import adminPageHtml from './adminPage.html';
import configPageHtml from './configPage.html';
import dashboardPageHtml from './dashboardPage.html';
import notifyLogsPageHtml from './notifyLogsPage.html';
import changePasswordPageHtml from './changePasswordPage.html';

const NAV_ITEMS = [
  { key: 'dashboard', href: '/admin/dashboard', icon: 'fa-chart-line', label: '仪表盘' },
  { key: 'list', href: '/admin', icon: 'fa-list', label: '订阅列表' },
  { key: 'logs', href: '/admin/notify-logs', icon: 'fa-history', label: '通知历史' },
  { key: 'config', href: '/admin/config', icon: 'fa-cog', label: '系统配置' }
];

const PAGE_TITLES = {
  login: '登录',
  changePassword: '修改初始密码',
  dashboard: '仪表盘',
  list: '订阅列表',
  logs: '通知历史',
  config: '系统配置'
};

/**
 * 共享侧边栏（#mobile-menu 沿用现有移动端菜单脚本的开关契约）。
 * @param {string} active
 */
function renderSidebar(active) {
  const workbench = NAV_ITEMS.filter((item) => item.key !== 'config');
  const config = NAV_ITEMS.find((item) => item.key === 'config');
  const item = (it) =>
    `<a href="${it.href}" class="app-nav-item${it.key === active ? ' active' : ''}"${it.key === active ? ' aria-current="page"' : ''}>` +
    `<i class="fas ${it.icon}"></i><span class="app-nav-text">${it.label}</span></a>`;
  return (
    `<aside id="mobile-menu" class="hidden app-sidebar" aria-label="主导航">` +
    `<a href="/admin" class="app-side-logo"><span class="app-logo-mark"><i class="fas fa-calendar-check"></i></span>` +
    `<span class="app-logo-text">SubRenew<small>订阅提醒</small></span></a>` +
    `<div id="mobileTimeDisplay" class="app-mobile-time"></div>` +
    `<div class="app-nav-section">工作台</div>` +
    workbench.map(item).join('') +
    `<div class="app-nav-section">管理</div>` +
    (config ? item(config) : '') +
    `<div class="app-side-foot">` +
    `<div class="app-side-user"><span class="app-avatar">A</span><div class="app-user-info">` +
    `<div class="app-user-name">管理员</div><div class="app-user-role">已登录</div></div></div>` +
    `<a href="/api/logout" class="app-nav-item"><i class="fas fa-sign-out-alt"></i><span class="app-nav-text">退出登录</span></a>` +
    `</div></aside>`
  );
}

/**
 * 共享顶栏：面包屑 + 系统时间 + 浅色/深色切换按钮。
 * @param {string} active
 */
function renderTopbar(active) {
  const title = PAGE_TITLES[active] || '';
  return (
    `<header class="app-topbar">` +
    `<button id="mobile-menu-btn" type="button" aria-expanded="false" aria-label="切换导航菜单" class="app-icon-btn app-menu-btn">` +
    `<i class="fas fa-bars"></i></button>` +
    `<div class="app-crumb"><span>SubRenew</span><i class="fas fa-chevron-right"></i><strong>${title}</strong></div>` +
    `<span id="systemTimeDisplay" class="app-clock"></span>` +
    `<div class="app-topbar-actions">` +
    `<button id="theme-toggle-btn" type="button" class="app-icon-btn app-theme-btn" aria-label="切换浅色/深色主题" title="切换浅色/深色主题" aria-pressed="false">` +
    `<i class="fas fa-moon"></i><span class="app-theme-label">深色</span></button>` +
    `</div></header>`
  );
}

function injectTheme(html) {
  return html.replace(/\$\{themeResources\}/g, () => themeResourcesHtml);
}

/** 注入统一 UI 样式、站点图标与主题切换脚本（所有页面共用） */
function injectAssets(html) {
  const assets =
    `<link rel="icon" type="image/svg+xml" href="/favicon.svg">\n` +
    `<link rel="stylesheet" href="/css/app-ui.css">\n` +
    `<script src="/js/app-shell.js" defer></script>\n`;
  return html.replace('</head>', () => `${assets}</head>`);
}

/**
 * 注入共享外壳标记占位符与标题。
 * @param {string} html
 * @param {string} active
 */
function injectShell(html, active) {
  return html
    .replace('<!--APP_SIDEBAR-->', () => renderSidebar(active))
    .replace('<!--APP_TOPBAR-->', () => renderTopbar(active));
}

/** 统一浏览器标题 */
function setDocTitle(html, active) {
  const title = PAGE_TITLES[active] || 'SubRenew';
  return html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${title} · SubRenew</title>`);
}

const loginPage = setDocTitle(injectAssets(injectTheme(loginPageHtml)), 'login');
const changePasswordPage = setDocTitle(injectAssets(injectTheme(changePasswordPageHtml)), 'changePassword');
const adminPage = injectShell(setDocTitle(injectAssets(injectTheme(adminPageHtml)), 'list'), 'list');
const configPage = injectShell(setDocTitle(injectAssets(injectTheme(configPageHtml)), 'config'), 'config');
const notifyLogsPage = injectShell(setDocTitle(injectAssets(injectTheme(notifyLogsPageHtml)), 'logs'), 'logs');
const dashboardPageRendered = injectShell(
  setDocTitle(injectAssets(injectTheme(dashboardPageHtml)), 'dashboard'),
  'dashboard'
);

function dashboardPage() {
  return dashboardPageRendered;
}

export { loginPage, adminPage, configPage, dashboardPage, notifyLogsPage, changePasswordPage };

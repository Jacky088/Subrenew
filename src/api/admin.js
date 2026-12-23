import { getUserFromRequest } from './handlers/auth.js';
import { isDefaultAdminPassword } from './handlers/auth.js';
import {
  loginPage,
  adminPage,
  configPage,
  dashboardPage,
  notifyLogsPage,
  changePasswordPage
} from '../views/pages.js';

async function handleAdminRequest(request, env) {
  try {
    const url = new URL(request.url);
    const pathname = url.pathname;

    const { user, config } = await getUserFromRequest(request, env);
    if (!user) {
      return new Response('', {
        status: 302,
        headers: { 'Location': '/' }
      });
    }

    const mustChangePassword = isDefaultAdminPassword(config);

    // 默认密码强制修改：未改密前只允许访问修改密码页
    if (mustChangePassword) {
      if (pathname !== '/admin/change-password') {
        return new Response('', {
          status: 302,
          headers: { 'Location': '/admin/change-password' }
        });
      }
      return new Response(changePasswordPage, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    if (pathname === '/admin/change-password') {
      return new Response('', {
        status: 302,
        headers: { 'Location': '/admin/config' }
      });
    }

    if (pathname === '/admin/config') {
      return new Response(configPage, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    if (pathname === '/admin/dashboard') {
      return new Response(dashboardPage(), {
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    if (pathname === '/admin/notify-logs') {
      return new Response(notifyLogsPage, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    return new Response(adminPage, {
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
  } catch (error) {
    console.error('[管理页面] 处理请求时出错:', error);
    return new Response('服务器内部错误', {
      status: 500,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

function handleLoginPage() {
  return new Response(loginPage, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
}

export { handleAdminRequest, handleLoginPage };

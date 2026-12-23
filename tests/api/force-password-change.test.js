// @ts-check
/**
 * 默认密码强制修改流程测试
 */
import { describe, it, expect, beforeEach } from 'vitest';
// @ts-ignore
import { env } from 'cloudflare:test';
import app from '../../src/app.js';
import { getConfig } from '../../src/data/config.js';

async function clearKv() {
  const list = await env.SUBSCRIPTIONS_KV.list();
  await Promise.all(list.keys.map((k) => env.SUBSCRIPTIONS_KV.delete(k.name)));
}

async function seedDefaultAdmin() {
  await env.SUBSCRIPTIONS_KV.put(
    'config',
    JSON.stringify({
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: 'password',
      JWT_SECRET: 'force-secret',
      TIMEZONE: 'Asia/Shanghai',
      THIRD_PARTY_API_TOKEN: 'third-party-token'
    })
  );
}

async function loginDefault() {
  const res = await app.request(
    '/api/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'password' })
    },
    env
  );
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.success).toBe(true);
  expect(body.mustChangePassword).toBe(true);
  return res.headers.get('Set-Cookie')?.split(';')[0] || '';
}

beforeEach(async () => {
  await clearKv();
  await seedDefaultAdmin();
});

describe('默认密码强制修改', () => {
  it('默认密码登录后：后台页面重定向到修改密码页，受保护 API 返回 403', async () => {
    const cookie = await loginDefault();

    const adminRes = await app.request('/admin', { headers: { Cookie: cookie } }, env);
    expect(adminRes.status).toBe(302);
    expect(adminRes.headers.get('Location')).toBe('/admin/change-password');

    const configRes = await app.request('/admin/config', { headers: { Cookie: cookie } }, env);
    expect(configRes.status).toBe(302);
    expect(configRes.headers.get('Location')).toBe('/admin/change-password');

    const pageRes = await app.request('/admin/change-password', { headers: { Cookie: cookie } }, env);
    expect(pageRes.status).toBe(200);
    const html = await pageRes.text();
    expect(html).toContain('修改初始密码');
    expect(html).toContain('id="currentPassword"');
    expect(html).toContain('id="newPassword"');
    expect(html).toContain('id="confirmPassword"');

    const apiRes = await app.request('/api/subscriptions', { headers: { Cookie: cookie } }, env);
    expect(apiRes.status).toBe(403);
    const apiBody = await apiRes.json();
    expect(apiBody.success).toBe(false);
    expect(apiBody.code).toBe('PASSWORD_CHANGE_REQUIRED');

    const dashRes = await app.request('/api/dashboard/stats', { headers: { Cookie: cookie } }, env);
    expect(dashRes.status).toBe(403);

    const debugRes = await app.request('/debug', { headers: { Cookie: cookie } }, env);
    expect(debugRes.status).toBe(403);
  });

  it('原始密码错误或缺失、弱密码/默认密码/不一致/与用户名相同均被拒绝', async () => {
    const cookie = await loginDefault();
    const post = (body) =>
      app.request(
        '/api/change-password',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify(body)
        },
        env
      );

    const missingCurrent = await post({ newPassword: 'NewStrongPass123', confirmPassword: 'NewStrongPass123' });
    expect(missingCurrent.status).toBe(400);
    expect((await missingCurrent.json()).message).toContain('当前密码');

    const wrongCurrent = await post({
      currentPassword: 'wrong-old-password',
      newPassword: 'NewStrongPass123',
      confirmPassword: 'NewStrongPass123'
    });
    expect(wrongCurrent.status).toBe(400);
    expect((await wrongCurrent.json()).message).toContain('当前密码不正确');

    const shortRes = await post({ currentPassword: 'password', newPassword: 'Short1', confirmPassword: 'Short1' });
    expect(shortRes.status).toBe(400);
    expect((await shortRes.json()).message).toContain('8–64');

    const defaultRes = await post({ currentPassword: 'password', newPassword: 'password', confirmPassword: 'password' });
    expect(defaultRes.status).toBe(400);
    expect((await defaultRes.json()).message).toContain('默认密码');

    const lettersOnlyRes = await post({ currentPassword: 'password', newPassword: 'OnlyLetters', confirmPassword: 'OnlyLetters' });
    expect(lettersOnlyRes.status).toBe(400);
    expect((await lettersOnlyRes.json()).message).toContain('字母和数字');

    const spaceRes = await post({ currentPassword: 'password', newPassword: 'New Strong123', confirmPassword: 'New Strong123' });
    expect(spaceRes.status).toBe(400);
    expect((await spaceRes.json()).message).toContain('空格');

    const sameAsCurrent = await post({ currentPassword: 'password', newPassword: 'password', confirmPassword: 'password' });
    expect(sameAsCurrent.status).toBe(400);

    const mismatchRes = await post({
      currentPassword: 'password',
      newPassword: 'NewStrongPass123',
      confirmPassword: 'OtherPass123'
    });
    expect(mismatchRes.status).toBe(400);
    expect((await mismatchRes.json()).message).toContain('不一致');

    const missingConfirm = await post({ currentPassword: 'password', newPassword: 'NewStrongPass123' });
    expect(missingConfirm.status).toBe(400);
    expect((await missingConfirm.json()).message).toContain('再次输入');

    const sameAsUserRes = await post({ currentPassword: 'password', newPassword: 'admin', confirmPassword: 'admin' });
    expect(sameAsUserRes.status).toBe(400);

    const stored = await getConfig(env);
    expect(stored.ADMIN_PASSWORD).toBe('password');
  });

  it('修改成功后轮换 JWT 并签发新 Cookie，旧 Cookie 失效，后台与 API 恢复访问', async () => {
    const oldCookie = await loginDefault();
    const res = await app.request(
      '/api/change-password',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: oldCookie },
        body: JSON.stringify({ currentPassword: 'password', newPassword: 'NewStrongPass123', confirmPassword: 'NewStrongPass123' })
      },
      env
    );
    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
    const newCookie = res.headers.get('Set-Cookie')?.split(';')[0] || '';
    expect(newCookie).toMatch(/^token=/);
    expect(newCookie).not.toBe(oldCookie);

    const stored = await getConfig(env);
    expect(stored.ADMIN_PASSWORD).toBe('NewStrongPass123');

    const oldCheck = await app.request('/api/subscriptions', { headers: { Cookie: oldCookie } }, env);
    expect(oldCheck.status).toBe(401);

    const apiRes = await app.request('/api/subscriptions', { headers: { Cookie: newCookie } }, env);
    expect(apiRes.status).toBe(200);

    const adminRes = await app.request('/admin', { headers: { Cookie: newCookie } }, env);
    expect(adminRes.status).toBe(200);

    const debugRes = await app.request('/debug', { headers: { Cookie: newCookie } }, env);
    expect(debugRes.status).toBe(200);

    const changePageRes = await app.request('/admin/change-password', { headers: { Cookie: newCookie } }, env);
    expect(changePageRes.status).toBe(302);
    expect(changePageRes.headers.get('Location')).toBe('/admin/config');

    // 旧密码登录失败，新密码登录成功且不再要求改密
    const oldLogin = await app.request(
      '/api/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'password' })
      },
      env
    );
    expect((await oldLogin.json()).success).toBe(false);

    const newLogin = await app.request(
      '/api/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '5.6.7.8' },
        body: JSON.stringify({ username: 'admin', password: 'NewStrongPass123' })
      },
      env
    );
    const newLoginBody = await newLogin.json();
    expect(newLoginBody.success).toBe(true);
    expect(newLoginBody.mustChangePassword).toBe(false);
  });

  it('第三方通知接口使用独立令牌，不受默认密码门禁影响', async () => {
    const res = await app.request(
      '/api/notify/third-party-token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '测试', content: '内容' })
      },
      env
    );
    // 未启用任何通知渠道时会返回业务错误，但不应是 401/403 密码门禁
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });
});

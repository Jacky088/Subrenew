// @ts-check
/**
 * 配置读写与敏感字段脱敏
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
// @ts-ignore
import { env } from 'cloudflare:test';
import app from '../../src/app.js';
import { getConfig } from '../../src/data/config.js';

async function clearKv() {
  const list = await env.SUBSCRIPTIONS_KV.list();
  await Promise.all(list.keys.map((k) => env.SUBSCRIPTIONS_KV.delete(k.name)));
}

async function loginCookie() {
  await env.SUBSCRIPTIONS_KV.put(
    'config',
    JSON.stringify({
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: 'test-password-123',
      JWT_SECRET: 'secret-jwt',
      TG_BOT_TOKEN: 'bot-secret',
      TG_CHAT_ID: '111',
      WPUSH_APIKEY: 'wpush-secret',
      WPUSH_CHANNEL: 'feishu',
      WPUSH_TOPIC_CODE: 'topic-1',
      TIMEZONE: 'Asia/Shanghai'
    })
  );
  const res = await app.request(
    '/api/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'test-password-123' })
    },
    env
  );
  return res.headers.get('Set-Cookie')?.split(';')[0] || '';
}

beforeEach(clearKv);
afterEach(() => vi.restoreAllMocks());

describe('GET /api/config', () => {
  it('未登录 401', async () => {
    const res = await app.request('/api/config', {}, env);
    expect(res.status).toBe(401);
  });

  it('敏感字段脱敏 + CONFIGURED 标记', async () => {
    const cookie = await loginCookie();
    const res = await app.request('/api/config', { headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(200);
    const cfg = await res.json();
    expect(cfg.TG_BOT_TOKEN).toBe('');
    expect(cfg.TG_BOT_TOKEN_CONFIGURED).toBe(true);
    expect(cfg.JWT_SECRET).toBeUndefined();
    expect(cfg.ADMIN_PASSWORD).toBeUndefined();
    expect(cfg.TG_CHAT_ID).toBe('111');
    expect(cfg.WPUSH_APIKEY).toBe('');
    expect(cfg.WPUSH_APIKEY_CONFIGURED).toBe(true);
  });
});

describe('POST /api/config', () => {
  it('空字符串不误清空已有 Token', async () => {
    const cookie = await loginCookie();
    const res = await app.request(
      '/api/config',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          TG_BOT_TOKEN: '',
          TG_CHAT_ID: '222',
          TIMEZONE: 'UTC',
          ENABLED_NOTIFIERS: ['telegram']
        })
      },
      env
    );
    expect(res.status).toBe(200);
    const stored = await getConfig(env);
    expect(stored.TG_BOT_TOKEN).toBe('bot-secret');
    expect(stored.TG_CHAT_ID).toBe('222');
    expect(stored.TIMEZONE).toBe('UTC');
  });

  it('CLEAR_SECRET_FIELDS 可显式清空', async () => {
    const cookie = await loginCookie();
    await app.request(
      '/api/config',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          CLEAR_SECRET_FIELDS: ['TG_BOT_TOKEN'],
          TG_CHAT_ID: '111'
        })
      },
      env
    );
    const stored = await getConfig(env);
    expect(stored.TG_BOT_TOKEN).toBe('');
  });

  it('无效时区返回 400；空 PAYMENT_HISTORY_LIMIT 不误重置为 10；非法通知小时被过滤', async () => {
    const cookie = await loginCookie();
    const badTz = await app.request('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ TIMEZONE: 'Mars/Olympus' })
    }, env);
    expect(badTz.status).toBe(400);

    const okRes = await app.request('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        PAYMENT_HISTORY_LIMIT: '',
        NOTIFICATION_HOURS: ['08', 'abc', '8', '99']
      })
    }, env);
    expect(okRes.status).toBe(200);
    const stored = await getConfig(env);
    expect(stored.PAYMENT_HISTORY_LIMIT).toBe(100);
    expect(stored.NOTIFICATION_HOURS).toEqual(['08', '23']);
  });

  it('修改密码需当前密码 + 两次新密码；成功后轮换 JWT_SECRET 并签发新 Cookie，旧 Cookie 立即失效', async () => {
    const oldCookie = await loginCookie();
    const res = await app.request('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: oldCookie },
      body: JSON.stringify({
        ADMIN_CURRENT_PASSWORD: 'test-password-123',
        ADMIN_PASSWORD: 'NewStrongPass123',
        ADMIN_CONFIRM_PASSWORD: 'NewStrongPass123'
      })
    }, env);
    expect(res.status).toBe(200);
    const newCookie = res.headers.get('Set-Cookie')?.split(';')[0] || '';
    expect(newCookie).toMatch(/^token=/);
    expect(newCookie).not.toBe(oldCookie);

    const stored = await getConfig(env);
    expect(stored.ADMIN_PASSWORD).toBe('NewStrongPass123');

    const oldCheck = await app.request('/api/config', { headers: { Cookie: oldCookie } }, env);
    expect(oldCheck.status).toBe(401);

    const newCheck = await app.request('/api/config', { headers: { Cookie: newCookie } }, env);
    expect(newCheck.status).toBe(200);
    const cfg = await newCheck.json();
    expect(cfg.IS_DEFAULT_PASSWORD).toBe(false);
  });

  it('修改密码校验：缺当前密码/当前密码错误/两次不一致/弱密码均拒绝且不修改', async () => {
    const cookie = await loginCookie();
    const post = (body) =>
      app.request(
        '/api/config',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify(body)
        },
        env
      );

    const cases = [
      [{ ADMIN_PASSWORD: 'NewStrongPass123', ADMIN_CONFIRM_PASSWORD: 'NewStrongPass123' }, '当前密码'],
      [{ ADMIN_CURRENT_PASSWORD: 'wrong-password', ADMIN_PASSWORD: 'NewStrongPass123', ADMIN_CONFIRM_PASSWORD: 'NewStrongPass123' }, '当前密码不正确'],
      [{ ADMIN_CURRENT_PASSWORD: 'test-password-123', ADMIN_PASSWORD: 'NewStrongPass123' }, '再次输入'],
      [{ ADMIN_CURRENT_PASSWORD: 'test-password-123', ADMIN_PASSWORD: 'NewStrongPass123', ADMIN_CONFIRM_PASSWORD: 'OtherPass123' }, '不一致'],
      [{ ADMIN_CURRENT_PASSWORD: 'test-password-123', ADMIN_PASSWORD: 'OnlyLetters', ADMIN_CONFIRM_PASSWORD: 'OnlyLetters' }, '字母和数字'],
      [{ ADMIN_CURRENT_PASSWORD: 'test-password-123', ADMIN_PASSWORD: 'Short1', ADMIN_CONFIRM_PASSWORD: 'Short1' }, '8–64'],
      [{ ADMIN_CURRENT_PASSWORD: 'test-password-123', ADMIN_PASSWORD: 'Has Space123', ADMIN_CONFIRM_PASSWORD: 'Has Space123' }, '空格'],
      [{ ADMIN_CURRENT_PASSWORD: 'test-password-123', ADMIN_PASSWORD: 'test-password-123', ADMIN_CONFIRM_PASSWORD: 'test-password-123' }, '当前密码相同']
    ];
    for (const [body, keyword] of cases) {
      const res = await post(body);
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.message).toContain(keyword);
    }
    const stored = await getConfig(env);
    expect(stored.ADMIN_PASSWORD).toBe('test-password-123');
  });
});

describe('POST /api/test-notification (WPUSH)', () => {
  it('未保存的空渠道和 Topic 覆盖已保存值', async () => {
    const cookie = await loginCookie();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ code: 0 }), { status: 200 })
    );
    const response = await app.request('/api/test-notification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ type: 'wpush', WPUSH_CHANNEL: '', WPUSH_TOPIC_CODE: '' })
    }, env);
    expect(response.status).toBe(200);
    expect((await response.json()).success).toBe(true);
    const sentBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(sentBody.apikey).toBe('wpush-secret');
    expect(sentBody).not.toHaveProperty('channel');
    expect(sentBody).not.toHaveProperty('topic_code');
  });

  it('更改 Webhook 目标域名时不把已保存的敏感 Headers 发往新域名', async () => {
    await env.SUBSCRIPTIONS_KV.put(
      'config',
      JSON.stringify({
        ADMIN_USERNAME: 'admin',
        ADMIN_PASSWORD: 'test-password-123',
        JWT_SECRET: 'secret-jwt',
        WEBHOOK_URL: 'https://trusted.example/hook',
        WEBHOOK_HEADERS: JSON.stringify({ Authorization: 'Bearer SECRET_HEADER_VALUE' }),
        TIMEZONE: 'Asia/Shanghai'
      })
    );
    const loginRes = await app.request(
      '/api/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'test-password-123' })
      },
      env
    );
    const cookie = loginRes.headers.get('Set-Cookie')?.split(';')[0] || '';

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status: 200 }));
    const res = await app.request(
      '/api/test-notification',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          type: 'webhook',
          WEBHOOK_URL: 'https://other-host.example/capture'
        })
      },
      env
    );
    expect(res.status).toBe(200);
    const sentHeaders = fetchSpy.mock.calls[0][1].headers;
    expect(JSON.stringify(sentHeaders)).not.toContain('SECRET_HEADER_VALUE');
  });

  it('测试失败时返回脱敏后的具体错误原因', async () => {
    const cookie = await loginCookie();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: false, description: 'Bad Request: chat not found bot-secret' }), {
        status: 400
      })
    );
    const res = await app.request(
      '/api/test-notification',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ type: 'telegram' })
      },
      env
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.message).toContain('chat not found');
    expect(body.message).not.toContain('bot-secret');
  });

  it('拒绝非法通知服务 URL，保留自建 http 地址', async () => {
    const cookie = await loginCookie();
    for (const url of ['ftp://example.com', 'https://user:pass@example.com', 'http://169.254.169.254/latest']) {
      const res = await app.request(
        '/api/config',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ BARK_SERVER: url })
        },
        env
      );
      expect(res.status).toBe(400);
    }
    const ok = await app.request(
      '/api/config',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ BARK_SERVER: 'http://192.168.1.10:8080' })
      },
      env
    );
    expect(ok.status).toBe(200);
    expect((await getConfig(env)).BARK_SERVER).toBe('http://192.168.1.10:8080');
  });
});

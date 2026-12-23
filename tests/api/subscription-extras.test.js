// @ts-check
/**
 * 订阅扩展字段（管理/取消链接、提醒暂停）创建与更新测试
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
// @ts-ignore
import { env } from 'cloudflare:test';
import app from '../../src/app.js';
import * as subRepo from '../../src/data/subscriptions.repo.js';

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
      JWT_SECRET: 'sub-extras-secret',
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

beforeEach(async () => {
  await clearKv();
  vi.stubGlobal('fetch', async () => ({ ok: false, status: 500 }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('订阅扩展字段', () => {
  it('创建时保留合法 http(s) 链接、清洗危险协议，日期型暂停时间按本地当天结束换算', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T04:00:00.000Z'));
    const cookie = await loginCookie();

    const res = await app.request(
      '/api/subscriptions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          name: '扩展订阅',
          expiryDate: '2027-01-15',
          periodValue: 1,
          periodUnit: 'month',
          manageUrl: 'https://example.com/manage',
          cancelUrl: 'javascript:alert(1)',
          reminderMutedUntil: '2027-01-05'
        })
      },
      env
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    const sub = body.subscription;
    expect(sub.manageUrl).toBe('https://example.com/manage');
    expect(sub.cancelUrl).toBe('');
    // 2027-01-05 北京时间当天结束 = 2027-01-06 00:00 CST = 2027-01-05T16:00:00Z
    expect(sub.reminderMutedUntil).toBe('2027-01-05T16:00:00.000Z');

    // 更新：传入空串清空，省略字段保留
    const putRes = await app.request(
      `/api/subscriptions/${sub.id}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          name: '扩展订阅改名',
          expiryDate: '2027-01-15',
          periodValue: 1,
          periodUnit: 'month',
          cancelUrl: 'https://example.com/cancel',
          reminderMutedUntil: ''
        })
      },
      env
    );
    expect(putRes.status).toBe(200);
    const putBody = await putRes.json();
    expect(putBody.subscription.manageUrl).toBe('https://example.com/manage');
    expect(putBody.subscription.cancelUrl).toBe('https://example.com/cancel');
    expect(putBody.subscription.reminderMutedUntil).toBeNull();

    const stored = await subRepo.getById(env, sub.id);
    expect(stored.cancelUrl).toBe('https://example.com/cancel');
    expect(stored.reminderMutedUntil).toBeNull();
  });
});

// @ts-check
/**
 * 旧备份格式（substracker-backup）兼容导入测试
 */
import { describe, it, expect, beforeEach } from 'vitest';
// @ts-ignore
import { env } from 'cloudflare:test';
import app from '../../src/app.js';
import * as subRepo from '../../src/data/subscriptions.repo.js';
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
      JWT_SECRET: 'legacy-test-secret'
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

describe('备份格式兼容', () => {
  it('导出使用新格式标识 subrenew-backup 与新文件名', async () => {
    const cookie = await loginCookie();
    const res = await app.request('/api/backup', { headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Disposition')).toContain('subrenew-backup-');
    const backup = await res.json();
    expect(backup.format).toBe('subrenew-backup');
  });

  it('仍可导入旧版 substracker-backup 备份', async () => {
    const cookie = await loginCookie();
    const res = await app.request(
      '/api/restore',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          mode: 'merge',
          backup: {
            format: 'substracker-backup',
            version: 1,
            config: { TIMEZONE: 'Asia/Tokyo' },
            subscriptions: [
              { id: 'legacy-1', name: '旧备份订阅', expiryDate: '2030-01-01T00:00:00.000Z', isActive: true }
            ],
            reminderRules: {}
          }
        })
      },
      env
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    const all = await subRepo.listAll(env);
    expect(all.some((s) => s.id === 'legacy-1')).toBe(true);
    const cfg = await getConfig(env);
    expect(cfg.TIMEZONE).toBe('Asia/Tokyo');
  });
});

describe('备份恢复与导出的安全清洗', () => {
  it('恢复时清洗订阅 manageUrl/cancelUrl，并忽略非法/危险配置 URL', async () => {
    const cookie = await loginCookie();
    const res = await app.request(
      '/api/restore',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          mode: 'merge',
          includeSecrets: true,
          backup: {
            format: 'subrenew-backup',
            version: 1,
            config: {
              WEBHOOK_URL: 'http://169.254.169.254/latest/meta-data',
              GOTIFY_SERVER_URL: 'https://user:pass@gotify.example/',
              NTFY_SERVER: 'ftp://bad.example',
              WEBSITE: 'not-allowed-key'
            },
            subscriptions: [
              {
                id: 'unsafe-link',
                name: '危险链接订阅',
                expiryDate: '2030-01-01T00:00:00.000Z',
                isActive: true,
                manageUrl: 'javascript:alert(1)',
                cancelUrl: 'https://example.com/cancel'
              }
            ],
            reminderRules: {}
          }
        })
      },
      env
    );
    expect(res.status).toBe(200);
    const sub = await subRepo.getById(env, 'unsafe-link');
    expect(sub.manageUrl).toBe('');
    expect(sub.cancelUrl).toBe('https://example.com/cancel');
    const cfg = await getConfig(env);
    expect(cfg.WEBHOOK_URL).toBe('');
    expect(cfg.GOTIFY_SERVER_URL).toBe('');
    expect(cfg.NTFY_SERVER).not.toBe('ftp://bad.example');
  });

  it('默认导出会剥离 GOTIFY_SERVER_URL / NTFY_SERVER 中的凭据与查询密钥', async () => {
    const cookie = await loginCookie();
    await env.SUBSCRIPTIONS_KV.put(
      'config',
      JSON.stringify({
        ADMIN_USERNAME: 'admin',
        ADMIN_PASSWORD: 'test-password-123',
        JWT_SECRET: 'legacy-test-secret',
        GOTIFY_SERVER_URL: 'https://gotify.example/?token=gotify-secret#frag',
        NTFY_SERVER: 'https://user:pass@ntfy.example/'
      })
    );
    const res = await app.request('/api/backup?includeSecrets=0', { headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('gotify-secret');
    expect(text).not.toContain('user:pass');
    expect(text).not.toContain('#frag');
  });
});

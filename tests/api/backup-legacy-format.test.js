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

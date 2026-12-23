// @ts-check
/**
 * 导出（CSV / ICS）与 CSV 导入接口测试
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
// @ts-ignore
import { env } from 'cloudflare:test';
import app from '../../src/app.js';
import * as subRepo from '../../src/data/subscriptions.repo.js';
import * as remindersRepo from '../../src/data/reminders.repo.js';

async function clearKv() {
  const list = await env.SUBSCRIPTIONS_KV.list();
  await Promise.all(list.keys.map((k) => env.SUBSCRIPTIONS_KV.delete(k.name)));
}

async function loginCookie(extraConfig = {}) {
  await env.SUBSCRIPTIONS_KV.put(
    'config',
    JSON.stringify({
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: 'test-password-123',
      JWT_SECRET: 'export-test-secret',
      TIMEZONE: 'Asia/Shanghai',
      ...extraConfig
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

describe('GET /api/export.csv', () => {
  it('未登录返回 401', async () => {
    const res = await app.request('/api/export.csv', {}, env);
    expect(res.status).toBe(401);
  });

  it('导出带 BOM 的 CSV，包含完整列并正确转义引号/逗号与公式前缀', async () => {
    const cookie = await loginCookie();
    await subRepo.save(env, {
      id: 'sub-csv-1',
      name: '=SUM(A1)',
      customType: '影音',
      category: '娱乐',
      periodValue: 1,
      periodUnit: 'month',
      amount: 25.5,
      currency: 'CNY',
      startDate: '2026-11-01T16:00:00.000Z',
      expiryDate: '2026-12-31T16:00:00.000Z',
      autoRenew: true,
      isActive: true,
      useLunar: false,
      notes: '含逗号, 与"引号"',
      manageUrl: 'https://example.com/manage',
      cancelUrl: 'https://example.com/cancel',
      reminderMutedUntil: '2027-01-05T16:00:00.000Z'
    });
    await subRepo.save(env, {
      id: 'sub-csv-2',
      name: '普通订阅',
      expiryDate: '2027-02-01T00:00:00.000Z',
      autoRenew: false,
      isActive: false,
      currency: 'USD',
      amount: 9.99
    });

    const res = await app.request('/api/export.csv', { headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/csv');
    expect(res.headers.get('Content-Disposition')).toContain('subrenew-subscriptions-');
    const text = await res.text();
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean);
    expect(lines[0]).toBe('名称,类型,分类,计费周期,金额,货币,开始日期,到期日期,自动续订,启用,农历,备注,管理链接,取消链接,提醒暂停至');
    expect(lines[1]).toContain("'=SUM(A1)");
    expect(lines[1]).toContain('1月');
    expect(lines[1]).toContain('"含逗号, 与""引号"""');
    expect(lines[1]).toContain('2027-01-01'); // 北京 2027-01-01 到期
    expect(lines[1]).toContain('2027-01-06'); // 暂停至北京 2027-01-06
    expect(lines[2]).toContain('普通订阅');
    expect(lines[2]).toContain('否,否,否');
    expect(lines[2]).toContain('USD');
  });
});

describe('GET /api/calendar.ics', () => {
  it('未登录返回 401', async () => {
    const res = await app.request('/api/calendar.ics', {}, env);
    expect(res.status).toBe(401);
  });

  it('仅导出启用中的订阅并正确转义与设置日期', async () => {
    const cookie = await loginCookie();
    await subRepo.save(env, {
      id: 'ics-1',
      name: '视频, 会员',
      isActive: true,
      expiryDate: '2026-12-31T16:00:00.000Z', // 北京 2027-01-01
      amount: 25,
      currency: 'CNY',
      category: '娱乐',
      notes: '备注;分号',
      manageUrl: 'https://example.com/manage'
    });
    await subRepo.save(env, {
      id: 'ics-2',
      name: '已停用',
      isActive: false,
      expiryDate: '2027-01-15T16:00:00.000Z'
    });

    const res = await app.request('/api/calendar.ics', { headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/calendar');
    expect(res.headers.get('Content-Disposition')).toContain('subrenew-calendar-');
    const text = await res.text();
    expect(text).toContain('PRODID:-//SubRenew//Subscription Calendar//ZH');
    expect(text).toContain('BEGIN:VCALENDAR');
    expect(text).toContain('END:VCALENDAR');
    expect(text).toContain('BEGIN:VEVENT');
    expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(text).toContain('UID:ics-1@substracker');
    expect(text).toContain('DTSTART;VALUE=DATE:20270101');
    expect(text).toContain('DTEND;VALUE=DATE:20270102');
    expect(text).toContain('SUMMARY:订阅到期：视频\\, 会员');
    expect(text).toContain('备注\\;分号');
    expect(text).not.toContain('已停用');
    expect(text).not.toContain('ics-2@substracker');
  });
});

describe('POST /api/import-csv', () => {
  it('未登录返回 401', async () => {
    const res = await app.request('/api/import-csv', { method: 'POST', body: '{}' }, env);
    expect(res.status).toBe(401);
  });

  it('缺少表头返回 400', async () => {
    const cookie = await loginCookie();
    const res = await app.request(
      '/api/import-csv',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ csv: '名称,金额\nA,1' })
      },
      env
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain('到期日期');
  });

  it('导入 CSV 行、保留可选字段、跳过重复并分批返回 nextOffset', async () => {
    const cookie = await loginCookie();
    await subRepo.save(env, {
      id: 'existing-1',
      name: '已有订阅',
      expiryDate: '2030-06-01T16:00:00.000Z', // 北京 2030-06-02
      isActive: true
    });

    const csv = [
      '名称,类型,分类,计费周期,金额,货币,开始日期,到期日期,自动续订,启用,农历,备注,管理链接,取消链接,提醒暂停至',
      '已有订阅,工具,效率,1月,10,CNY,,2030-06-02,是,是,否,重复行,,,',
      '新订阅A,影音,娱乐,3月,45.5,CNY,2026-01-01,2030-07-01,是,是,否,"备注,含逗号",https://example.com/m,javascript:alert(1),2030-06-30',
      ',,,1月,5,CNY,,2030-08-01,是,是,否,缺名称,,,'
    ].join('\r\n');

    const res = await app.request(
      '/api/import-csv',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ csv, offset: 0, limit: 5 })
      },
      env
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.stats.total).toBe(3);
    expect(body.stats.imported).toBe(1);
    expect(body.stats.skipped).toBe(1);
    expect(body.stats.failed).toBe(1);
    expect(body.stats.done).toBe(true);
    expect(body.errors[0].message).toContain('缺少名称');

    const all = await subRepo.listAll(env);
    const created = all.find((s) => s.name === '新订阅A');
    expect(created).toBeTruthy();
    expect(created.periodValue).toBe(3);
    expect(created.periodUnit).toBe('month');
    expect(created.amount).toBe(45.5);
    expect(created.notes).toBe('备注,含逗号');
    expect(created.manageUrl).toBe('https://example.com/m');
    expect(created.cancelUrl).toBe(''); // 非 http/https 被清洗
    expect(created.reminderMutedUntil).toBe('2030-06-30T16:00:00.000Z');
    const rules = await remindersRepo.listForSubscription(env, created.id);
    expect(rules).toHaveLength(4);

    // 再次导入同一文件 → 全部跳过重复
    const res2 = await app.request(
      '/api/import-csv',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ csv, offset: 0, limit: 5 })
      },
      env
    );
    const body2 = await res2.json();
    expect(body2.stats.imported).toBe(0);
    expect(body2.stats.skipped).toBe(2);
  });

  it('按 offset/limit 分批处理', async () => {
    const cookie = await loginCookie();
    const header = '名称,到期日期';
    const rows = Array.from({ length: 7 }, (_, i) => `分批订阅${i + 1},2030-09-0${i + 1}`);
    const csv = [header, ...rows].join('\n');

    let offset = 0;
    let totalImported = 0;
    let done = false;
    for (let i = 0; i < 5 && !done; i++) {
      const res = await app.request(
        '/api/import-csv',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ csv, offset, limit: 5 })
        },
        env
      );
      const body = await res.json();
      expect(body.stats.processed).toBeLessThanOrEqual(5);
      totalImported += body.stats.imported;
      offset = body.stats.nextOffset;
      done = body.stats.done;
    }
    expect(done).toBe(true);
    expect(totalImported).toBe(7);
    const all = await subRepo.listAll(env);
    expect(all).toHaveLength(7);
  });
});

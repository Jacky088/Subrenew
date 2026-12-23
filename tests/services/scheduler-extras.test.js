// @ts-check
/**
 * 调度器扩展测试：提醒暂停（snooze）与月度报表（默认关闭、每月去重）
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
// @ts-ignore
import { env } from 'cloudflare:test';

import { checkExpiringSubscriptions } from '../../src/services/scheduler.js';
import * as subRepo from '../../src/data/subscriptions.repo.js';
import * as remindersRepo from '../../src/data/reminders.repo.js';

async function clearKv() {
  const list = await env.SUBSCRIPTIONS_KV.list();
  await Promise.all(list.keys.map((k) => env.SUBSCRIPTIONS_KV.delete(k.name)));
}

async function setConfig(cfg) {
  await env.SUBSCRIPTIONS_KV.put('config', JSON.stringify(cfg));
}

async function seedRatesCache() {
  await env.SUBSCRIPTIONS_KV.put(
    'SYSTEM_EXCHANGE_RATES_V2',
    JSON.stringify({ ts: Date.now(), rates: { CNY: 1, USD: 0.14 } })
  );
}

function mockTelegramOk() {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  );
}

beforeEach(async () => {
  await clearKv();
  vi.useRealTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('提醒暂停（reminderMutedUntil）', () => {
  const baseConfig = {
    JWT_SECRET: 's',
    TIMEZONE: 'Asia/Shanghai',
    NOTIFICATION_HOURS: [],
    ENABLED_NOTIFIERS: ['telegram'],
    TG_BOT_TOKEN: 'B',
    TG_CHAT_ID: 'C'
  };

  async function seedSub(mutedUntil) {
    await subRepo.save(env, {
      id: 's-muted',
      name: '暂停测试',
      isActive: true,
      autoRenew: false,
      expiryDate: '2026-05-31T03:00:00.000Z', // 距 2026-05-24 7 天
      reminderUnit: 'day',
      reminderValue: 7,
      reminderMutedUntil: mutedUntil
    });
    await remindersRepo.replaceForSubscription(env, 's-muted', [
      remindersRepo.normalizeRule({ type: 'before_expiry', value: 7, unit: 'days' })
    ]);
  }

  it('暂停截止时间未到时跳过提醒（不命中、不发送）', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-24T00:00:00.000Z'));
    await setConfig(baseConfig);
    await seedSub('2026-05-30T00:00:00.000Z');
    const fetchSpy = mockTelegramOk();

    const log = await checkExpiringSubscriptions(env);
    expect(log.matchedCount).toBe(0);
    expect(log.sentCount).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('暂停已过期后恢复正常提醒', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-24T00:00:00.000Z'));
    await setConfig(baseConfig);
    await seedSub('2026-05-20T00:00:00.000Z');
    const fetchSpy = mockTelegramOk();

    const log = await checkExpiringSubscriptions(env);
    expect(log.matchedCount).toBe(1);
    expect(log.sentCount).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe('月度报表通知', () => {
  const baseConfig = {
    JWT_SECRET: 's',
    TIMEZONE: 'Asia/Shanghai',
    NOTIFICATION_HOURS: [],
    ENABLED_NOTIFIERS: ['telegram'],
    TG_BOT_TOKEN: 'B',
    TG_CHAT_ID: 'C'
  };

  it('默认关闭时不发送月度报表', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z')); // 北京 6/1 08:00
    await setConfig(baseConfig); // 未开启 ENABLE_MONTHLY_REPORT
    await seedRatesCache();
    await subRepo.save(env, {
      id: 's-far',
      name: '远期订阅',
      isActive: true,
      autoRenew: false,
      expiryDate: '2026-12-31T16:00:00.000Z',
      amount: 10,
      currency: 'CNY'
    });
    const fetchSpy = mockTelegramOk();

    await checkExpiringSubscriptions(env);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await env.SUBSCRIPTIONS_KV.get('monthly_report:2026-06')).toBeNull();
  });

  it('开启后每月 1 日首次通知时段发送一次，同日重复执行被去重', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z')); // 北京 6/1 08:00
    await setConfig({ ...baseConfig, ENABLE_MONTHLY_REPORT: true });
    await seedRatesCache();
    await subRepo.save(env, {
      id: 's-far',
      name: '远期订阅',
      isActive: true,
      autoRenew: false,
      expiryDate: '2026-12-31T16:00:00.000Z',
      amount: 10,
      currency: 'CNY'
    });
    const fetchSpy = mockTelegramOk();

    await checkExpiringSubscriptions(env);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(await env.SUBSCRIPTIONS_KV.get('monthly_report:2026-06')).toBeTruthy();
    const reportBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(reportBody.text).toContain('月度订阅报表');
    expect(reportBody.text).toContain('订阅情况：活跃 1 个 / 共 1 个');
    expect(reportBody.text).toContain('发送时间：2026\\-06\\-01 08:00');
    expect(reportBody.text).toContain('当前时区：中国标准时间 \\(UTC\\+8\\)');
    expect(reportBody.text).not.toContain('##');

    // 同一天稍后时段再次执行：不重复发送
    vi.setSystemTime(new Date('2026-06-01T01:00:00.000Z'));
    await checkExpiringSubscriptions(env);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('非每月 1 日不发送月度报表', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-02T00:00:00.000Z'));
    await setConfig({ ...baseConfig, ENABLE_MONTHLY_REPORT: true });
    await seedRatesCache();
    await subRepo.save(env, {
      id: 's-far',
      name: '远期订阅',
      isActive: true,
      autoRenew: false,
      expiryDate: '2026-12-31T16:00:00.000Z'
    });
    const fetchSpy = mockTelegramOk();
    await checkExpiringSubscriptions(env);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

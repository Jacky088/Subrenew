// @ts-check
/**
 * 额度优化回归测试：提醒规则索引缓存、调度日志最近缓存、农历转换性能
 */
import { describe, it, expect, beforeEach } from 'vitest';
// @ts-ignore
import { env } from 'cloudflare:test';

import * as remindersRepo from '../../src/data/reminders.repo.js';
import { writeLog, getRecent } from '../../src/data/scheduler-logs.repo.js';
import { lunarCalendar, lunarBiz } from '../../src/core/lunar.js';

async function clearKv() {
  const list = await env.SUBSCRIPTIONS_KV.list();
  await Promise.all(list.keys.map((k) => env.SUBSCRIPTIONS_KV.delete(k.name)));
}

beforeEach(clearKv);

describe('reminders 规则索引缓存 reminder_rules_map', () => {
  it('replaceForSubscription 同时维护索引缓存，listAllForSubscriptions 一次读取返回全部规则', async () => {
    await remindersRepo.replaceForSubscription(env, 's1', [
      { type: 'before_expiry', value: 7, unit: 'days' }
    ]);
    await remindersRepo.replaceForSubscription(env, 's2', []);

    const mapRaw = await env.SUBSCRIPTIONS_KV.get('reminder_rules_map');
    expect(mapRaw).toBeTruthy();
    const map = JSON.parse(mapRaw);
    expect(Object.keys(map).sort()).toEqual(['s1', 's2']);

    const results = await remindersRepo.listAllForSubscriptions(env, ['s1', 's2', 's-missing']);
    expect(results[0]).toHaveLength(1);
    expect(results[0][0].value).toBe(7);
    expect(results[1]).toEqual([]); // 显式静音保持空数组
    expect(results[2]).toBeNull(); // 缺失回退 legacy
  });

  it('缓存缺失时回退逐条读取并回填索引', async () => {
    // 直接写入单条 key 模拟旧版本/缓存丢失
    await env.SUBSCRIPTIONS_KV.put(
      'reminder_rules:legacy-sub',
      JSON.stringify([{ type: 'on_expiry', value: 0, unit: 'days', isEnabled: true }])
    );
    const results = await remindersRepo.listAllForSubscriptions(env, ['legacy-sub']);
    expect(results[0]).toHaveLength(1);
    expect(results[0][0].type).toBe('on_expiry');
    const mapRaw = await env.SUBSCRIPTIONS_KV.get('reminder_rules_map');
    expect(mapRaw).toContain('legacy-sub');
  });

  it('clearManyForSubscriptions 删除规则 key 与索引条目', async () => {
    await remindersRepo.replaceForSubscription(env, 's1', [
      { type: 'before_expiry', value: 3, unit: 'days' }
    ]);
    await remindersRepo.replaceForSubscription(env, 's2', [
      { type: 'before_expiry', value: 1, unit: 'days' }
    ]);
    await remindersRepo.clearManyForSubscriptions(env, ['s1']);
    expect(await env.SUBSCRIPTIONS_KV.get('reminder_rules:s1')).toBeNull();
    const map = JSON.parse(await env.SUBSCRIPTIONS_KV.get('reminder_rules_map'));
    expect(map.s1).toBeUndefined();
    expect(map.s2).toBeTruthy();
  });
});

describe('sched_latest 最近调度日志缓存', () => {
  it('writeLog 维护 sched_latest 缓存，getRecent 优先读取缓存', async () => {
    await writeLog(env, {
      startedAt: '2026-05-24T00:00:00.000Z',
      timezone: 'Asia/Shanghai',
      currentHour: '08',
      status: 'ok',
      sentCount: 1
    });
    const latestRaw = await env.SUBSCRIPTIONS_KV.get('sched_latest');
    expect(latestRaw).toBeTruthy();
    const latest = JSON.parse(latestRaw);
    expect(latest).toHaveLength(1);
    expect(latest[0].startedAt).toBe('2026-05-24T00:00:00.000Z');

    // 删除缓存后 getRecent 回退 list 并回填
    await env.SUBSCRIPTIONS_KV.delete('sched_latest');
    const recent = await getRecent(env, 10);
    expect(recent).toHaveLength(1);
    expect(recent[0].sentCount).toBe(1);
    expect(await env.SUBSCRIPTIONS_KV.get('sched_latest')).toBeTruthy();
  });

  it('多天写入后按时间倒序返回且只保留最近 20 条缓存', async () => {
    for (let i = 0; i < 25; i++) {
      const day = String(i + 1).padStart(2, '0');
      await writeLog(env, {
        startedAt: `2026-05-${day}T00:00:00.000Z`,
        timezone: 'UTC',
        currentHour: '00',
        status: 'ok'
      });
    }
    const latest = JSON.parse(await env.SUBSCRIPTIONS_KV.get('sched_latest'));
    expect(latest).toHaveLength(20);
    expect(latest[0].startedAt).toBe('2026-05-25T00:00:00.000Z');
    const recent = await getRecent(env, 5);
    expect(recent.map((r) => r.startedAt)).toEqual([
      '2026-05-25T00:00:00.000Z',
      '2026-05-24T00:00:00.000Z',
      '2026-05-23T00:00:00.000Z',
      '2026-05-22T00:00:00.000Z',
      '2026-05-21T00:00:00.000Z'
    ]);
  });
});

describe('农历转换性能与边界', () => {
  it('lunar2solar 直接换算快速返回且非法闰月返回 null', () => {
    const lunar = lunarCalendar.solar2lunar(2026, 6, 15);
    expect(lunar).not.toBeNull();
    const t0 = Date.now();
    for (let i = 0; i < 200; i++) {
      expect(lunarBiz.lunar2solar(/** @type {any} */ (lunar))).toEqual({
        year: 2026,
        month: 6,
        day: 15
      });
    }
    expect(Date.now() - t0).toBeLessThan(200);
    expect(lunarBiz.lunar2solar({ year: 2026, month: 4, day: 1, isLeap: true })).toBeNull();
    expect(lunarBiz.lunar2solar({ year: 2026, month: 13, day: 1 })).toBeNull();
    expect(lunarBiz.lunar2solar({ year: 1899, month: 1, day: 1 })).toBeNull();
  });
});

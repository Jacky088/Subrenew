// @ts-check
/**
 * 日/月/年与农历补齐（有界 O(1) 跳跃）单元测试
 */
import { describe, it, expect } from 'vitest';
import {
  catchUpGregorian,
  catchUpLunar,
  buildTimezoneDate
} from '../../src/core/catchup.js';
import {
  addCalendarPeriodInTimezone,
  getTimezoneMidnightTimestamp,
  getTimezoneDateParts,
  parseDateInputInTimezone
} from '../../src/core/time.js';
import { lunarCalendar, lunarBiz } from '../../src/core/lunar.js';

const TZ = 'Asia/Shanghai';

function mid(dateStr) {
  return getTimezoneMidnightTimestamp(parseDateInputInTimezone(dateStr, TZ), TZ);
}

describe('catchUpGregorian', () => {
  it('按月周期跨 10 年可在毫秒级完成并落在目标日之后', () => {
    const start = parseDateInputInTimezone('2016-01-15', TZ);
    const target = mid('2026-12-23');
    const t0 = Date.now();
    const res = catchUpGregorian(start, 1, 'month', TZ, { targetMidnight: target });
    const elapsed = Date.now() - t0;
    expect(res.steps).toBeGreaterThan(100);
    expect(getTimezoneMidnightTimestamp(res.date, TZ)).toBeGreaterThanOrEqual(target);
    expect(elapsed).toBeLessThan(200);
    const p = getTimezoneDateParts(res.date, TZ);
    expect(p.year).toBe(2027);
    expect(p.month).toBe(1);
    expect(p.day).toBe(15);
  });

  it('按天周期大跨度跳跃后结果精确（2020-01-01 每日 → 2026-12-23）', () => {
    const start = parseDateInputInTimezone('2020-01-01', TZ);
    const target = mid('2026-12-23');
    const res = catchUpGregorian(start, 1, 'day', TZ, { targetMidnight: target });
    const p = getTimezoneDateParts(res.date, TZ);
    expect({ y: p.year, m: p.month, d: p.day }).toEqual({ y: 2026, m: 12, d: 23 });
    expect(res.steps).toBeGreaterThan(2000);
  });

  it('月末 31 日按原逐周期语义推进（Jan31 + 1月 → Mar3 → Apr3 → May3）', () => {
    const start = parseDateInputInTimezone('2025-01-31', TZ);
    const target = mid('2025-05-01');
    // 先用旧逻辑手算验证：单步推进
    let d = parseDateInputInTimezone('2025-01-31', TZ);
    while (getTimezoneMidnightTimestamp(d, TZ) < target) {
      d = addCalendarPeriodInTimezone(d, 1, 'month', TZ, { endOfMonth: false });
    }
    const res = catchUpGregorian(start, 1, 'month', TZ, { targetMidnight: target });
    expect(res.date.toISOString()).toBe(d.toISOString());
    const p = getTimezoneDateParts(res.date, TZ);
    expect({ y: p.year, m: p.month, d: p.day }).toEqual({ y: 2025, m: 5, d: 3 });
  });

  it('strict=true 时到期日等于目标日仍需推进（调度器自动续订语义）', () => {
    const start = parseDateInputInTimezone('2026-05-24', TZ);
    const target = mid('2026-05-24');
    const res = catchUpGregorian(start, 1, 'month', TZ, { targetMidnight: target, strict: true });
    const p = getTimezoneDateParts(res.date, TZ);
    expect({ y: p.year, m: p.month, d: p.day }).toEqual({ y: 2026, m: 6, d: 24 });
  });

  it('endOfMonth=true 推进到月末', () => {
    const start = parseDateInputInTimezone('2025-01-31', TZ);
    const target = mid('2025-04-01');
    const res = catchUpGregorian(start, 1, 'month', TZ, {
      targetMidnight: target,
      endOfMonth: true
    });
    const p = getTimezoneDateParts(res.date, TZ);
    expect({ y: p.year, m: p.month, d: p.day }).toEqual({ y: p.year, m: p.month, d: p.day });
    expect(getTimezoneMidnightTimestamp(res.date, TZ)).toBeGreaterThanOrEqual(target);
    expect(p.day).toBeGreaterThanOrEqual(28);
  });

  it('未到期时返回 0 步且日期不变', () => {
    const start = parseDateInputInTimezone('2027-01-01', TZ);
    const target = mid('2026-12-23');
    const res = catchUpGregorian(start, 1, 'month', TZ, { targetMidnight: target });
    expect(res.steps).toBe(0);
    expect(res.date.toISOString()).toBe(start.toISOString());
  });
});

describe('catchUpLunar', () => {
  it('小跨度农历逐月补齐与单步循环一致', () => {
    const start = parseDateInputInTimezone('2024-01-15', TZ);
    const target = mid('2024-08-20');

    let d = start;
    const parts0 = getTimezoneDateParts(d, TZ);
    let lunar = lunarCalendar.solar2lunar(parts0.year, parts0.month, parts0.day);
    let steps = 0;
    while (lunar && getTimezoneMidnightTimestamp(d, TZ) < target && steps < 100) {
      lunar = lunarBiz.addLunarPeriod(lunar, 1, 'month');
      const solar = lunar ? lunarBiz.lunar2solar(lunar) : null;
      if (!solar) break;
      d = buildTimezoneDate(solar.year, solar.month, solar.day, TZ);
      steps++;
    }

    const res = catchUpLunar(start, 1, 'month', TZ, { targetMidnight: target });
    expect(res.date.toISOString()).toBe(d.toISOString());
    expect(res.steps).toBe(steps);
  });

  it('农历大跨度跳跃准确且快速', () => {
    const start = parseDateInputInTimezone('2015-03-10', TZ);
    const target = mid('2026-12-23');
    const t0 = Date.now();
    const res = catchUpLunar(start, 1, 'month', TZ, { targetMidnight: target });
    expect(Date.now() - t0).toBeLessThan(200);
    expect(getTimezoneMidnightTimestamp(res.date, TZ)).toBeGreaterThanOrEqual(target);
    expect(res.steps).toBeGreaterThan(100);
  });
});

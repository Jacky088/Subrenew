// @ts-check
/**
 * 续订补齐计算（有界 O(1) 跳跃）
 *
 * 旧实现用 while 循环逐周期推进，最坏需遍历 40000 次（周期上限约 100 年），
 * 每次都要做时区/农历换算，容易超出 Workers 免费版单次 10ms CPU 预算。
 *
 * 新实现：
 * 1. 先按原语义做少量单步推进（≤12 步），保证月末溢出、农历闰月等边界与旧行为一致；
 * 2. 仍未追平时用「年/月/日差」估算可跳跃的周期数，一次推进大量周期（保守少跳 1~2 个周期）；
 * 3. 最后做有限次单步修正（≤80 步），全程不出现长循环。
 */

import {
  MS_PER_DAY,
  getTimezoneDateParts,
  getTimestampForTimezoneParts,
  getTimezoneMidnightTimestamp,
  addCalendarPeriodInTimezone
} from './time.js';
import { lunarCalendar, lunarBiz } from './lunar.js';

const MAX_SINGLE_STEPS_BEFORE_JUMP = 12;
const MAX_CORRECTION_STEPS = 80;
export const DEFAULT_MAX_CATCHUP_PERIODS = 40000;

/**
 * @typedef {Object} CatchUpOptions
 * @property {number} targetMidnight 目标日期的时区零点时间戳
 * @property {boolean} [strict] true: 必须严格晚于目标零点（调度器自动续订）；false: 达到或晚于即可（创建/更新补齐）
 * @property {boolean} [endOfMonth] 公历 month 单位是否落到月末
 * @property {number} [maxPeriods] 最多推进周期数
 */

/**
 * 在指定时区构造本地零点日期。
 *
 * @param {number} year
 * @param {number} month
 * @param {number} day
 * @param {string} timezone
 * @returns {Date}
 */
export function buildTimezoneDate(year, month, day, timezone) {
  const ts = getTimestampForTimezoneParts(
    { year, month, day, hour: 0, minute: 0, second: 0 },
    timezone
  );
  return new Date(ts);
}

/**
 * 公历周期补齐：从 expiryDate 按 periodValue/periodUnit 推进到满足条件为止。
 *
 * @param {Date | string} expiryDate
 * @param {number} periodValue
 * @param {'day'|'month'|'year'} periodUnit
 * @param {string} timezone
 * @param {CatchUpOptions} options
 * @returns {{ date: Date, steps: number }}
 */
export function catchUpGregorian(expiryDate, periodValue, periodUnit, timezone, options) {
  const { targetMidnight, strict = false, endOfMonth = false } = options;
  const maxPeriods = Math.max(1, Number(options.maxPeriods) || DEFAULT_MAX_CATCHUP_PERIODS);
  let current = expiryDate instanceof Date ? expiryDate : new Date(expiryDate);
  if (Number.isNaN(current.getTime())) return { date: current, steps: 0 };
  const value = Math.max(1, Math.floor(Number(periodValue) || 1));

  /** @param {Date} date */
  const reached = (date) => {
    const mid = getTimezoneMidnightTimestamp(date, timezone);
    return strict ? mid > targetMidnight : mid >= targetMidnight;
  };

  let steps = 0;
  /** @returns {boolean} */
  const stepOnce = () => {
    const prevMid = getTimezoneMidnightTimestamp(current, timezone);
    const next = addCalendarPeriodInTimezone(current, value, periodUnit, timezone, { endOfMonth });
    const nextMid = getTimezoneMidnightTimestamp(next, timezone);
    if (Number.isNaN(nextMid) || nextMid <= prevMid) return false;
    current = next;
    steps++;
    return true;
  };

  while (!reached(current) && steps < MAX_SINGLE_STEPS_BEFORE_JUMP && steps < maxPeriods) {
    if (!stepOnce()) break;
  }
  if (reached(current) || steps >= maxPeriods) return { date: current, steps };

  const curMid = getTimezoneMidnightTimestamp(current, timezone);
  const diffDays = (targetMidnight - curMid) / MS_PER_DAY;
  const curParts = getTimezoneDateParts(current, timezone);
  const targetParts = getTimezoneDateParts(new Date(targetMidnight), timezone);

  let estimate = 1;
  if (periodUnit === 'day') {
    estimate = Math.floor(diffDays / value);
  } else if (periodUnit === 'month') {
    const monthsDiff = (targetParts.year - curParts.year) * 12 + (targetParts.month - curParts.month);
    estimate = Math.floor(monthsDiff / value);
  } else {
    estimate = Math.floor((targetParts.year - curParts.year) / value);
  }

  // 保守少跳一点，剩余由有限次单步修正补齐
  const jumpPeriods = Math.min(Math.max(1, estimate - 1), maxPeriods - steps);
  if (estimate > 1 && jumpPeriods >= 1) {
    const jumped = addCalendarPeriodInTimezone(
      current,
      value * jumpPeriods,
      periodUnit,
      timezone,
      { endOfMonth }
    );
    const jumpedMid = getTimezoneMidnightTimestamp(jumped, timezone);
    if (!Number.isNaN(jumpedMid) && jumpedMid > curMid) {
      current = jumped;
      steps += jumpPeriods;
    }
  }

  let guard = 0;
  while (!reached(current) && steps < maxPeriods && guard < MAX_CORRECTION_STEPS) {
    if (!stepOnce()) break;
    guard++;
  }

  return { date: current, steps };
}

/**
 * 农历周期补齐：从 expiryDate 起按农历周期推进到满足条件为止。
 *
 * @param {Date | string} expiryDate
 * @param {number} periodValue
 * @param {'day'|'month'|'year'} periodUnit
 * @param {string} timezone
 * @param {CatchUpOptions} options
 * @returns {{ date: Date, lunar: any | null, steps: number }}
 */
export function catchUpLunar(expiryDate, periodValue, periodUnit, timezone, options) {
  const { targetMidnight, strict = false } = options;
  const maxPeriods = Math.max(1, Number(options.maxPeriods) || DEFAULT_MAX_CATCHUP_PERIODS);
  let current = expiryDate instanceof Date ? expiryDate : new Date(expiryDate);
  if (Number.isNaN(current.getTime())) return { date: current, lunar: null, steps: 0 };
  const value = Math.max(1, Math.floor(Number(periodValue) || 1));

  const parts = getTimezoneDateParts(current, timezone);
  /** @type {any} */
  let lunar = lunarCalendar.solar2lunar(parts.year, parts.month, parts.day);
  if (!lunar) return { date: current, lunar: null, steps: 0 };

  /** @param {Date} date */
  const reached = (date) => {
    const mid = getTimezoneMidnightTimestamp(date, timezone);
    return strict ? mid > targetMidnight : mid >= targetMidnight;
  };

  let steps = 0;
  /** @returns {boolean} */
  const stepOnce = () => {
    const prevMid = getTimezoneMidnightTimestamp(current, timezone);
    const nextLunar = lunarBiz.addLunarPeriod(lunar, value, periodUnit);
    const solar = nextLunar ? lunarBiz.lunar2solar(nextLunar) : null;
    if (!solar) return false;
    const nextDate = buildTimezoneDate(solar.year, solar.month, solar.day, timezone);
    const nextMid = getTimezoneMidnightTimestamp(nextDate, timezone);
    if (Number.isNaN(nextMid) || nextMid <= prevMid) return false;
    lunar = nextLunar;
    current = nextDate;
    steps++;
    return true;
  };

  while (!reached(current) && steps < MAX_SINGLE_STEPS_BEFORE_JUMP && steps < maxPeriods) {
    if (!stepOnce()) break;
  }
  if (reached(current) || steps >= maxPeriods) return { date: current, lunar, steps };

  const curMid = getTimezoneMidnightTimestamp(current, timezone);
  const diffDays = (targetMidnight - curMid) / MS_PER_DAY;
  const curSolarParts = getTimezoneDateParts(current, timezone);
  const targetParts = getTimezoneDateParts(new Date(targetMidnight), timezone);
  let estimate = 1;
  if (periodUnit === 'day') {
    estimate = Math.floor(diffDays / value);
  } else if (periodUnit === 'month') {
    const monthsDiff = (targetParts.year - curSolarParts.year) * 12 + (targetParts.month - curSolarParts.month);
    estimate = Math.floor(monthsDiff / value);
  } else {
    estimate = Math.floor((targetParts.year - curSolarParts.year) / value);
  }

  const jumpPeriods = Math.min(Math.max(1, estimate - 2), maxPeriods - steps);
  if (estimate > 2 && jumpPeriods >= 1) {
    const jumpedLunar = lunarBiz.addLunarPeriod(lunar, value * jumpPeriods, periodUnit);
    const jumpedSolar = jumpedLunar ? lunarBiz.lunar2solar(jumpedLunar) : null;
    if (jumpedSolar) {
      const jumped = buildTimezoneDate(jumpedSolar.year, jumpedSolar.month, jumpedSolar.day, timezone);
      const jumpedMid = getTimezoneMidnightTimestamp(jumped, timezone);
      if (!Number.isNaN(jumpedMid) && jumpedMid > curMid) {
        lunar = jumpedLunar;
        current = jumped;
        steps += jumpPeriods;
      }
    }
  }

  let guard = 0;
  while (!reached(current) && steps < maxPeriods && guard < MAX_CORRECTION_STEPS) {
    if (!stepOnce()) break;
    guard++;
  }

  return { date: current, lunar, steps };
}

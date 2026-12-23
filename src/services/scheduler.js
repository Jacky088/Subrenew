// 注：本文件暂不启用 // @ts-check，因 lunar 库返回类型分支较多，类型清理推迟到后续 Task。
/**
 * 定时任务调度器
 *
 * ── 修复的核心问题（#91 / #52 / #166 根因）─────────────────
 * 旧调度器把"当前 UTC 时刻的小时"当作"用户本地小时"来对比 NOTIFICATION_HOURS，
 * 配合"通知时段语义不一致"的文档表述，造成大量"不响 / 错时响"。
 *
 * 修复：
 * 1. 统一时区基准：通过 getNowInTimezone(config.TIMEZONE) 取用户 TZ 下的 hourString
 *    与 NOTIFICATION_HOURS（按用户 TZ 解释）比对，语义清晰。
 * 2. 多提醒规则：从 reminders.repo 加载每个订阅的规则数组，逐条调
 *    reminder-engine.shouldFire 判断（不再单点 reminderUnit/reminderValue）。
 * 3. 去重粒度细化：dedup key 改为 (subId × ruleId × ymdh-local)，避免一条订阅
 *    多规则相互打架。
 * 4. 结构化日志：每次执行写一条 sched_log；每条通知发送（成功/失败）写 notify_log。
 *
 * 数据流：
 *   Cron tick →
 *     ensureMigrations →
 *     load config + subs + rules →
 *     check window →
 *     for each (sub, rule):
 *       - daysDiff/hoursDiff 用 getDaysBetween（按用户 TZ）算
 *       - 自动续订（针对 sub 整体，仅算一次）
 *       - shouldFire? → dedupe → dispatch.send → notify_log
 *     → sched_log
 *
 */

import { getConfig } from '../data/config.js';
import { trimPaymentHistory } from '../data/subscriptions.js';
import * as subRepo from '../data/subscriptions.repo.js';
import * as remindersRepo from '../data/reminders.repo.js';
import * as schedulerLogsRepo from '../data/scheduler-logs.repo.js';
import { writeLog as writeNotifyLog } from '../data/notification-logs.repo.js';
import {
  MS_PER_HOUR,
  getNowInTimezone,
  getDaysBetween,
  getTimezoneDateParts,
  getTimezoneMidnightTimestamp,
  addCalendarPeriodInTimezone,
  getTimestampForTimezoneParts
} from '../core/time.js';
import { formatNotificationContent } from './notify/reminder.js';
import { NOTIFICATION_TITLES, formatNotifyFooter } from './notify/messages.js';
import { dispatch } from './notify/dispatch.js';
import { shouldFire } from './notify/reminder-engine.js';
import { lunarCalendar, lunarBiz } from '../core/lunar.js';
import { catchUpGregorian, catchUpLunar } from '../core/catchup.js';
import {
  getDynamicRates,
  calculateMonthlyExpense,
  calculateYearlyExpense,
  getExpenseByCategory,
  getUpcomingRenewals
} from '../core/currency.js';

const DEDUPE_TTL_SEC = 60 * 60 * 48; // 48h
const LAST_FIRE_TTL_SEC = 60 * 60 * 24 * 60; // 60 天
const VALID_PERIOD_UNITS = new Set(['day', 'month', 'year']);
const MAX_AUTO_RENEW_PERIODS = 40000;

/**
 * 日级规则（before_expiry/days、on_expiry）按本地日期去重；小时级与 after_expiry 按本地小时。
 * @param {import('../data/reminders.repo.js').ReminderRule} rule
 * @param {{ year: number, month: number, day: number, hourString: string }} nowParts
 */
function buildDedupeBucket(rule, nowParts) {
  const ymd = `${nowParts.year}${String(nowParts.month).padStart(2, '0')}${String(nowParts.day).padStart(2, '0')}`;
  const isDayRule =
    rule.type === 'on_expiry' ||
    (rule.type === 'before_expiry' && rule.unit !== 'hours');
  return isDayRule ? ymd : `${ymd}${nowParts.hourString}`;
}

/**
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string} subId
 * @param {string} ruleId
 */
async function readLastFireAt(env, subId, ruleId) {
  return env.SUBSCRIPTIONS_KV.get(`notify_lastfire:${subId}:${ruleId}`);
}

/**
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string} subId
 * @param {string} ruleId
 * @param {string} iso
 */
async function writeLastFireAt(env, subId, ruleId, iso) {
  await env.SUBSCRIPTIONS_KV.put(`notify_lastfire:${subId}:${ruleId}`, iso, {
    expirationTtl: LAST_FIRE_TTL_SEC
  });
}

/**
 * 月度报表通知（默认关闭）。
 *
 * 仅在配置 ENABLE_MONTHLY_REPORT === true、处于通知时段且为本地每月 1 日时尝试发送；
 * 使用 monthly_report:{YYYY-MM} 去重（写入后 40 天内不再发送，失败不写去重键以便下次重试）。
 * 关闭时不会产生任何额外 KV 读写。
 *
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {any} config
 * @param {any[]} subscriptions
 * @param {any} now
 * @param {string} timezone
 * @param {boolean} inWindow
 */
async function maybeSendMonthlyReport(env, config, subscriptions, now, timezone, inWindow) {
  if (config.ENABLE_MONTHLY_REPORT !== true) return;
  if (!inWindow || now.parts.day !== 1) return;
  const enabledChannels = Array.isArray(config.ENABLED_NOTIFIERS)
    ? [...new Set(config.ENABLED_NOTIFIERS.filter((x) => typeof x === 'string' && x.trim()))]
    : [];
  if (enabledChannels.length === 0) return;

  const ym = `${now.parts.year}-${String(now.parts.month).padStart(2, '0')}`;
  const dedupeKey = `monthly_report:${ym}`;
  const already = await env.SUBSCRIPTIONS_KV.get(dedupeKey);
  if (already) return;

  const rates = await getDynamicRates(env);
  const monthly = calculateMonthlyExpense(subscriptions, timezone, rates);
  const yearly = calculateYearlyExpense(subscriptions, timezone, rates);
  const byCategory = getExpenseByCategory(subscriptions, timezone, rates);
  const upcoming = getUpcomingRenewals(subscriptions, timezone);
  const activeCount = subscriptions.filter((s) => s && s.isActive).length;
  const topCategories = byCategory
    .slice(0, 3)
    .map((c) => `${c.category} ¥${(Number(c.amount) || 0).toFixed(2)}`)
    .join('、');

  const title = `月度订阅报表 - ${ym}`;
  const content = [
    `- 订阅情况：活跃 ${activeCount} 个 / 共 ${subscriptions.length} 个`,
    `- 本月已支付：¥${(Number(monthly.amount) || 0).toFixed(2)}`,
    `- 本年度已支付：¥${(Number(yearly.amount) || 0).toFixed(2)}（月均 ¥${(Number(yearly.monthlyAverage) || 0).toFixed(2)}）`,
    `- 未来 7 天待续费：${upcoming.length} 项`,
    topCategories ? `- 年度分类支出 Top 3：${topCategories}` : '- 年度分类支出 Top 3：暂无',
    '',
    formatNotifyFooter(now.utc, timezone)
  ].join('\n');

  const result = await dispatch(
    { title, content },
    config,
    {
      env,
      subId: 'monthly-report',
      ruleId: `monthly:${ym}`,
      logPrefix: '[月度报表]',
      metadata: { tags: ['月度报表'] }
    }
  );
  if (result.successCount > 0) {
    await env.SUBSCRIPTIONS_KV.put(dedupeKey, new Date().toISOString(), {
      expirationTtl: 40 * 24 * 3600
    });
  }
}

/**
 * 入口：被 Cron 触发的 scheduled() 调用。
 *
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @returns {Promise<import('../data/scheduler-logs.repo.js').SchedulerLogEntry|null>}
 */
export async function checkExpiringSubscriptions(env) {
  const startedAtIso = new Date().toISOString();
  try {
    const config = await getConfig(env);
    const timezone = config.TIMEZONE || 'UTC';
    const now = getNowInTimezone(timezone);

    const normalizedHours = Array.isArray(config.NOTIFICATION_HOURS)
      ? config.NOTIFICATION_HOURS
          .map((h) => String(h).trim())
          .filter((h) => h.length > 0)
          .map((h) => {
            const up = h.toUpperCase();
            if (up === '*' || up === 'ALL') return '*';
            // 仅对纯数字做两位补齐；'*' 之类通配符保持原样
            return /^\d+$/.test(h) ? h.padStart(2, '0') : up;
          })
      : [];
    const inWindow =
      normalizedHours.length === 0 ||
      normalizedHours.includes('*') ||
      normalizedHours.includes('ALL') ||
      normalizedHours.includes(now.hourString);

    // 直接从 repo 读取纯订阅数据，避免多做一轮 N 次规则读取以及把派生字段写回 sub:{id}
    const subscriptions = await subRepo.listAll(env);

    // 月度报表（默认关闭；开启后也仅每月 1 日发送一次）
    try {
      await maybeSendMonthlyReport(env, config, subscriptions, now, timezone, inWindow);
    } catch (reportErr) {
      console.warn('[月度报表] 发送失败，不影响常规调度:', reportErr);
    }

    let activeCount = 0;
    let matchedCount = 0;
    let dedupedCount = 0;
    let sentCount = 0;
    let autoRenewedCount = 0;

    /** @type {Array<{ sub: any, daysDiff: number, hoursDiff: number }>} */
    const activeEvaluated = [];
    /** @type {Array<any>} */
    const updatedSubsToSave = [];

    for (const subscription of subscriptions) {
      if (!subscription || !subscription.isActive) continue;
      activeCount++;

      let expiryDate = new Date(subscription.expiryDate);
      if (Number.isNaN(expiryDate.getTime())) continue;

      let daysDiff = getDaysBetween(now.utc, expiryDate, timezone);
      let hoursDiff = (expiryDate.getTime() - now.utc.getTime()) / MS_PER_HOUR;

      // 自动续订：已过期 + autoRenew=true → 推进到期日并写支付记录（无论是否在通知时段都执行）
      if (subscription.autoRenew && daysDiff < 0) {
        const renewed = autoRenew(subscription, now.utc, timezone, config);
        if (renewed) {
          updatedSubsToSave.push(renewed.next);
          autoRenewedCount++;
          expiryDate = new Date(renewed.next.expiryDate);
          daysDiff = getDaysBetween(now.utc, expiryDate, timezone);
          hoursDiff = (expiryDate.getTime() - now.utc.getTime()) / MS_PER_HOUR;
          subscription.expiryDate = renewed.next.expiryDate;
          subscription.startDate = renewed.next.startDate;
          subscription.lastPaymentDate = renewed.next.lastPaymentDate;
          subscription.paymentHistory = renewed.next.paymentHistory;
        }
      }

      activeEvaluated.push({ sub: subscription, daysDiff, hoursDiff });
    }

    // 持久化自动续订结果
    if (updatedSubsToSave.length > 0) {
      await subRepo.saveMany(env, updatedSubsToSave);
      console.log(`[定时任务] 已自动续订 ${updatedSubsToSave.length} 个订阅`);
    }

    // 不在通知时段 → 跳过规则与去重 KV 读取，写日志后直接返回
    if (!inWindow) {
      const entry = await schedulerLogsRepo.writeLog(env, {
        startedAt: startedAtIso,
        finishedAt: new Date().toISOString(),
        timezone,
        currentHour: now.hourString,
        configuredHours: normalizedHours,
        inWindow: false,
        checkedCount: activeCount,
        matchedCount: 0,
        dedupedCount: 0,
        sentCount: 0,
        autoRenewedCount,
        status: 'skipped',
        reason: `当前${timezone} ${now.hourString}点不在允许发送的小时 [${normalizedHours.join(',') || '未限制=每小时'}] 内（正常跳过，不会发通知）`
      });
      return entry;
    }

    // 一次性读取提醒规则索引（单 key 缓存），避免逐订阅读取 reminder_rules:{id}
    const rawRulesList = await remindersRepo.listAllForSubscriptions(
      env,
      activeEvaluated.map(({ sub }) => sub.id)
    );
    const rulesList = rawRulesList.map((rawRules, i) => {
      if (rawRules !== null) return rawRules;
      const legacy = remindersRepo.legacyFieldToRule(activeEvaluated[i].sub);
      legacy.id = `legacy:${activeEvaluated[i].sub.id}`;
      return [legacy];
    });

    /** @type {Array<{ sub: any, rule: any, daysDiff: number, hoursDiff: number }>} */
    const candidates = [];

    for (let i = 0; i < activeEvaluated.length; i++) {
      const { sub: subscription, daysDiff, hoursDiff } = activeEvaluated[i];
      // 用户手动暂停提醒（reminderMutedUntil 未到期）时跳过该订阅的规则通知；自动续订已在上面独立处理
      if (subscription.reminderMutedUntil) {
        const mutedUntilMs = new Date(subscription.reminderMutedUntil).getTime();
        if (Number.isFinite(mutedUntilMs) && now.utc.getTime() < mutedUntilMs) continue;
      }
      const rules = rulesList[i];
      for (const rule of rules) {
        // 仅在真正已过期（daysDiff < 0）时才读 lastFireAt，减少无谓 KV 读取
        const lastFireAtIso =
          rule.type === 'after_expiry' && daysDiff < 0
            ? (await readLastFireAt(env, subscription.id, rule.id)) || undefined
            : undefined;
        const decision = shouldFire(rule, {
          daysDiff,
          hoursDiff,
          nowIso: now.utc.toISOString(),
          lastFireAtIso
        });
        if (!decision.fire) continue;
        matchedCount++;
        candidates.push({ sub: subscription, rule, daysDiff, hoursDiff });
      }
    }

    // 在时段：先并行查重（不预占），发送成功后再写 dedupe / lastFire
    const nowParts = {
      year: now.parts.year,
      month: now.parts.month,
      day: now.parts.day,
      hourString: now.hourString
    };
    const enabledChannels = Array.isArray(config.ENABLED_NOTIFIERS)
      ? [...new Set(config.ENABLED_NOTIFIERS.filter((x) => typeof x === 'string' && x.trim()))]
      : [];

    const checkedCandidates = await Promise.all(
      candidates.map(async (c) => {
        const bucket = buildDedupeBucket(c.rule, nowParts);
        const dedupeKey = `notify_dedupe:${c.sub.id}:${c.rule.id}:${bucket}`;
        const legacyExists = !!(await env.SUBSCRIPTIONS_KV.get(dedupeKey));
        const channelDedupe = Object.fromEntries(
          await Promise.all(
            enabledChannels.map(async (ch) => [
              ch,
              legacyExists || !!(await env.SUBSCRIPTIONS_KV.get(`${dedupeKey}:${ch}`))
            ])
          )
        );
        const pendingChannels = enabledChannels.filter((ch) => !channelDedupe[ch]);
        return { ...c, dedupeKey, bucket, channelDedupe, pendingChannels, exists: pendingChannels.length === 0 };
      })
    );

    /** @type {Array<any>} */
    const ready = [];
    for (const item of checkedCandidates) {
      if (item.exists) {
        dedupedCount++;
      } else {
        ready.push(item);
      }
    }

    if (ready.length === 0) {
      const entry = await schedulerLogsRepo.writeLog(env, {
        startedAt: startedAtIso,
        finishedAt: new Date().toISOString(),
        timezone,
        currentHour: now.hourString,
        configuredHours: normalizedHours,
        inWindow: true,
        checkedCount: activeCount,
        matchedCount,
        dedupedCount,
        sentCount: 0,
        autoRenewedCount,
        status: matchedCount > 0 ? 'skipped' : 'ok',
        reason:
          matchedCount > 0
            ? `命中 ${matchedCount} 条规则但全部在去重窗口内（跳过 ${dedupedCount}）`
            : '本次未命中任何提醒规则'
      });
      return entry;
    }

    // 排序：按剩余天数升序，更紧迫的在前
    ready.sort((a, b) => a.daysDiff - b.daysDiff);

    // 按待发送渠道分组：已成功的渠道不再重复发送，失败渠道在后续 tick 重试
    const groups = new Map();
    for (const c of ready) {
      const signature = c.pendingChannels.join(',');
      if (!groups.has(signature)) {
        groups.set(signature, { channels: c.pendingChannels, items: [] });
      }
      groups.get(signature).items.push(c);
    }

    const title = NOTIFICATION_TITLES.expiryReminder;
    const dispatchResult = { attempted: 0, successCount: 0, failedCount: 0, channelResults: {} };

    for (const group of groups.values()) {
      // 一次性聚合该组订阅成一条通知（与既有渠道契约一致）
      const enrichedSubs = group.items.map((c) => ({
        ...c.sub,
        daysRemaining: c.daysDiff,
        hoursRemaining: Math.round(c.hoursDiff),
        matchedReminderRule: c.rule
      }));
      const content = formatNotificationContent(enrichedSubs, config);
      const primary = group.items[0];
      const result = await dispatch(
        { title, content },
        config,
        {
          env,
          subId: primary.sub.id,
          ruleId: primary.rule.id,
          logPrefix: '[定时任务]',
          onlyChannels: group.channels,
          metadata: {
            tags: enrichedSubs.map((s) => s.name),
            daysRemaining: primary.daysDiff,
            ruleType: primary.rule.type,
            ruleValue: primary.rule.value
          }
        }
      );
      dispatchResult.attempted += result.attempted;
      dispatchResult.successCount += result.successCount;
      dispatchResult.failedCount += result.failedCount;
      Object.assign(dispatchResult.channelResults, result.channelResults);

      const succeededChannels = Object.entries(result.channelResults)
        .filter(([, ok]) => ok)
        .map(([ch]) => ch);
      if (succeededChannels.length === 0) continue;

      // 按渠道写去重键：成功渠道本次不再发，失败渠道下个 tick 可重试
      await Promise.all(
        group.items.flatMap((c) =>
          succeededChannels.map((ch) =>
            env.SUBSCRIPTIONS_KV.put(`${c.dedupeKey}:${ch}`, '1', { expirationTtl: DEDUPE_TTL_SEC })
          )
        )
      );
      // 补充非主订阅的逐条通知日志，保证按订阅查询通知历史完整
      await Promise.all(
        group.items.slice(1).flatMap((c) =>
          succeededChannels.map((ch) =>
            writeNotifyLog(env, {
              subId: c.sub.id,
              ruleId: c.rule.id,
              channel: ch,
              status: 'success',
              title,
              content
            }).catch((err) => console.warn('[定时任务] 写通知日志失败:', err))
          )
        )
      );
      // after_expiry 的 lastFire 只在全部渠道成功时推进，避免失败渠道被抑制
      if (result.failedCount === 0) {
        const firedAt = now.utc.toISOString();
        await Promise.all(
          group.items
            .filter((c) => c.rule.type === 'after_expiry')
            .map((c) => writeLastFireAt(env, c.sub.id, c.rule.id, firedAt))
        );
      }
    }
    sentCount = dispatchResult.successCount;

    const entry = await schedulerLogsRepo.writeLog(env, {
      startedAt: startedAtIso,
      finishedAt: new Date().toISOString(),
      timezone,
      currentHour: now.hourString,
      configuredHours: normalizedHours,
      inWindow: true,
      checkedCount: activeCount,
      matchedCount,
      dedupedCount,
      sentCount,
      autoRenewedCount,
      status: dispatchResult.failedCount > 0 && sentCount === 0 ? 'error' : 'ok',
      reason:
        dispatchResult.attempted > 0
          ? `发送到 ${dispatchResult.attempted} 个渠道，成功 ${dispatchResult.successCount} / 失败 ${dispatchResult.failedCount}`
          : '未启用任何通知渠道',
      extra: {
        candidates: ready.map((c) => ({
          subId: c.sub.id,
          subName: c.sub.name,
          ruleId: c.rule.id,
          ruleType: c.rule.type,
          ruleValue: c.rule.value,
          daysDiff: c.daysDiff
        })),
        channelResults: dispatchResult.channelResults
      }
    });
    return entry;
  } catch (error) {
    console.error('[定时任务] 执行失败:', error);
    try {
      return await schedulerLogsRepo.writeLog(env, {
        startedAt: startedAtIso,
        finishedAt: new Date().toISOString(),
        timezone: 'UTC',
        currentHour: '00',
        configuredHours: [],
        inWindow: false,
        checkedCount: 0,
        matchedCount: 0,
        dedupedCount: 0,
        sentCount: 0,
        autoRenewedCount: 0,
        status: 'error',
        reason: '执行异常: ' + (error && error.message ? error.message : String(error))
      });
    } catch (logErr) {
      console.error('[定时任务] 写入错误日志失败:', logErr);
      return null;
    }
  }
}

/**
 * 自动续订：把已过期的订阅按周期推进，生成 auto 类型支付记录。
 *
 * 按"cycle / reset 模式 + 公历 / 农历分支。
 *
 * @param {any} sub
 * @param {Date} now UTC 时刻
 * @param {string} timezone
 * @param {any} config
 * @returns {{ next: any } | null}
 */
function autoRenew(sub, now, timezone, config) {
  const periodValue = Number(sub.periodValue);
  const periodUnit = sub.periodUnit || 'month';
  if (!Number.isFinite(periodValue) || periodValue <= 0 || !VALID_PERIOD_UNITS.has(periodUnit)) {
    return null;
  }

  const mode = sub.subscriptionMode || 'cycle';
  const tz = timezone || 'UTC';
  let expiryDate = new Date(sub.expiryDate);
  if (Number.isNaN(expiryDate.getTime())) return null;

  let periodsAdded = 0;
  const nowMidnight = getTimezoneMidnightTimestamp(now, tz);

  /**
   * @param {number} y
   * @param {number} m
   * @param {number} d
   */
  function atTimezoneMidnight(y, m, d) {
    const ts = getTimestampForTimezoneParts(
      { year: y, month: m, day: d, hour: 0, minute: 0, second: 0 },
      tz
    );
    return new Date(ts);
  }

  if (sub.useLunar) {
    if (mode === 'reset') {
      const p = getTimezoneDateParts(now, tz);
      const baseLunar = lunarCalendar.solar2lunar(p.year, p.month, p.day);
      if (!baseLunar) return null;
      const nextLunar = lunarBiz.addLunarPeriod(baseLunar, periodValue, periodUnit);
      const solar = nextLunar ? lunarBiz.lunar2solar(nextLunar) : null;
      if (!solar) return null;
      expiryDate = atTimezoneMidnight(solar.year, solar.month, solar.day);
      if (Number.isNaN(expiryDate.getTime())) return null;
      periodsAdded = 1;
    } else {
      const caught = catchUpLunar(expiryDate, periodValue, periodUnit, tz, {
        targetMidnight: nowMidnight,
        strict: true,
        maxPeriods: MAX_AUTO_RENEW_PERIODS
      });
      if (!caught.lunar || caught.steps === 0) return null;
      expiryDate = caught.date;
      periodsAdded = caught.steps;
    }
  } else {
    if (mode === 'reset') {
      const p = getTimezoneDateParts(now, tz);
      const resetBase = atTimezoneMidnight(p.year, p.month, p.day);
      const nextDate = addCalendarPeriodInTimezone(resetBase, periodValue, periodUnit, tz, {
        endOfMonth: !!sub.endOfMonth
      });
      if (Number.isNaN(nextDate.getTime())) return null;
      expiryDate = nextDate;
      periodsAdded = 1;
    } else {
      const caught = catchUpGregorian(expiryDate, periodValue, periodUnit, tz, {
        targetMidnight: nowMidnight,
        strict: true,
        endOfMonth: !!sub.endOfMonth,
        maxPeriods: MAX_AUTO_RENEW_PERIODS
      });
      if (caught.steps === 0) return null;
      expiryDate = caught.date;
      periodsAdded = caught.steps;
    }
  }

  if (periodsAdded === 0) return null;

  const newStartDate = mode === 'reset' ? new Date(now) : new Date(sub.expiryDate);
  const newExpiryDate = expiryDate;

  const paymentRecord = {
    id: crypto.randomUUID(),
    date: now.toISOString(),
    amount: sub.amount || 0,
    currency: sub.currency || 'CNY',
    type: 'auto',
    note: `自动续订 (${mode === 'reset' ? '重置模式' : '接续模式'}${
      periodsAdded > 1 ? ', 补齐' + periodsAdded + '周期' : ''
    })`,
    periodStart: newStartDate.toISOString(),
    periodEnd: newExpiryDate.toISOString()
  };

  const paymentHistoryLimit = Number(config.PAYMENT_HISTORY_LIMIT) || 100;
  const ph = [...(sub.paymentHistory || []), paymentRecord];
  const trimmed = trimPaymentHistory(ph, paymentHistoryLimit);

  return {
    next: {
      ...sub,
      startDate: newStartDate.toISOString(),
      expiryDate: newExpiryDate.toISOString(),
      lastPaymentDate: now.toISOString(),
      paymentHistory: trimmed
    }
  };
}

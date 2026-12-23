import { getTimezoneDateParts } from '../../core/time.js';
import { lunarCalendar } from '../../core/lunar.js';
import { formatAmount } from '../../core/currency-format.js';
import { formatNotifyDate, formatNotifyFooter, formatPeriodInline } from './messages.js';

/**
 * 按用户时区把到期日转成农历内联标注，避免用 Date 本地分量导致差一天。
 *
 * @param {Date | string | number} expiry
 * @param {string} timezone
 * @returns {string} 空串表示无法转换或不展示
 */
function formatLunarExpiryText(expiry, timezone) {
  const parts = getTimezoneDateParts(expiry, timezone || 'UTC');
  const lunarExpiry = lunarCalendar.solar2lunar(parts.year, parts.month, parts.day);
  return lunarExpiry ? `（农历：${lunarExpiry.fullStr}）` : '';
}

function resolveReminderSetting(subscription) {
  const defaultDays = subscription && subscription.reminderDays !== undefined ? Number(subscription.reminderDays) : 7;
  let unit = subscription && subscription.reminderUnit === 'hour' ? 'hour' : 'day';

  let value;
  if (unit === 'hour') {
    if (subscription && subscription.reminderValue !== undefined && subscription.reminderValue !== null && !isNaN(Number(subscription.reminderValue))) {
      value = Number(subscription.reminderValue);
    } else if (subscription && subscription.reminderHours !== undefined && subscription.reminderHours !== null && !isNaN(Number(subscription.reminderHours))) {
      value = Number(subscription.reminderHours);
    } else {
      value = 0;
    }
  } else {
    if (subscription && subscription.reminderValue !== undefined && subscription.reminderValue !== null && !isNaN(Number(subscription.reminderValue))) {
      value = Number(subscription.reminderValue);
    } else if (!isNaN(defaultDays)) {
      value = Number(defaultDays);
    } else {
      value = 7;
    }
  }

  if (value < 0 || isNaN(value)) {
    value = 0;
  }

  return { unit, value };
}

function shouldTriggerReminder(reminder, daysDiff, hoursDiff) {
  if (!reminder) {
    return false;
  }
  if (reminder.unit === 'hour') {
    if (reminder.value === 0) {
      return hoursDiff >= 0 && hoursDiff < 1;
    }
    return hoursDiff >= 0 && hoursDiff <= reminder.value;
  }
  if (reminder.value === 0) {
    return daysDiff === 0;
  }
  return daysDiff >= 0 && daysDiff <= reminder.value;
}

function formatMatchedReminderRule(rule) {
  if (rule.type === 'on_expiry') return '到期当天';
  if (rule.type === 'after_expiry') {
    return `到期后每 ${rule.repeatInterval || 24} 小时`;
  }
  if (rule.value === 0) return rule.unit === 'hours' ? '到期当小时' : '到期当天';
  return `提前 ${rule.value} ${rule.unit === 'hours' ? '小时' : '天'}`;
}

function formatReminderStrategy(sub) {
  if (sub.matchedReminderRule) {
    return formatMatchedReminderRule(sub.matchedReminderRule);
  }
  const setting = resolveReminderSetting(sub);
  if (setting.value === 0) {
    return setting.unit === 'hour' ? '到期当小时' : '到期当天';
  }
  return `提前 ${setting.value} ${setting.unit === 'hour' ? '小时' : '天'}`;
}

function formatExpiryStatus(sub) {
  const days = Number.isFinite(Number(sub.daysRemaining)) ? Number(sub.daysRemaining) : 0;
  const hours = Number(sub.hoursRemaining);
  if (days > 0) {
    return { emoji: '📅', text: `还有 ${days} 天到期` };
  }
  if (days === 0) {
    if (Number.isFinite(hours) && hours < 0) {
      return { emoji: '🚨', text: '今天已过期' };
    }
    return { emoji: '⚠️', text: '今天到期' };
  }
  return { emoji: '🚨', text: `已过期 ${Math.abs(days)} 天` };
}

function formatNotificationContent(subscriptions, config) {
  const showLunar = config.SHOW_LUNAR === true;
  const timezone = config?.TIMEZONE || 'UTC';
  const blocks = [];

  for (const sub of subscriptions) {
    const status = formatExpiryStatus(sub);
    const expiryDateObj = new Date(sub.expiryDate);
    const formattedExpiryDate = formatNotifyDate(expiryDateObj, timezone);
    const lunarExpiryText = showLunar ? formatLunarExpiryText(expiryDateObj, timezone) : '';
    const formattedAmount = formatAmount(sub.amount, sub.currency || 'CNY');

    const lines = [
      `${status.emoji} ${sub.name || '未命名订阅'}`,
      `到期状态：${status.text}`,
      `到期日期：${formattedExpiryDate}${lunarExpiryText}`,
      `类型：${sub.customType || '其他'}${formatPeriodInline(sub)}`,
      `分类：${sub.category || '未分类'}`
    ];
    if (formattedAmount) {
      lines.push(`金额：${formattedAmount}/周期`);
    }
    lines.push(`日历类型：${sub.useLunar ? '农历' : '公历'}`);
    lines.push(`自动续订：${sub.autoRenew ? '是' : '否'}`);
    lines.push(`提醒策略：${formatReminderStrategy(sub)}`);
    if (sub.notes) {
      lines.push(`备注：${sub.notes}`);
    }
    blocks.push(lines.join('\n'));
  }

  return `${blocks.join('\n\n')}\n\n${formatNotifyFooter(new Date(), timezone)}`;
}

export { resolveReminderSetting, shouldTriggerReminder, formatNotificationContent };

// @ts-check
/**
 * 通知文案集中定义：渠道显示名、标题、时间格式与测试通知正文。
 *
 * 所有通知发送路径（定时提醒 / 手动测试 / 渠道测试 / 月度报表）统一从这里取文案，
 * 避免各处硬编码导致风格、标点与渠道名称不一致。
 */
import { getTimezoneDateParts, formatTimezoneDisplay } from '../../core/time.js';

/** 渠道显示名（用于测试通知标题、提示语与配置页文案） */
export const CHANNEL_DISPLAY_NAMES = {
  telegram: 'Telegram',
  notifyx: 'NotifyX',
  webhook: 'Webhook',
  wechatbot: '企业微信机器人',
  email: '邮件',
  bark: 'Bark',
  gotify: 'Gotify',
  serverchan: 'Server酱',
  pushplus: 'PushPlus',
  ntfy: 'ntfy',
  wpush: 'WPUSH'
};

/** 统一标题 */
export const NOTIFICATION_TITLES = {
  expiryReminder: '订阅到期提醒',
  thirdPartyDefault: '第三方通知',
  fallback: '订阅提醒'
};

/**
 * 渠道显示名；未知渠道原样返回。
 * @param {string} channelName
 * @returns {string}
 */
export function getChannelDisplayName(channelName) {
  return CHANNEL_DISPLAY_NAMES[channelName] || String(channelName || '');
}

/**
 * 统一通知日期格式：YYYY-MM-DD（按用户时区展示）。
 * @param {Date | string | number} date
 * @param {string} [timezone='UTC']
 * @returns {string}
 */
export function formatNotifyDate(date, timezone = 'UTC') {
  const d = date instanceof Date ? date : new Date(date);
  const parts = getTimezoneDateParts(d, timezone || 'UTC');
  const pad = (n) => String(n).padStart(2, '0');
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

/**
 * 统一通知时间格式：YYYY-MM-DD HH:mm（按用户时区展示，不带秒）。
 * @param {Date | string | number} date
 * @param {string} [timezone='UTC']
 * @returns {string}
 */
export function formatNotifyTime(date, timezone = 'UTC') {
  const d = date instanceof Date ? date : new Date(date);
  const parts = getTimezoneDateParts(d, timezone || 'UTC');
  const pad = (n) => String(n).padStart(2, '0');
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

/**
 * 统一通知底部时间区：发送时间 + 当前时区。
 * @param {Date | string | number} date
 * @param {string} [timezone='UTC']
 * @returns {string}
 */
export function formatNotifyFooter(date, timezone = 'UTC') {
  const tz = timezone || 'UTC';
  return `发送时间：${formatNotifyTime(date, tz)}\n当前时区：${formatTimezoneDisplay(tz)}`;
}

/**
 * 行内周期后缀：`（周期：1 个月）`；缺周期返回空串。
 * @param {any} sub
 * @returns {string}
 */
export function formatPeriodInline(sub) {
  const value = sub && sub.periodValue;
  const unit = sub && sub.periodUnit;
  if (!value || !unit) return '';
  const unitWord = { day: '天', month: '个月', year: '年' }[unit] || unit;
  return `（周期：${value} ${unitWord}）`;
}

/**
 * 测试通知标题：`测试通知 - {渠道显示名}`。
 * @param {string} channelName
 * @returns {string}
 */
export function buildTestNotificationTitle(channelName) {
  return `测试通知 - ${getChannelDisplayName(channelName)}`;
}

/**
 * 测试通知正文（各渠道统一）。
 * @param {Date | string | number} now
 * @param {string} [timezone='UTC']
 * @returns {string}
 */
export function buildTestNotificationContent(now = new Date(), timezone = 'UTC') {
  return `这是一条来自 SubRenew 的测试通知，收到即表示当前渠道配置正常。\n\n${formatNotifyFooter(now, timezone)}`;
}

/**
 * 构造渠道测试通知载荷。
 * @param {string} channelName
 * @param {any} [config]
 * @param {Date} [now]
 * @returns {{ title: string, content: string }}
 */
export function buildTestNotificationPayload(channelName, config, now = new Date()) {
  const timezone = config?.TIMEZONE || 'UTC';
  return {
    title: buildTestNotificationTitle(channelName),
    content: buildTestNotificationContent(now, timezone)
  };
}

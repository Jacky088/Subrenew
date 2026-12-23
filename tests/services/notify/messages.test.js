// @ts-check
import { describe, it, expect } from 'vitest';

import {
  CHANNEL_DISPLAY_NAMES,
  NOTIFICATION_TITLES,
  getChannelDisplayName,
  formatNotifyTime,
  formatNotifyFooter,
  formatPeriodInline,
  buildTestNotificationTitle,
  buildTestNotificationContent,
  buildTestNotificationPayload
} from '../../../src/services/notify/messages.js';
import { formatNotificationContent } from '../../../src/services/notify/reminder.js';

/** 基础订阅夹具 */
function baseSub(overrides = {}) {
  return {
    name: '视频会员',
    customType: '影音',
    periodValue: 1,
    periodUnit: 'month',
    category: '娱乐',
    amount: 25,
    currency: 'CNY',
    expiryDate: '2026-12-30T04:00:00.000Z',
    useLunar: false,
    autoRenew: false,
    daysRemaining: 3,
    hoursRemaining: 72,
    matchedReminderRule: { type: 'before_expiry', value: 3, unit: 'days' },
    ...overrides
  };
}

describe('通知文案基础工具', () => {
  it('渠道显示名覆盖 11 个渠道且无多余空格', () => {
    expect(Object.keys(CHANNEL_DISPLAY_NAMES)).toHaveLength(11);
    expect(getChannelDisplayName('telegram')).toBe('Telegram');
    expect(getChannelDisplayName('serverchan')).toBe('Server酱');
    expect(getChannelDisplayName('email')).toBe('邮件');
    expect(getChannelDisplayName('unknown')).toBe('unknown');
  });

  it('时间统一为 YYYY-MM-DD HH:mm（按用户时区、不带秒）', () => {
    const d = new Date('2026-12-23T02:05:59.000Z');
    expect(formatNotifyTime(d, 'Asia/Shanghai')).toBe('2026-12-23 10:05');
    expect(formatNotifyTime(d, 'UTC')).toBe('2026-12-23 02:05');
  });

  it('底部时间区包含发送时间与中文时区显示名', () => {
    const footer = formatNotifyFooter(new Date('2026-12-23T02:05:00.000Z'), 'Asia/Shanghai');
    expect(footer).toBe('发送时间：2026-12-23 10:05\n当前时区：中国标准时间 (UTC+8)');
  });

  it('行内周期后缀按单位输出中文且缺周期为空', () => {
    expect(formatPeriodInline({ periodValue: 30, periodUnit: 'day' })).toBe('（周期：30 天）');
    expect(formatPeriodInline({ periodValue: 1, periodUnit: 'month' })).toBe('（周期：1 个月）');
    expect(formatPeriodInline({ periodValue: 2, periodUnit: 'year' })).toBe('（周期：2 年）');
    expect(formatPeriodInline({})).toBe('');
    expect(formatPeriodInline({ periodValue: 1 })).toBe('');
  });

  it('测试通知标题与正文统一格式', () => {
    expect(buildTestNotificationTitle('telegram')).toBe('测试通知 - Telegram');
    expect(buildTestNotificationTitle('webhook')).toBe('测试通知 - Webhook');

    const content = buildTestNotificationContent(
      new Date('2026-12-23T02:05:00.000Z'),
      'Asia/Shanghai'
    );
    expect(content).toBe(
      '这是一条来自 SubRenew 的测试通知，收到即表示当前渠道配置正常。\n\n' +
        '发送时间：2026-12-23 10:05\n当前时区：中国标准时间 (UTC+8)'
    );

    const payload = buildTestNotificationPayload(
      'email',
      { TIMEZONE: 'Asia/Shanghai' },
      new Date('2026-12-23T02:05:00.000Z')
    );
    expect(payload.title).toBe('测试通知 - 邮件');
    expect(payload.content).toContain('发送时间：2026-12-23 10:05');
  });

  it('标题常量统一', () => {
    expect(NOTIFICATION_TITLES.expiryReminder).toBe('订阅到期提醒');
    expect(NOTIFICATION_TITLES.thirdPartyDefault).toBe('第三方通知');
    expect(NOTIFICATION_TITLES.fallback).toBe('订阅提醒');
  });
});

describe('到期提醒正文格式', () => {
  it('字段顺序、全角标点与统一术语', () => {
    const content = formatNotificationContent([baseSub()], {
      TIMEZONE: 'Asia/Shanghai',
      SHOW_LUNAR: false
    });

    expect(content).toContain('📅 视频会员\n到期状态：还有 3 天到期\n到期日期：2026-12-30');
    expect(content).toContain('类型：影音（周期：1 个月）');
    expect(content).toContain('分类：娱乐');
    expect(content).toContain('金额：¥25.00/周期');
    expect(content).toContain('日历类型：公历');
    expect(content).toContain('自动续订：否');
    expect(content).toContain('提醒策略：提前 3 天');
    expect(content).toContain('发送时间：');
    expect(content).toContain('当前时区：中国标准时间 (UTC+8)');
    expect(content).not.toContain('**');
    expect(content).not.toContain('自动续期');
  });

  it('到期状态文案区分还有 N 天 / 今天到期 / 今天已过期 / 已过期 N 天', () => {
    const config = { TIMEZONE: 'Asia/Shanghai', SHOW_LUNAR: false };
    expect(formatNotificationContent([baseSub({ daysRemaining: 3 })], config)).toContain(
      '📅 视频会员'
    );
    expect(formatNotificationContent([baseSub({ daysRemaining: 3 })], config)).toContain(
      '到期状态：还有 3 天到期'
    );

    const today = formatNotificationContent(
      [baseSub({ daysRemaining: 0, hoursRemaining: 5 })],
      config
    );
    expect(today).toContain('⚠️ 视频会员');
    expect(today).toContain('到期状态：今天到期');

    const expiredToday = formatNotificationContent(
      [baseSub({ daysRemaining: 0, hoursRemaining: -2 })],
      config
    );
    expect(expiredToday).toContain('🚨 视频会员');
    expect(expiredToday).toContain('到期状态：今天已过期');

    const expiredDays = formatNotificationContent(
      [baseSub({ daysRemaining: -3, hoursRemaining: -72 })],
      config
    );
    expect(expiredDays).toContain('🚨 视频会员');
    expect(expiredDays).toContain('到期状态：已过期 3 天');
  });

  it('提醒策略覆盖到期当天/当小时/到期后重复，不再输出「提前 0」', () => {
    const config = { TIMEZONE: 'Asia/Shanghai', SHOW_LUNAR: false };

    const legacyZero = formatNotificationContent(
      [baseSub({ matchedReminderRule: undefined, reminderUnit: 'day', reminderValue: 0 })],
      config
    );
    expect(legacyZero).toContain('提醒策略：到期当天');
    expect(legacyZero).not.toContain('提前 0');

    const legacyHours = formatNotificationContent(
      [baseSub({ matchedReminderRule: undefined, reminderUnit: 'hour', reminderValue: 3 })],
      config
    );
    expect(legacyHours).toContain('提醒策略：提前 3 小时');
    expect(legacyHours).not.toContain('小时级提醒');

    const onExpiry = formatNotificationContent(
      [baseSub({ matchedReminderRule: { type: 'on_expiry' } })],
      config
    );
    expect(onExpiry).toContain('提醒策略：到期当天');

    const afterExpiry = formatNotificationContent(
      [baseSub({ matchedReminderRule: { type: 'after_expiry', repeatInterval: 12 } })],
      config
    );
    expect(afterExpiry).toContain('提醒策略：到期后每 12 小时');
  });

  it('农历标注内联到到期日期括号内；备注为空时省略整行', () => {
    const content = formatNotificationContent(
      [baseSub({ notes: '家庭共享账号' })],
      { TIMEZONE: 'Asia/Shanghai', SHOW_LUNAR: true }
    );
    expect(content).toContain('到期日期：2026-12-30（农历：');
    expect(content).toContain('备注：家庭共享账号');

    const noNotes = formatNotificationContent([baseSub()], {
      TIMEZONE: 'Asia/Shanghai',
      SHOW_LUNAR: false
    });
    expect(noNotes).not.toContain('备注：');
  });

  it('多条订阅以空行分隔且底部时间区只出现一次', () => {
    const content = formatNotificationContent(
      [baseSub({ name: 'A' }), baseSub({ name: 'B', daysRemaining: 1 })],
      { TIMEZONE: 'Asia/Shanghai', SHOW_LUNAR: false }
    );
    expect(content).toContain('📅 A');
    expect(content).toContain('📅 B');
    expect(content.split('当前时区：').length - 1).toBe(1);
  });
});

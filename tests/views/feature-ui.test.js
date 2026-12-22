// @ts-check
/**
 * 新功能 UI 元素回归检查
 */
import { describe, it, expect } from 'vitest';
import { adminPage, configPage, dashboardPage } from '../../src/views/pages.js';

describe('新功能 UI 集成', () => {
  it('订阅编辑弹窗包含提醒暂停与管理/取消链接字段并随表单提交', () => {
    expect(adminPage).toContain('id="reminderMutedUntil"');
    expect(adminPage).toContain('id="manageUrl"');
    expect(adminPage).toContain('id="cancelUrl"');
    expect(adminPage).toContain('暂停提醒至');
    expect(adminPage).toContain('subscription.manageUrl');
    expect(adminPage).toContain('linkHtml +');
    expect(adminPage).not.toContain('linksHtml');
  });

  it('配置页包含月度报表开关、CSV 导出/导入与日历导出入口', () => {
    expect(configPage).toContain('id="enableMonthlyReport"');
    expect(configPage).toContain('ENABLE_MONTHLY_REPORT');
    expect(configPage).toContain('/api/export.csv');
    expect(configPage).toContain('/api/calendar.ics');
    expect(configPage).toContain('id="importCsvFile"');
    expect(configPage).toContain("apiFetch('/api/import-csv'");
  });

  it('仪表盘展示未来 30 天应缴金额', () => {
    expect(dashboardPage()).toContain('next30DaysDue');
    expect(dashboardPage()).toContain('未来30天应缴');
  });
});

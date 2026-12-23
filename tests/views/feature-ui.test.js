// @ts-check
/**
 * 新功能 UI 元素回归检查
 */
import { describe, it, expect } from 'vitest';
import { adminPage, configPage, dashboardPage, loginPage, changePasswordPage } from '../../src/views/pages.js';

describe('新功能 UI 集成', () => {
  it('订阅编辑弹窗包含提醒暂停与管理/取消链接字段并随表单提交', () => {
    expect(adminPage).toContain('id="reminderMutedUntil"');
    expect(adminPage).toContain('id="manageUrl"');
    expect(adminPage).toContain('id="cancelUrl"');
    expect(adminPage).toContain('暂停提醒至');
    expect(adminPage).toContain('subscription.manageUrl');
    expect(adminPage).toContain('const isHttpLink = (value)');
    expect(adminPage).toContain('safeManageUrl');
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

  it('品牌统一为 SubRenew，所有页面注入 favicon 与 SubRenew 标题', () => {
    for (const html of [adminPage, configPage, dashboardPage(), loginPage, changePasswordPage]) {
      expect(html).toContain('rel="icon" type="image/svg+xml" href="/favicon.svg"');
      expect(html).toContain('· SubRenew</title>');
      expect(html).not.toContain('SubsTracker');
    }
    expect(adminPage).toContain('SubRenew<small>订阅提醒</small>');
  });

  it('登录页不再显示默认账号密码提示，默认密码登录跳转强制改密页', () => {
    expect(loginPage).not.toContain('若仍使用默认账号');
    expect(loginPage).toContain("result.mustChangePassword ? '/admin/change-password' : '/admin'");
    expect(changePasswordPage).toContain('修改初始密码');
    expect(changePasswordPage).toContain('id="currentPassword"');
    expect(changePasswordPage).toContain('id="newPassword"');
    expect(changePasswordPage).toContain('id="confirmPassword"');
    expect(changePasswordPage).toContain("fetch('/api/change-password'");
    expect(changePasswordPage).toContain('currentPassword, newPassword, confirmPassword');
  });

  it('订阅标签：自动续订图标收进周期胶囊，模式胶囊自带循环/重置图标', () => {
    expect(adminPage).toContain('ui-tag-icon is-on');
    expect(adminPage).toContain('ui-tag-icon is-off');
    expect(adminPage).toContain('fa-undo');
    expect(adminPage).toContain("const modeIcon = modeIsReset ? 'fa-undo' : 'fa-sync-alt';");
    expect(adminPage).not.toContain('ui-tag-pair');
  });

  it('系统配置页宽屏双列布局容器存在，且顺序为左管理员账户、右上界面显示、右下通知时段', () => {
    expect(configPage).toContain('class="config-account-grid"');
    expect(configPage).toContain('class="config-account-side"');
    expect(configPage).toContain('class="config-options-grid"');
    expect(configPage).toContain('class="config-channels-grid"');
    expect(configPage).toContain('config-section-wide');
    const adminIdx = configPage.indexOf('>管理员账户<');
    const uiIdx = configPage.indexOf('>界面与显示<');
    const tzIdx = configPage.indexOf('>时区与通知时段<');
    const sideIdx = configPage.indexOf('class="config-account-side"');
    expect(adminIdx).toBeGreaterThan(-1);
    expect(sideIdx).toBeGreaterThan(adminIdx);
    expect(uiIdx).toBeGreaterThan(sideIdx);
    expect(tzIdx).toBeGreaterThan(uiIdx);
  });

  it('配置页使用顶部 Tab 分页并将保存按钮移到顶部标题栏', () => {
    expect(configPage).toContain('class="config-tabs"');
    expect(configPage).toContain('data-tab="general"');
    expect(configPage).toContain('data-tab="notify"');
    expect(configPage).toContain('data-tab="channels"');
    expect(configPage).toContain('data-tab="backup"');
    expect(configPage).toContain('data-panel="general"');
    expect(configPage).toContain('data-panel="notify"');
    expect(configPage).toContain('data-panel="channels"');
    expect(configPage).toContain('data-panel="backup"');
    expect(configPage).toContain('id="configTopSaveBtn"');
    expect(configPage).toContain('form="configForm"');
    expect(configPage).toContain('id="channelEmptyHint"');
    expect(configPage).toContain('id="enabledChannelCount"');
    expect(configPage).toContain('function activateTab');
    expect((configPage.match(/<button type="submit"/g) || []).length).toBe(1);
  });

  it('系统配置页修改密码需要当前密码与两次新密码', () => {
    expect(configPage).toContain('id="adminCurrentPassword"');
    expect(configPage).toContain('id="adminPassword"');
    expect(configPage).toContain('id="adminConfirmPassword"');
    expect(configPage).toContain('ADMIN_CURRENT_PASSWORD');
    expect(configPage).toContain('ADMIN_CONFIRM_PASSWORD');
    expect(configPage).toContain('function validateAdminNewPassword');
  });
});

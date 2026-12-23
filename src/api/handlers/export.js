// @ts-check
/**
 * 导出 / 导入辅助接口
 *
 * GET  /api/export.csv       导出订阅列表为 CSV（UTF-8 BOM，可直接用 Excel 打开）
 * GET  /api/calendar.ics     导出启用中的订阅到期日为 iCalendar 日历
 * POST /api/import-csv       分批导入本系统导出的 CSV（每次最多 5 行，避免超过 Workers 子请求上限）
 *
 * 所有接口均在 router.js 登录校验之后调用；CSV 解析在本模块内完成，不依赖第三方库。
 */

import { getConfig } from '../../data/config.js';
import * as subRepo from '../../data/subscriptions.repo.js';
import { createSubscriptionsBatch } from '../../data/subscriptions.js';
import {
  addCalendarPeriodInTimezone,
  formatDateInputInTimezone,
  getTimezoneDateParts,
  parseDateInputInTimezone
} from '../../core/time.js';
import { safeErrorMessage } from '../utils.js';

const PERIOD_UNIT_CN = /** @type {Record<string, string>} */ ({
  day: '天',
  month: '月',
  year: '年'
});

const CSV_HEADERS = [
  '名称',
  '类型',
  '分类',
  '计费周期',
  '金额',
  '货币',
  '开始日期',
  '到期日期',
  '自动续订',
  '启用',
  '农历',
  '备注',
  '管理链接',
  '取消链接',
  '提醒暂停至'
];

const MAX_IMPORT_ROWS = 200;
const MAX_IMPORT_CHUNK = 5;
const MAX_CSV_LENGTH = 300 * 1024;

/**
 * @param {any} data
 * @param {number} [status]
 * @param {Record<string, string>} [extraHeaders]
 */
function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders }
  });
}

/**
 * CSV 单元格转义（含公式注入防护）。
 * @param {any} value
 * @returns {string}
 */
function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = "'" + text;
  }
  if (/[",\r\n]/.test(text)) {
    return '"' + text.replace(/"/g, '""') + '"';
  }
  return text;
}

/**
 * 解析 CSV 文本为二维数组（支持引号、转义双引号、CRLF/LF）。
 * @param {string} input
 * @returns {string[][]}
 */
function parseCsv(input) {
  const text = String(input || '').replace(/^\uFEFF/, '');
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  // 丢弃完全空白行
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

/**
 * @param {string} header
 * @returns {string}
 */
function normalizeHeader(header) {
  return String(header || '').replace(/^\uFEFF/, '').trim().toLowerCase().replace(/\s+/g, '');
}

/** 表头别名 → 内部字段 */
const HEADER_ALIASES = /** @type {Record<string, string[]>} */ ({
  name: ['名称', '订阅名称', '服务名称', 'name'],
  customType: ['类型', 'type'],
  category: ['分类', 'category'],
  period: ['计费周期', '周期', 'period'],
  amount: ['金额', 'amount'],
  currency: ['货币', '币种', 'currency'],
  startDate: ['开始日期', 'startdate'],
  expiryDate: ['到期日期', '到期日', 'expirydate', 'expiry'],
  autoRenew: ['自动续订', 'autorenew'],
  isActive: ['启用', '激活', 'isactive', 'active'],
  useLunar: ['农历', 'uselunar', 'lunar'],
  notes: ['备注', 'notes', 'note'],
  manageUrl: ['管理链接', 'manageurl'],
  cancelUrl: ['取消链接', 'cancelurl'],
  reminderMutedUntil: ['提醒暂停至', 'remindermuteduntil']
});

/**
 * @param {any} value
 * @param {boolean} fallback
 * @returns {boolean}
 */
function parseBoolCell(value, fallback) {
  if (value === null || value === undefined) return fallback;
  const text = String(value).trim().toLowerCase();
  if (!text) return fallback;
  return ['是', 'true', '1', 'yes', 'y', 'on', '启用', '开'].includes(text);
}

/**
 * 解析计费周期单元格，如 "1月" / "3 个月" / "1 year" / "30天" / "1month"。
 * @param {any} value
 * @returns {{ periodValue: number, periodUnit: 'day'|'month'|'year' }}
 */
function parsePeriodCell(value) {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return { periodValue: 1, periodUnit: 'month' };
  const match = text.match(/^(\d+)\s*(天|日|day|days|d|月|个月|month|months|m|年|year|years|y)?$/);
  if (!match) return { periodValue: 1, periodUnit: 'month' };
  const n = Number(match[1]);
  const unitRaw = match[2] || 'month';
  let periodUnit = /** @type {'day'|'month'|'year'} */ ('month');
  if (['天', '日', 'day', 'days', 'd'].includes(unitRaw)) periodUnit = 'day';
  else if (['年', 'year', 'years', 'y'].includes(unitRaw)) periodUnit = 'year';
  return { periodValue: Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1, periodUnit };
}

/**
 * @param {any} dateValue
 * @param {string} timezone
 * @returns {string}
 */
function normalizeDateKey(dateValue, timezone) {
  const raw = String(dateValue ?? '').trim();
  if (!raw) return '';
  const parsed = parseDateInputInTimezone(raw, timezone);
  if (Number.isNaN(parsed.getTime())) {
    const fallback = new Date(raw);
    if (Number.isNaN(fallback.getTime())) return raw;
    return formatDateInputInTimezone(fallback, timezone);
  }
  return formatDateInputInTimezone(parsed, timezone);
}

/**
 * @param {string} text
 * @returns {string}
 */
function icsEscape(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * @param {any} date
 * @param {string} timezone
 * @returns {string} YYYYMMDD
 */
function icsDate(date, timezone) {
  const p = getTimezoneDateParts(date, timezone);
  return `${p.year}${String(p.month).padStart(2, '0')}${String(p.day).padStart(2, '0')}`;
}

/**
 * GET /api/export.csv
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 */
async function handleExportCsv(env) {
  const config = await getConfig(env);
  const timezone = config.TIMEZONE || 'UTC';
  const subscriptions = await subRepo.listAll(env);
  const lines = [CSV_HEADERS.map(csvCell).join(',')];

  for (const sub of subscriptions) {
    if (!sub) continue;
    const unit = PERIOD_UNIT_CN[sub.periodUnit] || PERIOD_UNIT_CN.month;
    const row = [
      sub.name || '',
      sub.customType || '',
      sub.category || '',
      `${Number(sub.periodValue) || 1}${unit}`,
      sub.amount === null || sub.amount === undefined ? '' : sub.amount,
      sub.currency || 'CNY',
      sub.startDate ? formatDateInputInTimezone(sub.startDate, timezone) : '',
      sub.expiryDate ? formatDateInputInTimezone(sub.expiryDate, timezone) : '',
      sub.autoRenew !== false ? '是' : '否',
      sub.isActive !== false ? '是' : '否',
      sub.useLunar ? '是' : '否',
      sub.notes || '',
      sub.manageUrl || '',
      sub.cancelUrl || '',
      sub.reminderMutedUntil ? formatDateInputInTimezone(sub.reminderMutedUntil, timezone) : ''
    ];
    lines.push(row.map(csvCell).join(','));
  }

  const body = '\uFEFF' + lines.join('\r\n') + '\r\n';
  const filename = `subrenew-subscriptions-${new Date().toISOString().slice(0, 10)}.csv`;
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`
    }
  });
}

/**
 * GET /api/calendar.ics
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 */
async function handleExportIcs(env) {
  const config = await getConfig(env);
  const timezone = config.TIMEZONE || 'UTC';
  const subscriptions = await subRepo.listAll(env);
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SubRenew//Subscription Calendar//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:订阅到期提醒'
  ];

  const active = subscriptions
    .filter((s) => s && s.isActive !== false && s.expiryDate && !Number.isNaN(new Date(s.expiryDate).getTime()))
    .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());

  for (const sub of active) {
    const start = new Date(sub.expiryDate);
    const nextDay = addCalendarPeriodInTimezone(start, 1, 'day', timezone);
    const descriptionParts = [];
    if (sub.amount !== null && sub.amount !== undefined) {
      descriptionParts.push(`金额：${sub.currency || 'CNY'} ${sub.amount}`);
    }
    if (sub.category) descriptionParts.push(`分类：${sub.category}`);
    if (sub.notes) descriptionParts.push(`备注：${sub.notes}`);
    if (sub.manageUrl) descriptionParts.push(`管理：${sub.manageUrl}`);
    if (sub.cancelUrl) descriptionParts.push(`取消：${sub.cancelUrl}`);
    lines.push(
      'BEGIN:VEVENT',
      // UID 后缀保持历史值，避免已导入日历的客户端重复创建事件
      `UID:${sub.id}@substracker`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART;VALUE=DATE:${icsDate(start, timezone)}`,
      `DTEND;VALUE=DATE:${icsDate(nextDay, timezone)}`,
      `SUMMARY:${icsEscape('订阅到期：' + (sub.name || ''))}`,
      `DESCRIPTION:${icsEscape(descriptionParts.join('\n'))}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-P1D',
      `DESCRIPTION:${icsEscape((sub.name || '订阅') + ' 明天到期')}`,
      'END:VALARM',
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');

  const filename = `subrenew-calendar-${new Date().toISOString().slice(0, 10)}.ics`;
  return new Response(lines.join('\r\n') + '\r\n', {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`
    }
  });
}

/**
 * POST /api/import-csv  body: { csv, offset?, limit?, skipDuplicates? }
 * @param {Request} request
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 */
async function handleImportCsv(request, env) {
  try {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ success: false, message: '请求体不是合法 JSON' }, 400);
    }
    const csv = body && typeof body.csv === 'string' ? body.csv : '';
    if (!csv.trim()) return json({ success: false, message: 'CSV 内容为空' }, 400);
    if (csv.length > MAX_CSV_LENGTH) {
      return json({ success: false, message: 'CSV 文件过大（上限 300KB）' }, 400);
    }

    const rows = parseCsv(csv);
    if (rows.length < 2) {
      return json({ success: false, message: 'CSV 至少需要表头与一行数据' }, 400);
    }

    /** @type {Record<string, number>} */
    const columnIndex = {};
    const headerCells = rows[0].map(normalizeHeader);
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      for (const alias of aliases) {
        const idx = headerCells.indexOf(normalizeHeader(alias));
        if (idx !== -1) {
          columnIndex[field] = idx;
          break;
        }
      }
    }
    if (columnIndex.name === undefined || columnIndex.expiryDate === undefined) {
      return json({ success: false, message: 'CSV 缺少「名称」或「到期日期」列，请使用本系统导出的 CSV 格式' }, 400);
    }

    const dataRows = rows.slice(1);
    const totalRows = dataRows.length;
    if (totalRows > MAX_IMPORT_ROWS) {
      return json({ success: false, message: `单次最多导入 ${MAX_IMPORT_ROWS} 行，请拆分文件后重试` }, 400);
    }

    const offset = Math.max(0, Math.floor(Number(body.offset) || 0));
    const limit = Math.min(
      MAX_IMPORT_CHUNK,
      Math.max(1, Math.floor(Number(body.limit) || MAX_IMPORT_CHUNK))
    );
    const skipDuplicates = body.skipDuplicates !== false;
    const slice = dataRows.slice(offset, offset + limit);

    const config = await getConfig(env);
    const timezone = config.TIMEZONE || 'UTC';

    /** @type {Set<string>} */
    const existingKeys = new Set();
    if (skipDuplicates) {
      const existing = await subRepo.listAll(env);
      for (const sub of existing) {
        if (!sub || !sub.name || !sub.expiryDate) continue;
        existingKeys.add(
          `${String(sub.name).trim()}|${normalizeDateKey(sub.expiryDate, timezone)}`
        );
      }
    }

    /** @type {any[]} */
    const batchInputs = [];
    /** @type {Array<{ row: number, message: string }>} */
    const errors = [];
    let skipped = 0;

    /**
     * @param {string[]} row
     * @param {string} field
     * @returns {string}
     */
    const cell = (row, field) => {
      const idx = columnIndex[field];
      if (idx === undefined) return '';
      return String(row[idx] ?? '').trim();
    };

    slice.forEach((row, i) => {
      const rowNumber = offset + i + 2; // 含表头，从 1 开始计数
      const name = cell(row, 'name');
      const expiryRaw = cell(row, 'expiryDate');
      if (!name || !expiryRaw) {
        errors.push({ row: rowNumber, message: '缺少名称或到期日期' });
        return;
      }
      const dateKey = normalizeDateKey(expiryRaw, timezone);
      if (skipDuplicates && existingKeys.has(`${name}|${dateKey}`)) {
        skipped++;
        return;
      }

      const period = parsePeriodCell(cell(row, 'period'));
      const amountRaw = cell(row, 'amount');
      const amountNum = amountRaw === '' ? null : Number(amountRaw);
      const currency = (cell(row, 'currency') || 'CNY').toUpperCase().slice(0, 8) || 'CNY';
      const input = {
        name,
        customType: cell(row, 'customType'),
        category: cell(row, 'category'),
        amount: amountNum === null || Number.isNaN(amountNum) ? null : amountNum,
        currency,
        startDate: cell(row, 'startDate'),
        expiryDate: expiryRaw,
        periodValue: period.periodValue,
        periodUnit: period.periodUnit,
        autoRenew: parseBoolCell(cell(row, 'autoRenew'), true),
        isActive: parseBoolCell(cell(row, 'isActive'), true),
        useLunar: parseBoolCell(cell(row, 'useLunar'), false),
        notes: cell(row, 'notes'),
        manageUrl: cell(row, 'manageUrl'),
        cancelUrl: cell(row, 'cancelUrl'),
        reminderMutedUntil: cell(row, 'reminderMutedUntil')
      };
      batchInputs.push({ rowNumber, input });
    });

    const batchResult = batchInputs.length > 0
      ? await createSubscriptionsBatch(batchInputs.map((b) => b.input), env)
      : { success: true, subscriptions: [], errors: [] };

    if (!batchResult.success) {
      return json({ success: false, message: batchResult.message || '导入失败' }, 500);
    }

    (batchResult.errors || []).forEach((e) => {
      const target = batchInputs[e.index];
      errors.push({ row: target ? target.rowNumber : offset + e.index + 2, message: e.message });
    });
    // 成功创建的记录加入去重集合，避免同一批重复行（实际批次内已全部尝试）
    for (const sub of batchResult.subscriptions || []) {
      existingKeys.add(`${String(sub.name).trim()}|${normalizeDateKey(sub.expiryDate, timezone)}`);
    }

    const processed = slice.length;
    const nextOffset = offset + processed;
    const imported = (batchResult.subscriptions || []).length;
    const failed = errors.length;

    return json({
      success: true,
      stats: {
        total: totalRows,
        imported,
        skipped,
        failed,
        processed,
        offset,
        nextOffset,
        done: nextOffset >= totalRows
      },
      errors: errors.slice(0, 20),
      message: `本批处理 ${processed} 行：导入 ${imported}，跳过重复 ${skipped}，失败 ${failed}`
    });
  } catch (error) {
    console.error('[csv-import] 导入失败:', error);
    return json({ success: false, message: '导入失败: ' + (await safeErrorMessage(error, env)) }, 500);
  }
}

/**
 * 处理导出 / CSV 导入路由；返回 null 表示不匹配。
 * @param {Request} request
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string} path
 */
export async function handleExportRoutes(request, env, path) {
  if (path === '/export.csv' && request.method === 'GET') {
    try {
      return await handleExportCsv(env);
    } catch (error) {
      console.error('[export] 导出 CSV 失败:', error);
      return json({ success: false, message: '导出失败: ' + (await safeErrorMessage(error, env)) }, 500);
    }
  }
  if (path === '/calendar.ics' && request.method === 'GET') {
    try {
      return await handleExportIcs(env);
    } catch (error) {
      console.error('[export] 导出日历失败:', error);
      return json({ success: false, message: '导出失败: ' + (await safeErrorMessage(error, env)) }, 500);
    }
  }
  if (path === '/import-csv' && request.method === 'POST') {
    return handleImportCsv(request, env);
  }
  return null;
}

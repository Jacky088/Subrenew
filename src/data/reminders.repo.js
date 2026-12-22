// @ts-check
/**
 * 提醒规则仓库
 *
 * 数据结构：reminder_rules:{subId} = JSON 数组，每条规则形如：
 * {
 *   id: string,                                 // UUID
 *   type: 'before_expiry' | 'on_expiry' | 'after_expiry',
 *   value: number,                              // 数值（如 7）
 *   unit: 'days' | 'hours',
 *   repeatInterval: number | null,              // 单位：小时；仅 after_expiry 用
 *   repeatUntil: 'renewed' | 'acknowledged' | 'never',
 *   isEnabled: boolean,
 *   createdAt: string                           // ISO
 * }
 *
 * 智能预设（新订阅默认 4 条）：到期前 7/3/1 天 + 到期当天。
 *
 */

import { withKvLock } from './kv-lock.js';

const KEY_PREFIX = 'reminder_rules:';
const KEY_RULES_MAP = 'reminder_rules_map';
const RULES_MAP_LOCK = 'reminder_rules_map';

/**
 * @typedef {Object} ReminderRule
 * @property {string} id
 * @property {'before_expiry'|'on_expiry'|'after_expiry'} type
 * @property {number} value
 * @property {'days'|'hours'} unit
 * @property {number|null} [repeatInterval]
 * @property {'renewed'|'acknowledged'|'never'} [repeatUntil]
 * @property {boolean} isEnabled
 * @property {string} createdAt
 */

/**
 * 生成新 rule 的默认 id（UUID）。
 *
 * @returns {string}
 */
export function makeRuleId() {
  return crypto.randomUUID();
}

/**
 * 智能预设：4 条 — 到期前 7/3/1 天 + 当天。
 *
 * @returns {ReminderRule[]}
 */
export function defaultPresetRules() {
  const now = new Date().toISOString();
  return [
    { id: makeRuleId(), type: 'before_expiry', value: 7, unit: 'days', repeatInterval: null, repeatUntil: 'renewed', isEnabled: true, createdAt: now },
    { id: makeRuleId(), type: 'before_expiry', value: 3, unit: 'days', repeatInterval: null, repeatUntil: 'renewed', isEnabled: true, createdAt: now },
    { id: makeRuleId(), type: 'before_expiry', value: 1, unit: 'days', repeatInterval: null, repeatUntil: 'renewed', isEnabled: true, createdAt: now },
    { id: makeRuleId(), type: 'on_expiry', value: 0, unit: 'days', repeatInterval: null, repeatUntil: 'renewed', isEnabled: true, createdAt: now }
  ];
}

/**
 * 把旧的 reminderUnit/reminderValue 单点提醒转换为 1 条等价规则。
 *
 * @param {{ reminderUnit?: string, reminderValue?: number, reminderDays?: number, reminderHours?: number }} sub
 * @returns {ReminderRule}
 */
export function legacyFieldToRule(sub) {
  const unitRaw = String(sub.reminderUnit || 'day').toLowerCase();
  const unit = unitRaw === 'hour' || unitRaw === 'hours' ? 'hours' : 'days';
  const fallback = unit === 'hours' ? sub.reminderHours : sub.reminderDays;
  const value = Number(
    sub.reminderValue !== undefined && sub.reminderValue !== null ? sub.reminderValue : fallback
  );
  // value 为非数字时回退 7；value=0 视为"到期当天"，保留
  const safeValue = Number.isFinite(value) && value >= 0 ? value : 7;
  return {
    id: makeRuleId(),
    type: safeValue === 0 ? 'on_expiry' : 'before_expiry',
    value: safeValue,
    unit,
    repeatInterval: null,
    repeatUntil: 'renewed',
    isEnabled: true,
    createdAt: new Date().toISOString()
  };
}

/**
 * 校验并归一化一条规则（修正非法字段，回退默认值）。
 *
 * @param {any} raw
 * @returns {ReminderRule}
 */
export function normalizeRule(raw) {
  const r = raw || {};
  const type = ['before_expiry', 'on_expiry', 'after_expiry'].includes(r.type)
    ? r.type
    : 'before_expiry';
  const unit = r.unit === 'hours' ? 'hours' : 'days';
  const rawVal = r.value === '' || r.value === null || r.value === undefined ? NaN : Number(r.value);
  const value = type === 'on_expiry' ? 0 : Number.isFinite(rawVal) && rawVal >= 0 ? Math.floor(rawVal) : 0;
  const rawInterval =
    r.repeatInterval === '' || r.repeatInterval === null || r.repeatInterval === undefined
      ? NaN
      : Number(r.repeatInterval);
  const repeatInterval =
    type === 'after_expiry' && Number.isFinite(rawInterval) && rawInterval > 0
      ? Math.floor(rawInterval)
      : null;
  const repeatUntil = ['renewed', 'acknowledged', 'never'].includes(r.repeatUntil)
    ? r.repeatUntil
    : 'renewed';
  return {
    id: typeof r.id === 'string' && r.id !== '' ? r.id : makeRuleId(),
    type,
    value,
    unit,
    repeatInterval,
    repeatUntil,
    isEnabled: r.isEnabled !== false,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString()
  };
}

/**
 * 读取订阅提醒规则原始状态：
 * - key 不存在（旧版迁移前订阅）返回 null，调用方可回退 legacyFieldToRule；
 * - key 存在但为空数组 []（用户主动清空/静音所有规则）返回 []。
 *
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string} subId
 * @returns {Promise<ReminderRule[] | null>}
 */
export async function listForSubscriptionRaw(env, subId) {
  const raw = await env.SUBSCRIPTIONS_KV.get(KEY_PREFIX + subId);
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.map(normalizeRule);
  } catch {
    return null;
  }
}

/**
 * 读取一个订阅的所有提醒规则。
 *
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string} subId
 * @returns {Promise<ReminderRule[]>}
 */
export async function listForSubscription(env, subId) {
  const list = await listForSubscriptionRaw(env, subId);
  return list || [];
}

/**
 * 读取规则索引缓存（{ [subId]: ReminderRule[] }）。缺失或损坏返回 null。
 *
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @returns {Promise<Record<string, ReminderRule[]> | null>}
 */
async function readRulesMap(env) {
  try {
    const raw = await env.SUBSCRIPTIONS_KV.get(KEY_RULES_MAP);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * 批量读取多个订阅的提醒规则（原始语义，缺失 key 返回 null）。
 *
 * 优先读取单 key 索引缓存 reminder_rules_map（1 次 KV 读代替 N 次）；
 * 缓存缺失的订阅回退逐条读取并顺手补齐缓存，保证与逐条读取语义一致。
 *
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string[]} subIds
 * @returns {Promise<Array<ReminderRule[] | null>>}
 */
export async function listAllForSubscriptions(env, subIds) {
  const ids = Array.isArray(subIds)
    ? subIds.filter((id) => typeof id === 'string' && id !== '')
    : [];
  if (ids.length === 0) return [];

  const map = (await readRulesMap(env)) || {};
  const results = new Array(ids.length).fill(null);
  /** @type {number[]} */
  const missingIdx = [];
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (Object.prototype.hasOwnProperty.call(map, id)) {
      const raw = map[id];
      if (Array.isArray(raw)) {
        results[i] = raw.map(normalizeRule);
      } else {
        missingIdx.push(i);
      }
    } else {
      missingIdx.push(i);
    }
  }

  if (missingIdx.length > 0) {
    const fetched = await Promise.all(
      missingIdx.map(async (i) => {
        const raw = await env.SUBSCRIPTIONS_KV.get(KEY_PREFIX + ids[i]);
        if (raw === null) return null;
        try {
          const parsed = JSON.parse(raw);
          return Array.isArray(parsed) ? parsed.map(normalizeRule) : null;
        } catch {
          return null;
        }
      })
    );
    /** @type {Record<string, ReminderRule[]>} */
    const backfill = {};
    missingIdx.forEach((idx, j) => {
      const rules = fetched[j];
      results[idx] = rules;
      if (rules !== null) backfill[ids[idx]] = rules;
    });
    if (Object.keys(backfill).length > 0) {
      try {
        await withKvLock(env, RULES_MAP_LOCK, async () => {
          const latest = (await readRulesMap(env)) || {};
          const merged = { ...latest, ...backfill };
          await env.SUBSCRIPTIONS_KV.put(KEY_RULES_MAP, JSON.stringify(merged));
        });
      } catch (err) {
        console.warn('[reminders] 回填规则索引缓存失败（不影响读取）:', err);
      }
    }
  }

  return results;
}

/**
 * 批量整体替换多个订阅的提醒规则：写各 reminder_rules:{id} 并一次性更新索引缓存。
 *
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {Array<{ subId: string, rules: ReminderRule[] | any[] }>} entries
 */
export async function replaceManyForSubscriptions(env, entries) {
  const valid = (Array.isArray(entries) ? entries : [])
    .filter((e) => e && typeof e.subId === 'string' && e.subId !== '')
    .map((e) => ({
      subId: e.subId,
      rules: Array.isArray(e.rules) ? e.rules.map(normalizeRule) : []
    }));
  if (valid.length === 0) return;

  await Promise.all(
    valid.map((e) =>
      env.SUBSCRIPTIONS_KV.put(KEY_PREFIX + e.subId, JSON.stringify(e.rules))
    )
  );

  try {
    await withKvLock(env, RULES_MAP_LOCK, async () => {
      const latest = (await readRulesMap(env)) || {};
      for (const e of valid) latest[e.subId] = e.rules;
      await env.SUBSCRIPTIONS_KV.put(KEY_RULES_MAP, JSON.stringify(latest));
    });
  } catch (err) {
    console.warn('[reminders] 更新规则索引缓存失败（不影响单条读取）:', err);
  }
}

/**
 * 整体替换某订阅的提醒规则（CRUD 都基于此）。
 *
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string} subId
 * @param {ReminderRule[]} rules
 */
export async function replaceForSubscription(env, subId, rules) {
  await replaceManyForSubscriptions(env, [{ subId, rules: Array.isArray(rules) ? rules : [] }]);
}

/**
 * 添加单条规则。
 *
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string} subId
 * @param {Partial<ReminderRule>} rule
 * @returns {Promise<ReminderRule>}
 */
export async function addRule(env, subId, rule) {
  return withKvLock(env, `rules:${subId}`, async () => {
    const list = await listForSubscription(env, subId);
    const normalized = normalizeRule({ ...rule, id: rule.id || makeRuleId() });
    list.push(normalized);
    await replaceForSubscription(env, subId, list);
    return normalized;
  });
}

/**
 * 更新单条规则。
 *
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string} subId
 * @param {string} ruleId
 * @param {Partial<ReminderRule>} patch
 * @returns {Promise<ReminderRule|null>}
 */
export async function updateRule(env, subId, ruleId, patch) {
  return withKvLock(env, `rules:${subId}`, async () => {
    const list = await listForSubscription(env, subId);
    const idx = list.findIndex((r) => r.id === ruleId);
    if (idx === -1) return null;
    list[idx] = normalizeRule({ ...list[idx], ...patch, id: ruleId });
    await replaceForSubscription(env, subId, list);
    return list[idx];
  });
}

/**
 * 删除单条规则。
 *
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string} subId
 * @param {string} ruleId
 * @returns {Promise<boolean>}
 */
export async function deleteRule(env, subId, ruleId) {
  return withKvLock(env, `rules:${subId}`, async () => {
    const list = await listForSubscription(env, subId);
    const next = list.filter((r) => r.id !== ruleId);
    if (next.length === list.length) return false;
    await replaceForSubscription(env, subId, next);
    return true;
  });
}

/**
 * 删除某订阅的所有规则（订阅被删除时联动清理）。
 *
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string} subId
 */
export async function clearForSubscription(env, subId) {
  await clearManyForSubscriptions(env, [subId]);
}

/**
 * 批量删除多个订阅的所有规则（同时清理索引缓存条目）。
 *
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string[]} subIds
 */
export async function clearManyForSubscriptions(env, subIds) {
  const ids = (Array.isArray(subIds) ? subIds : []).filter(
    (id) => typeof id === 'string' && id !== ''
  );
  if (ids.length === 0) return;
  await Promise.all(ids.map((id) => env.SUBSCRIPTIONS_KV.delete(KEY_PREFIX + id)));
  try {
    const current = await readRulesMap(env);
    if (!current) return;
    const hasAny = ids.some((id) => Object.prototype.hasOwnProperty.call(current, id));
    if (!hasAny) return;
    await withKvLock(env, RULES_MAP_LOCK, async () => {
      const latest = await readRulesMap(env);
      if (!latest) return;
      let changed = false;
      for (const id of ids) {
        if (Object.prototype.hasOwnProperty.call(latest, id)) {
          delete latest[id];
          changed = true;
        }
      }
      if (changed) {
        await env.SUBSCRIPTIONS_KV.put(KEY_RULES_MAP, JSON.stringify(latest));
      }
    });
  } catch (err) {
    console.warn('[reminders] 清理规则索引缓存失败（不影响单条读取）:', err);
  }
}

/**
 * 从多规则推导列表展示用的 legacy 单点字段（兼容旧 UI / 通知正文）。
 * 优先取已启用的 before_expiry 中 value 最大的一条；否则 on_expiry；否则首条启用规则。
 *
 * @param {ReminderRule[]} rules
 * @returns {{ unit: 'day'|'hour', value: number }}
 */
export function deriveLegacyFromRules(rules) {
  const list = Array.isArray(rules) ? rules.filter((r) => r && r.isEnabled !== false) : [];
  if (list.length === 0) return { unit: 'day', value: 7 };

  const befores = list.filter((r) => r.type === 'before_expiry');
  if (befores.length > 0) {
    const toHours = (r) => Number(r.value) * (r.unit === 'hours' ? 1 : 24);
    const sorted = [...befores].sort((a, b) => toHours(b) - toHours(a));
    const top = sorted[0];
    const unit = top.unit === 'hours' ? 'hour' : 'day';
    return { unit, value: Number.isFinite(top.value) ? top.value : 7 };
  }

  const on = list.find((r) => r.type === 'on_expiry');
  if (on) return { unit: 'day', value: 0 };

  const first = list[0];
  const unit = first.unit === 'hours' ? 'hour' : 'day';
  return { unit, value: Number.isFinite(first.value) ? first.value : 7 };
}

/**
 * 生成列表「提醒」列摘要文案（多规则）。
 *
 * @param {ReminderRule[]} rules
 * @returns {string}
 */
export function formatRulesSummary(rules) {
  const list = Array.isArray(rules) ? rules.filter((r) => r && r.isEnabled !== false) : [];
  if (list.length === 0) return '未设置提醒';

  /** @type {string[]} */
  const parts = [];
  const beforeDays = Array.from(
    new Set(
      list
        .filter((r) => r.type === 'before_expiry' && r.unit !== 'hours')
        .map((r) => r.value)
        .filter((v) => Number.isFinite(v) && v > 0)
    )
  ).sort((a, b) => b - a);
  const beforeHours = Array.from(
    new Set(
      list
        .filter((r) => r.type === 'before_expiry' && r.unit === 'hours')
        .map((r) => r.value)
        .filter((v) => Number.isFinite(v) && v > 0)
    )
  ).sort((a, b) => b - a);

  if (beforeDays.length > 0) {
    parts.push(`提前 ${beforeDays.join('/')} 天`);
  }
  if (beforeHours.length > 0) {
    parts.push(`提前 ${beforeHours.join('/')} 小时`);
  }
  if (list.some((r) => r.type === 'on_expiry' || (r.type === 'before_expiry' && r.value === 0))) {
    parts.push('到期当天');
  }
  const after = list.find((r) => r.type === 'after_expiry');
  if (after) {
    const interval = after.repeatInterval && after.repeatInterval > 0 ? after.repeatInterval : 24;
    parts.push(`到期后每 ${interval} 小时`);
  }

  return parts.length > 0 ? parts.join(' · ') : '未设置提醒';
}

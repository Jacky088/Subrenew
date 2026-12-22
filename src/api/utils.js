import { redactSecrets } from '../services/notify/channel.js';

const CATEGORY_SEPARATOR_REGEX = /[\/，,\s]+/;

function getCookieValue(cookieString, key) {
  if (!cookieString || !key) return null;
  const pairs = String(cookieString).split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const name = pair.slice(0, idx).trim();
    if (name === key) {
      return pair.slice(idx + 1).trim();
    }
  }
  return null;
}

function generateRandomSecret() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*';
  const buffer = new Uint8Array(64);
  crypto.getRandomValues(buffer);
  let result = '';
  for (let i = 0; i < buffer.length; i++) {
    result += chars.charAt(buffer[i] % chars.length);
  }
  return result;
}

/**
 * 安全解析 JSON 请求体为普通对象，避免 null / 数组 / 语法错误导致 500。
 *
 * @param {Request} request
 * @returns {Promise<{ ok: true, data: Record<string, any> } | { ok: false }>}
 */
async function parseJsonObject(request) {
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { ok: false };
    }
    return { ok: true, data: body };
  } catch {
    return { ok: false };
  }
}

function extractTagsFromSubscriptions(subscriptions = []) {
  const tagSet = new Set();
  (subscriptions || []).forEach(sub => {
    if (!sub || typeof sub !== 'object') return;
    if (Array.isArray(sub.tags)) {
      sub.tags.forEach(tag => {
        if (typeof tag === 'string' && tag.trim().length > 0) {
          tagSet.add(tag.trim());
        }
      });
    }
    if (typeof sub.category === 'string') {
      sub.category.split(CATEGORY_SEPARATOR_REGEX)
        .map(tag => tag.trim())
        .filter(tag => tag.length > 0)
        .forEach(tag => tagSet.add(tag));
    }
    if (typeof sub.customType === 'string' && sub.customType.trim().length > 0) {
      tagSet.add(sub.customType.trim());
    }
  });
  return Array.from(tagSet);
}

function sanitizeNotificationHours(input) {
  const raw = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[,，\s]+/)
      : [];

  const seen = new Set();
  const result = [];
  for (const item of raw) {
    const value = String(item ?? '').trim();
    if (!value) continue;
    const upperValue = value.toUpperCase();
    if (upperValue === '*' || upperValue === 'ALL') {
      if (!seen.has('*')) {
        seen.add('*');
        result.push('*');
      }
      continue;
    }
    if (!/^\d+$/.test(upperValue)) {
      // 忽略非法非数字项，避免误输字符导致整个通知窗口永久失效
      continue;
    }
    const numeric = Number(upperValue);
    if (Number.isFinite(numeric)) {
      const normalized = String(Math.max(0, Math.min(23, Math.floor(numeric)))).padStart(2, '0');
      if (!seen.has(normalized)) {
        seen.add(normalized);
        result.push(normalized);
      }
    }
  }
  return result;
}

/**
 * 对异常文案做密钥脱敏，保留可读诊断信息但避免泄露 Token/URL 凭证。
 * @param {any} error
 * @param {any} env
 */
async function safeErrorMessage(error, env) {
  const raw = error && error.message ? String(error.message) : String(error ?? '服务异常');
  if (!env || !env.SUBSCRIPTIONS_KV) return raw;
  try {
    const { getConfig } = await import('../data/config.js');
    return redactSecrets(raw, await getConfig(env));
  } catch {
    return raw;
  }
}

export {
  CATEGORY_SEPARATOR_REGEX,
  getCookieValue,
  generateRandomSecret,
  parseJsonObject,
  extractTagsFromSubscriptions,
  sanitizeNotificationHours,
  safeErrorMessage
};

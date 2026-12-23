// @ts-check
/**
 * 管理员密码强度校验（前后端共用同一套规则）
 *
 * 规则：
 * - 长度 8–64 位
 * - 允许常见可打印字符，但不能包含空白字符
 * - 必须同时包含字母和数字
 * - 不能使用默认密码 password
 * - 不能与用户名相同，也不能与当前密码相同
 */

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 64;
export const PASSWORD_POLICY_HINT =
  '8–64 位，需同时包含字母和数字，不能包含空格，不能使用默认密码或与用户名相同';

/**
 * @param {string} password
 * @param {{ username?: string, currentPassword?: string }} [context]
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
export function validateNewPassword(password, context = {}) {
  const pwd = typeof password === 'string' ? password : '';
  const username = typeof context.username === 'string' ? context.username.trim() : '';
  const currentPassword =
    typeof context.currentPassword === 'string' ? context.currentPassword : '';

  if (!pwd) {
    return { ok: false, message: '请输入新密码' };
  }
  if (pwd.length < PASSWORD_MIN_LENGTH || pwd.length > PASSWORD_MAX_LENGTH) {
    return {
      ok: false,
      message: `新密码长度需为 ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} 位`
    };
  }
  if (/\s/.test(pwd)) {
    return { ok: false, message: '新密码不能包含空格' };
  }
  if (pwd.toLowerCase() === 'password') {
    return { ok: false, message: '新密码不能使用默认密码' };
  }
  if (username && pwd === username) {
    return { ok: false, message: '新密码不能与用户名相同' };
  }
  if (currentPassword && pwd === currentPassword) {
    return { ok: false, message: '新密码不能与当前密码相同' };
  }
  if (!/[A-Za-z]/.test(pwd) || !/\d/.test(pwd)) {
    return { ok: false, message: '新密码必须同时包含字母和数字' };
  }
  return { ok: true };
}

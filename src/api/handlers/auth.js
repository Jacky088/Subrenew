import { generateJWT, verifyJWT, constantTimeEqual } from '../../core/auth.js';
import { getConfig, setConfig } from '../../data/config.js';
import { getCookieValue, parseJsonObject, generateRandomSecret, safeErrorMessage } from '../utils.js';
import { withKvLock } from '../../data/kv-lock.js';
import { validateNewPassword } from '../../core/password.js';

const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 300; // 5 分钟

/**
 * 是否仍在使用初始化默认密码（admin / password 中的 password）。
 * @param {any} config
 * @returns {boolean}
 */
function isDefaultAdminPassword(config) {
  return String(config && config.ADMIN_PASSWORD !== undefined ? config.ADMIN_PASSWORD : '') === 'password';
}

function getClientIp(request) {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp) return cfIp.trim();
  const xff = request.headers.get('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim() || 'unknown';
  return 'unknown';
}

function buildAuthCookie(token) {
  return 'token=' + token + '; HttpOnly; Secure; Path=/; SameSite=Strict; Max-Age=86400';
}

async function checkRateLimit(env, ip) {
  const key = `login_attempts:${ip}`;
  const raw = await env.SUBSCRIPTIONS_KV.get(key);
  const attempts = raw ? parseInt(raw, 10) : 0;
  return attempts >= MAX_LOGIN_ATTEMPTS;
}

async function recordFailedAttempt(env, ip) {
  const key = `login_attempts:${ip}`;
  return withKvLock(env, key, async () => {
    const raw = await env.SUBSCRIPTIONS_KV.get(key);
    const attempts = (raw ? parseInt(raw, 10) : 0) + 1;
    await env.SUBSCRIPTIONS_KV.put(key, String(attempts), { expirationTtl: LOCKOUT_SECONDS });
    return attempts;
  });
}

async function clearAttempts(env, ip) {
  await env.SUBSCRIPTIONS_KV.delete(`login_attempts:${ip}`);
}

async function handleLogin(request, env) {
  const ip = getClientIp(request);

  if (await checkRateLimit(env, ip)) {
    return new Response(
      JSON.stringify({ success: false, message: '登录尝试过多，请 5 分钟后再试' }),
      { status: 429, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const parsed = await parseJsonObject(request);
  if (!parsed.ok) {
    return new Response(
      JSON.stringify({ success: false, message: '请求格式错误' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }
  const body = parsed.data;
  const username = typeof body.username === 'string' ? body.username : '';
  const password = typeof body.password === 'string' ? body.password : '';

  const config = await getConfig(env);
  const userOk = await constantTimeEqual(username, String(config.ADMIN_USERNAME || ''));
  const passOk = await constantTimeEqual(password, String(config.ADMIN_PASSWORD || ''));

  if (userOk && passOk) {
    await clearAttempts(env, ip);
    const token = await generateJWT(username, config.JWT_SECRET);
    const mustChangePassword = isDefaultAdminPassword(config);

    return new Response(
      JSON.stringify({ success: true, mustChangePassword }),
      {
        headers: {
          'Content-Type': 'application/json',
          'Set-Cookie': buildAuthCookie(token)
        }
      }
    );
  }

  const attempts = await recordFailedAttempt(env, ip);
  const remaining = MAX_LOGIN_ATTEMPTS - attempts;
  const message = remaining > 0
    ? `用户名或密码错误（还可尝试 ${remaining} 次）`
    : '登录尝试过多，请 5 分钟后再试';

  return new Response(
    JSON.stringify({ success: false, message }),
    { status: remaining > 0 ? 200 : 429, headers: { 'Content-Type': 'application/json' } }
  );
}

function handleLogout() {
  return new Response('', {
    status: 302,
    headers: {
      'Location': '/',
      'Set-Cookie': 'token=; HttpOnly; Secure; Path=/; SameSite=Strict; Max-Age=0'
    }
  });
}

/**
 * 修改管理员密码（默认密码强制修改流程使用）。
 * 成功后轮换 JWT_SECRET 并重新签发当前会话 Cookie，旧会话立即失效。
 *
 * @param {Request} request
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 */
async function handleChangePassword(request, env) {
  try {
    const parsed = await parseJsonObject(request);
    if (!parsed.ok) {
      return new Response(
        JSON.stringify({ success: false, message: '请求体不是合法 JSON 对象' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = parsed.data;
    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';
    const hasConfirm =
      body.confirmPassword !== undefined && body.confirmPassword !== null;
    const confirmPassword = hasConfirm ? String(body.confirmPassword).trim() : '';

    const config = await getConfig(env);
    const storedPassword = String(config.ADMIN_PASSWORD || '');

    if (!currentPassword) {
      return new Response(
        JSON.stringify({ success: false, message: '请输入当前密码' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (!(await constantTimeEqual(currentPassword, storedPassword))) {
      return new Response(
        JSON.stringify({ success: false, message: '当前密码不正确' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const validation = validateNewPassword(newPassword, {
      username: config.ADMIN_USERNAME,
      currentPassword: storedPassword
    });
    if (!validation.ok) {
      return new Response(
        JSON.stringify({ success: false, message: validation.message }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (!hasConfirm || !confirmPassword) {
      return new Response(
        JSON.stringify({ success: false, message: '请再次输入新密码' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (newPassword !== confirmPassword) {
      return new Response(
        JSON.stringify({ success: false, message: '两次输入的新密码不一致' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const nextConfig = {
      ...config,
      ADMIN_PASSWORD: newPassword,
      JWT_SECRET: generateRandomSecret()
    };
    await setConfig(env, nextConfig);
    const token = await generateJWT(nextConfig.ADMIN_USERNAME, nextConfig.JWT_SECRET);
    return new Response(JSON.stringify({ success: true, message: '密码修改成功' }), {
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': buildAuthCookie(token)
      }
    });
  } catch (error) {
    console.error('[auth] 修改密码失败:', error);
    return new Response(
      JSON.stringify({ success: false, message: '修改密码失败: ' + (await safeErrorMessage(error, env)) }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

async function getUserFromRequest(request, env, preloadedConfig = null) {
  const token = getCookieValue(request.headers.get('Cookie'), 'token');
  const config = preloadedConfig || (await getConfig(env));
  const payload = token ? await verifyJWT(token, config.JWT_SECRET) : null;
  const user =
    payload && payload.username === config.ADMIN_USERNAME ? payload : null;
  return { user, config };
}

export {
  handleLogin,
  handleLogout,
  handleChangePassword,
  isDefaultAdminPassword,
  getUserFromRequest,
  buildAuthCookie
};

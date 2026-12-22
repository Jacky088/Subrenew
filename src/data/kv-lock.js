// @ts-check
/**
 * 基于 KV 的轻量租约锁（best-effort）
 *
 * KV 无 CAS，无法做到严格互斥；本锁通过 owner token + 读后校验 +
 * 有限重试，显著降低并发读写索引/规则/配置时的丢更新概率，
 * 且在无法获取锁时仍执行操作以保证可用性（不改变既有功能）。
 */

const DEFAULT_TTL_SEC = 60; // Cloudflare KV 要求 expirationTtl >= 60
const DEFAULT_ATTEMPTS = 3;

/**
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string} name 锁名（不含前缀）
 * @param {() => Promise<any>} fn
 * @param {{ ttlSec?: number, attempts?: number }} [opts]
 */
export async function withKvLock(env, name, fn, opts = {}) {
  const key = `kv_lock:${name}`;
  const ttlSec = Math.max(60, opts.ttlSec || DEFAULT_TTL_SEC);
  const attempts = Math.max(1, opts.attempts || DEFAULT_ATTEMPTS);
  const owner = crypto.randomUUID();

  for (let i = 0; i < attempts; i++) {
    try {
      const existing = await env.SUBSCRIPTIONS_KV.get(key);
      if (!existing) {
        await env.SUBSCRIPTIONS_KV.put(key, owner, { expirationTtl: ttlSec });
        const current = await env.SUBSCRIPTIONS_KV.get(key);
        if (current === owner) {
          try {
            return await fn();
          } finally {
            try {
              const now = await env.SUBSCRIPTIONS_KV.get(key);
              if (now === owner) await env.SUBSCRIPTIONS_KV.delete(key);
            } catch (err) {
              console.warn(`[kv-lock] 释放 ${name} 失败（TTL ${ttlSec}s 自动过期）:`, err);
            }
          }
        }
      }
    } catch (err) {
      console.warn(`[kv-lock] 获取 ${name} 异常:`, err);
      break;
    }
    // 短暂随机退避，缓解同 isolate 并发争抢
    await new Promise((resolve) => setTimeout(resolve, 15 + Math.floor(Math.random() * 25)));
  }

  // 锁不可用时降级直接执行，避免请求失败
  return fn();
}

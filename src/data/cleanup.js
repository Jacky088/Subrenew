// @ts-check
/**
 * 订阅运行时键清理（去重 / 到期后提醒频率），避免订阅 ID 复用时抑制提醒。
 * 通知历史与调度日志属于审计记录，不做清理。
 */

/**
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string} subId
 */
export async function cleanupSubscriptionRuntimeKeys(env, subId) {
  if (!subId) return;
  const prefixes = [`notify_dedupe:${subId}:`, `notify_lastfire:${subId}:`];
  for (const prefix of prefixes) {
    let cursor;
    do {
      const res = await env.SUBSCRIPTIONS_KV.list({ prefix, cursor, limit: 1000 });
      if (res.keys.length > 0) {
        await Promise.all(res.keys.map((k) => env.SUBSCRIPTIONS_KV.delete(k.name)));
      }
      cursor = res.list_complete ? undefined : res.cursor;
    } while (cursor);
  }
}

/** CodeWiki 统一日志前缀，方便在 API 终端过滤 */

const lastByKey = new Map<string, { at: number; msg: string }>();

export function cwLog(...parts: unknown[]) {
  console.info('[code-wiki]', ...parts);
}

export function cwWarn(...parts: unknown[]) {
  console.warn('[code-wiki]', ...parts);
}

export function cwError(...parts: unknown[]) {
  console.error('[code-wiki]', ...parts);
}

/**
 * 进度类日志：同 key 在 minIntervalMs 内相同文案不重复打；文案变化立即打。
 */
export function cwProgress(key: string, msg: string, minIntervalMs = 4000) {
  const now = Date.now();
  const prev = lastByKey.get(key);
  if (prev && prev.msg === msg && now - prev.at < minIntervalMs) return;
  lastByKey.set(key, { at: now, msg });
  cwLog(msg);
}

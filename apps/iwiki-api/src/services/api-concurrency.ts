import type { RequestHandler } from 'express';
import { db } from '../db/init.js';

const SETTINGS_KEY = 'api_max_concurrent';
const DEFAULT_MAX = 32;
const MIN_MAX = 1;
const HARD_MAX = 256;

/** 排队上限：超过直接 503，避免雪崩式的无限排队与内存增长 */
const DEFAULT_QUEUE_LIMIT = 1000;
/** 排队等待上限：等太久不如让客户端重试，避免请求长时间挂住连接 */
const DEFAULT_QUEUE_TIMEOUT_MS = 15_000;

let inFlight = 0;
let waitQueue: Waiter[] = [];

interface Waiter {
  grant: () => void;
  timer: ReturnType<typeof setTimeout> | null;
  cancelled: boolean;
}

/** 排队被拒/超时的信号：由中间件翻译成 503 */
export class ApiQueueError extends Error {
  constructor(
    readonly kind: 'full' | 'timeout',
    message: string
  ) {
    super(message);
    this.name = 'ApiQueueError';
  }
}

const queueStats = { rejectedFull: 0, rejectedTimeout: 0 };

export function getApiQueueLimit(): number {
  const n = Number(process.env.API_MAX_QUEUE);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_QUEUE_LIMIT;
}

export function getApiQueueTimeoutMs(): number {
  const n = Number(process.env.API_QUEUE_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 100 ? Math.floor(n) : DEFAULT_QUEUE_TIMEOUT_MS;
}

function getDbSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  const value = row?.value?.trim();
  return value || null;
}

export function getApiMaxConcurrent(): number {
  const fromEnv = Number(process.env.API_MAX_CONCURRENT);
  if (Number.isFinite(fromEnv) && fromEnv >= MIN_MAX) {
    return Math.min(HARD_MAX, Math.floor(fromEnv));
  }
  const raw = getDbSetting(SETTINGS_KEY);
  const n = raw ? Number(raw) : DEFAULT_MAX;
  if (!Number.isFinite(n) || n < MIN_MAX) return DEFAULT_MAX;
  return Math.min(HARD_MAX, Math.floor(n));
}

export function setApiMaxConcurrent(value: number, updatedBy: string | null) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < MIN_MAX || n > HARD_MAX) {
    throw new Error(`并发上限须为 ${MIN_MAX}–${HARD_MAX} 的整数`);
  }
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at,
       updated_by = excluded.updated_by`
  ).run(SETTINGS_KEY, String(n), now, updatedBy);
  return n;
}

export function getApiConcurrencyStatus() {
  return {
    maxConcurrent: getApiMaxConcurrent(),
    inFlight,
    queued: waitQueue.length,
    queueLimit: getApiQueueLimit(),
    queueTimeoutMs: getApiQueueTimeoutMs(),
    ...queueStats,
    envLocked: Boolean(process.env.API_MAX_CONCURRENT?.trim()),
  };
}

function acquire(): Promise<void> {
  if (inFlight < getApiMaxConcurrent()) {
    inFlight += 1;
    return Promise.resolve();
  }
  if (waitQueue.length >= getApiQueueLimit()) {
    queueStats.rejectedFull += 1;
    return Promise.reject(new ApiQueueError('full', '服务器繁忙，请稍后重试'));
  }
  return new Promise((resolve, reject) => {
    const waiter: Waiter = {
      cancelled: false,
      timer: null,
      grant: () => {
        inFlight += 1;
        resolve();
      },
    };
    waiter.timer = setTimeout(() => {
      waiter.cancelled = true;
      queueStats.rejectedTimeout += 1;
      const idx = waitQueue.indexOf(waiter);
      if (idx >= 0) waitQueue.splice(idx, 1);
      reject(new ApiQueueError('timeout', '排队等待超时，请稍后重试'));
    }, getApiQueueTimeoutMs());
    waitQueue.push(waiter);
  });
}

function release() {
  inFlight = Math.max(0, inFlight - 1);
  for (;;) {
    const next = waitQueue.shift();
    if (!next) return;
    // 已超时退出排队的等待者直接跳过，否则会把名额让给一个已经返回 503 的请求
    if (next.cancelled) continue;
    if (next.timer) clearTimeout(next.timer);
    next.grant();
    return;
  }
}

/** 全局限流：健康检查除外。超出上限的请求排队等待。 */
export const apiConcurrencyMiddleware: RequestHandler = (req, res, next) => {
  if (req.path === '/health' || req.path === '/api/health') {
    next();
    return;
  }

  let released = false;
  const done = () => {
    if (released) return;
    released = true;
    release();
  };

  void acquire()
    .then(() => {
      res.on('finish', done);
      res.on('close', done);
      next();
    })
    .catch((err) => {
      if (err instanceof ApiQueueError) {
        // 未拿到名额：不能调 release()，否则会把并发计数减错
        if (!res.headersSent) {
          res.setHeader('Retry-After', '2');
          res.status(503).json({
            error: err.message,
            code: err.kind === 'full' ? 'queue_full' : 'queue_timeout',
          });
        }
        return;
      }
      next(err);
    });
};

import { isSsoConfigured, ssoConfig } from '../config/sso.js';

/** 探测 discovery 的超时；UniSSO 正常时通常 <100ms */
const PROBE_TIMEOUT_MS = 2_000;
/** 探测结果缓存，避免每个登录请求都打 UniSSO */
const CACHE_TTL_MS = 30_000;
/** 连续失败达到该次数才进入兜底模式，避免一次网络抖动就放开本地登录 */
const FAILURE_THRESHOLD = 3;

export type SsoAvailability = {
  /** true = 登录页改用本地备用密码登录 */
  fallback: boolean;
  consecutiveFailures: number;
  checkedAt: number;
  lastError: string;
};

let state: SsoAvailability = {
  fallback: false,
  consecutiveFailures: 0,
  checkedAt: 0,
  lastError: '',
};
let inflight: Promise<SsoAvailability> | null = null;

async function probe(): Promise<void> {
  const res = await fetch(ssoConfig.discoveryUrl, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`discovery HTTP ${res.status}`);
  const doc = (await res.json()) as { authorization_endpoint?: unknown };
  if (typeof doc.authorization_endpoint !== 'string' || !doc.authorization_endpoint) {
    throw new Error('discovery 文档缺少 authorization_endpoint');
  }
}

function snapshot(): SsoAvailability {
  return { ...state };
}

/**
 * UniSSO 可用性：连续 3 次 discovery 失败进入兜底，探测成功立即恢复主模式。
 * 结果缓存 30s；并发请求共用同一次探测。
 */
export async function getSsoAvailability(forceRefresh = false): Promise<SsoAvailability> {
  if (!isSsoConfigured()) {
    state = {
      fallback: true,
      consecutiveFailures: state.consecutiveFailures,
      checkedAt: Date.now(),
      lastError: 'UniSSO 未配置',
    };
    return snapshot();
  }

  if (!forceRefresh && Date.now() - state.checkedAt < CACHE_TTL_MS) return snapshot();
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      await probe();
      state.consecutiveFailures = 0;
      state.fallback = false;
      state.lastError = '';
    } catch (e) {
      state.consecutiveFailures += 1;
      if (state.consecutiveFailures >= FAILURE_THRESHOLD) state.fallback = true;
      state.lastError = e instanceof Error ? e.message : 'UniSSO 探测失败';
    }
    state.checkedAt = Date.now();
    return snapshot();
  })().finally(() => {
    inflight = null;
  });

  return inflight;
}

/** 测试隔离：清空探测状态 */
export function resetSsoHealthForTests() {
  state = { fallback: false, consecutiveFailures: 0, checkedAt: 0, lastError: '' };
  inflight = null;
}

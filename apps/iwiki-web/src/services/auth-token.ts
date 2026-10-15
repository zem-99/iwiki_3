/**
 * 登录令牌存取。
 *
 * 单独成模块是为了让「只想知道当前账号」的缓存层（课程上下文 / 课程库 / 资料广场）
 * 不必 import 整个 `services/api` —— 后者会连带拉进 UI 组件，令纯逻辑的单元测试
 * 变成必须编译 .vue 才能跑。`services/api` 从这里取用并原样再导出，保持既有调用点不变。
 */
const TOKEN_KEY = 'iwiki-token';

/** 缓存层在纯 Node（无 localStorage）下也要能跑，因此统一做存在性兜底。 */
const storage = (): Storage | null => (typeof localStorage === 'undefined' ? null : localStorage);

export function getToken(): string | null {
  return storage()?.getItem(TOKEN_KEY) ?? null;
}

export function setToken(token: string): void {
  storage()?.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  storage()?.removeItem(TOKEN_KEY);
}

type SessionExpiredHandler = () => void;
const sessionExpiredHandlers = new Set<SessionExpiredHandler>();
/** 防止「失效 → 登出 → 再请求 → 又失效」的回调风暴 */
let notifying = false;

/**
 * 注册「登录态已失效」回调（api 层收到 401 时触发），返回取消注册的函数。
 *
 * 会话 token 现在会过期（30 天滑动）也可被吊销，所以「本地还存着 token」不再等于
 * 「登录有效」——必须有一条把失效凭证清掉的通路，否则界面看着像登录、处处报错。
 */
export function onSessionExpired(handler: SessionExpiredHandler): () => void {
  sessionExpiredHandlers.add(handler);
  return () => sessionExpiredHandlers.delete(handler);
}

export function notifySessionExpired(): void {
  if (notifying) return;
  notifying = true;
  try {
    for (const handler of [...sessionExpiredHandlers]) {
      try {
        handler();
      } catch {
        /* 单个回调失败不影响其它 */
      }
    }
  } finally {
    notifying = false;
  }
}

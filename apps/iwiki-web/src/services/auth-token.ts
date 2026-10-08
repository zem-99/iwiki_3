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

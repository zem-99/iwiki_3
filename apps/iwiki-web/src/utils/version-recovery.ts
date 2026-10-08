import type { Router } from 'vue-router';

/**
 * 版本切换自愈。
 *
 * 单页应用只在整页加载时取一次入口 HTML，之后一直跑当时那份 JS。部署新版本后，
 * 旧标签页里的应用仍然可以继续运行（服务器上旧 hash 的 chunk 可能还在），用户就会
 * 先看到旧界面、再突然跳回新版；等到旧 chunk 被清掉时，点击又只会得到
 * “Failed to fetch dynamically imported module”，页面卡死在旧视图。
 *
 * 处理方式（Vite 官方推荐做法）：懒加载 chunk 失败 = 说明手上的版本已经失效，
 * 立刻整页重载一次，拿到新版本；10 秒内只允许自动重载一次，避免部署本身出错时
 * 陷入刷新死循环。
 */
const RELOAD_GUARD_KEY = 'iwiki-version-reload-at';
const RELOAD_GUARD_MS = 10_000;

const CHUNK_ERROR_PATTERN = /dynamically imported module|Importing a module script failed|Loading chunk|Loading CSS chunk|error loading dynamically imported module/i;

export function isChunkLoadError(error: unknown): boolean {
  return CHUNK_ERROR_PATTERN.test(String((error as { message?: string })?.message ?? error ?? ''));
}

/** 尝试自动重载；处于保护窗口内（刚重载过）则跳过 */
export function reloadOnceForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) ?? '');
    if (Number.isFinite(last) && last > 0 && Date.now() - last < RELOAD_GUARD_MS) return false;
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // 隐私模式 / 存储被禁用：不做二次保护，但也不阻塞重载
  }
  window.location.reload();
  return true;
}

export function installVersionRecovery(router: Router): void {
  // Vite >= 5.1：入口或懒加载 chunk 拉取失败时派发该事件
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    reloadOnceForNewVersion();
  });
  // 路由级懒加载（import() 组件）失败走这里
  router.onError((error) => {
    if (isChunkLoadError(error)) reloadOnceForNewVersion();
  });
}

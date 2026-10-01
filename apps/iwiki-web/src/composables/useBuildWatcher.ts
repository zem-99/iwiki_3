import { onBeforeUnmount, onMounted, ref } from 'vue';

/**
 * 前端版本提醒。
 *
 * 单页应用只在整页加载时取一次入口 HTML，之后一直跑当时那份 JS。
 * 反复部署的迭代期里，用户不刷新就会一直看到旧界面，误以为改动没生效。
 * 这里在窗口重新获得焦点时比对入口脚本指纹，发现新版本就提示刷新。
 */

/** 当前正在运行的入口脚本路径（vite 产物形如 ./assets/index-<hash>.js） */
function currentEntry(): string {
  const script = document.querySelector<HTMLScriptElement>('script[type="module"][src]');
  return script?.getAttribute('src') ?? '';
}

export function useBuildWatcher() {
  const outdated = ref(false);
  let timer: number | null = null;

  async function check() {
    if (outdated.value) return;
    try {
      const response = await fetch(`${import.meta.env.BASE_URL || '/'}index.html?_=${Date.now()}`, {
        cache: 'no-store',
        credentials: 'omit',
      });
      if (!response.ok) return;
      const html = await response.text();
      const match = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/);
      const remote = match?.[1] ?? '';
      const local = currentEntry();
      if (remote && local && remote !== local) outdated.value = true;
    } catch {
      /* 离线或网络抖动：下次再判断，不影响使用 */
    }
  }

  function onVisible() {
    if (document.visibilityState === 'visible') void check();
  }

  onMounted(() => {
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    // 半小时兜底轮询，长时间停留也能发现新版本
    timer = window.setInterval(() => void check(), 30 * 60 * 1000);
    void check();
  });

  onBeforeUnmount(() => {
    window.removeEventListener('focus', onVisible);
    document.removeEventListener('visibilitychange', onVisible);
    if (timer !== null) window.clearInterval(timer);
  });

  function reload() {
    window.location.reload();
  }

  return { outdated, reload };
}

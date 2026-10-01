import { ref } from 'vue';
import type { GlossaryHighlightTerm } from '@sse/ui';
import { api } from '@/services/api';

/**
 * 公共词库缓存（模块级单例，全站共用一份）：
 * 阅读页在正文渲染完成之后才触发拉取，避免进任意文档都阻塞首屏；
 * 词条为空 / 拉取失败都不影响阅读，失败后 30s 内不再重试（防止后端异常时刷请求）。
 */
const FAILURE_RETRY_MS = 30 * 1000;

const terms = ref<GlossaryHighlightTerm[]>([]);
/** 词库版本号：每次拉取/失效后 +1，阅读页据此重新套用高亮 */
const version = ref(0);

let loaded = false;
let loading: Promise<void> | null = null;
let lastFailureAt = 0;

export function useGlossary() {
  /** 懒加载：已加载则直接返回；并发调用复用同一个请求 */
  function ensureLoaded(): Promise<void> {
    if (loaded || loading) return loading ?? Promise.resolve();
    if (lastFailureAt && Date.now() - lastFailureAt < FAILURE_RETRY_MS) return Promise.resolve();

    loading = (async () => {
      try {
        const data = await api.listGlossaryTerms();
        terms.value = data.terms;
        loaded = true;
        lastFailureAt = 0;
      } catch {
        lastFailureAt = Date.now();
      } finally {
        loading = null;
        version.value += 1;
      }
    })();
    return loading;
  }

  /** 词库被管理端改动后调用：下次进阅读页重新拉取 */
  function invalidate() {
    loaded = false;
    loading = null;
    lastFailureAt = 0;
    terms.value = [];
    version.value += 1;
  }

  return { terms, version, ensureLoaded, invalidate };
}

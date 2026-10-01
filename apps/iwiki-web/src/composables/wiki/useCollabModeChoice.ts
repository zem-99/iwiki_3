import { ref } from 'vue';
import type { CollabMode } from '@/stores/wiki';

/**
 * 新建文档时的协作方式选择（共享在线文档 / 普通文档）。
 * 单例状态：任意调用方 choose() 都会唤起全局唯一的 <CollabModeDialog />。
 */
const visible = ref(false);
const docKind = ref('');

let resolver: ((mode: CollabMode | null) => void) | null = null;

export function useCollabModeChoice() {
  /** 弹出选择框，返回用户选择；取消返回 null */
  function choose(kind: string): Promise<CollabMode | null> {
    docKind.value = kind;
    visible.value = true;
    return new Promise<CollabMode | null>((resolve) => {
      resolver = resolve;
    });
  }

  function pick(mode: CollabMode) {
    visible.value = false;
    const resolve = resolver;
    resolver = null;
    resolve?.(mode);
  }

  function cancel() {
    visible.value = false;
    const resolve = resolver;
    resolver = null;
    resolve?.(null);
  }

  return { visible, docKind, choose, pick, cancel };
}

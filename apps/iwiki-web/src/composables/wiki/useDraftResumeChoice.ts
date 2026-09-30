import { ref } from 'vue';

/** 「回到草稿 / 放弃草稿并新建 / 取消」三选一 */
export type DraftResumeChoice = 'resume' | 'discard' | 'cancel';

/** 弹窗展示用的草稿摘要 */
export interface DraftResumeInfo {
  title: string;
  savedAt: string;
  pageType?: string;
}

const visible = ref(false);
const info = ref<DraftResumeInfo | null>(null);
let resolver: ((choice: DraftResumeChoice) => void) | null = null;

/**
 * 「新建」时检测到未发布草稿的三选弹窗（与 usePageTypeChoice 同一套
 * 全局单例 + Promise 模式，组件由 WikiLayout 挂载）。
 *
 * 不能沿用旧的静默跳回：用户点「新建」却被带进旧草稿，看起来像按钮失灵；
 * 也不能直接覆盖：new 槽位只有一份，新建会话会把旧草稿冲掉，必须让用户
 * 明确选择「放弃」才丢。
 */
export function useDraftResumeChoice() {
  function ask(draft: DraftResumeInfo): Promise<DraftResumeChoice> {
    resolver?.('cancel');
    info.value = draft;
    visible.value = true;
    return new Promise((resolve) => {
      resolver = resolve;
    });
  }

  function finish(choice: DraftResumeChoice) {
    visible.value = false;
    const resolve = resolver;
    resolver = null;
    resolve?.(choice);
  }

  return { visible, info, ask, finish };
}

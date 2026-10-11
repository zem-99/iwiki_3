import { ref } from 'vue';
import type { OutlineItem } from '@/components/DocOutlinePanel.vue';

/**
 * 移动端大纲桥接：阅读页（PageView）发布当前文档的大纲，
 * 侧栏抽屉（WikiTreeSidebar）读取并渲染为「目录 / 大纲」双 Tab —— 对齐飞书移动端
 * 「一个抽屉装下知识目录与文档大纲」的形态，手机上不再需要第二个悬浮按钮。
 */
export interface MobileOutlinePublish {
  items: OutlineItem[];
  activeKey: string;
  jump: (item: OutlineItem) => void;
}

const state = ref<MobileOutlinePublish | null>(null);

/** 阅读页调用：发布/清除（null）当前文档大纲 */
export function publishMobileOutline(next: MobileOutlinePublish | null) {
  state.value = next;
}

/** 侧栏调用：读取当前文档大纲（无文档或无标题结构时为 null） */
export function useMobileOutline() {
  return state;
}

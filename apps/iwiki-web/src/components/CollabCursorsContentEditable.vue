<script setup lang="ts">
/**
 * 富文本编辑器（contenteditable）远端光标叠加层。
 *
 * 与 textarea 版 CollabCursors 不同：这里不用镜像 div 测量，而是直接向编辑器
 * 询问「某个 markdown 偏移对应的 DOM Range 视口矩形」（Range.getBoundingClientRect），
 * 天然适配富文本排版、滚动与缩放。
 */
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

interface CursorPeer {
  clientId: number;
  name: string;
  color: string;
  cursor?: { anchor: number; head: number };
}

const props = defineProps<{
  peers: CursorPeer[];
  /** awareness 变更计数：驱动重算（awareness 本身非响应式） */
  tick: number;
  getEditorElement: () => HTMLElement | null;
  /** markdown 偏移 → 该处光标的视口矩形 */
  getCaretRect: (mdOffset: number) => DOMRect | null;
}>();

interface RenderedCursor {
  clientId: number;
  name: string;
  color: string;
  top: number;
  left: number;
  height: number;
}

const overlayEl = ref<HTMLElement | null>(null);
const cursors = ref<RenderedCursor[]>([]);
let raf = 0;
let observer: MutationObserver | null = null;
let observed: HTMLElement | null = null;

function schedule(): void {
  if (raf) return;
  raf = window.requestAnimationFrame(() => {
    raf = 0;
    recompute();
  });
}

/** 编辑器 DOM 变化（本地输入 / 远端同步重建）后重算光标位置 */
function ensureObserver(editor: HTMLElement | null): void {
  if (!editor || editor === observed) return;
  observer?.disconnect();
  observer = new MutationObserver(schedule);
  observer.observe(editor, { subtree: true, childList: true, characterData: true });
  observed = editor;
}

function recompute(): void {
  const overlay = overlayEl.value;
  const editor = props.getEditorElement();
  if (!overlay || !editor) {
    cursors.value = [];
    return;
  }
  ensureObserver(editor);
  const overlayRect = overlay.getBoundingClientRect();
  const next: RenderedCursor[] = [];
  for (const peer of props.peers) {
    if (!peer.cursor) continue;
    const rect = props.getCaretRect(peer.cursor.head);
    if (!rect || (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.left === 0)) continue;
    next.push({
      clientId: peer.clientId,
      name: peer.name,
      color: peer.color,
      top: rect.top - overlayRect.top,
      left: rect.left - overlayRect.left,
      height: rect.height || 18,
    });
  }
  cursors.value = next;
}

watch(() => [props.tick, props.peers] as const, schedule, { deep: true });

function onScrollOrResize(): void {
  schedule();
}

onMounted(() => {
  schedule();
  void nextTick(schedule);
  window.addEventListener('resize', onScrollOrResize);
  // 捕获阶段监听任意祖先滚动（scroll 不冒泡）
  document.addEventListener('scroll', onScrollOrResize, true);
});

onBeforeUnmount(() => {
  if (raf) window.cancelAnimationFrame(raf);
  window.removeEventListener('resize', onScrollOrResize);
  document.removeEventListener('scroll', onScrollOrResize, true);
  observer?.disconnect();
  observer = null;
  observed = null;
});
</script>

<template>
  <div ref="overlayEl" class="collab-cursors" aria-hidden="true">
    <div
      v-for="cursor in cursors"
      :key="cursor.clientId"
      class="collab-cursors__caret"
      :style="{
        top: cursor.top + 'px',
        left: cursor.left + 'px',
        height: cursor.height + 'px',
        background: cursor.color,
      }"
    >
      <span class="collab-cursors__label" :style="{ background: cursor.color }">{{ cursor.name }}</span>
    </div>
  </div>
</template>

<style scoped>
.collab-cursors {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  z-index: 4;
}

.collab-cursors__caret {
  position: absolute;
  width: 2px;
  border-radius: 1px;
}

.collab-cursors__label {
  position: absolute;
  top: -1.05rem;
  left: 0;
  padding: 0 0.3rem;
  border-radius: 3px 3px 3px 0;
  color: #fff;
  font-size: 10px;
  line-height: 1rem;
  white-space: nowrap;
  font-weight: 600;
}
</style>

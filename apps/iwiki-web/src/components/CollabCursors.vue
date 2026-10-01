<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

interface CursorPeer {
  clientId: number;
  name: string;
  color: string;
  cursor?: { anchor: number; head: number };
}

const props = defineProps<{
  peers: CursorPeer[];
  tick: number;
  getTextarea: () => HTMLTextAreaElement | null;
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
let boundTextarea: HTMLTextAreaElement | null = null;
let raf = 0;
let resizeObserver: ResizeObserver | null = null;

/** 用镜像 div 测量 textarea 中第 index 个字符的插入符位置（字符可比对，兼容任意字体） */
function measureCaret(
  textarea: HTMLTextAreaElement,
  index: number
): { top: number; left: number; height: number } {
  const style = window.getComputedStyle(textarea);
  const mirror = document.createElement('div');
  mirror.style.position = 'absolute';
  mirror.style.top = '0';
  mirror.style.left = '-99999px';
  mirror.style.visibility = 'hidden';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.wordWrap = 'break-word';
  mirror.style.width = `${textarea.clientWidth}px`;
  mirror.style.boxSizing = 'border-box';
  mirror.style.margin = '0';
  const copy: (keyof CSSStyleDeclaration)[] = [
    'fontFamily',
    'fontSize',
    'fontWeight',
    'fontStyle',
    'letterSpacing',
    'lineHeight',
    'textTransform',
    'textIndent',
    'paddingTop',
    'paddingRight',
    'paddingBottom',
    'paddingLeft',
    'borderTopWidth',
    'borderRightWidth',
    'borderBottomWidth',
    'borderLeftWidth',
    'tabSize',
  ];
  for (const key of copy) {
    const value = style[key] as string;
    if (value) (mirror.style as unknown as Record<string, string>)[key as string] = value;
  }

  const safeIndex = Math.max(0, Math.min(index, textarea.value.length));
  mirror.textContent = textarea.value.slice(0, safeIndex);
  const marker = document.createElement('span');
  marker.textContent = '\u200b';
  mirror.appendChild(marker);
  document.body.appendChild(mirror);

  const mirrorRect = mirror.getBoundingClientRect();
  const markerRect = marker.getBoundingClientRect();
  const lineHeight = parseFloat(style.lineHeight);
  const result = {
    top: markerRect.top - mirrorRect.top,
    left: markerRect.left - mirrorRect.left,
    height: markerRect.height || (Number.isFinite(lineHeight) ? lineHeight : 18),
  };
  document.body.removeChild(mirror);
  return result;
}

function scheduleRecompute(): void {
  if (raf) return;
  raf = window.requestAnimationFrame(() => {
    raf = 0;
    recompute();
  });
}

function recompute(): void {
  const overlay = overlayEl.value;
  const textarea = props.getTextarea();
  if (!overlay || !textarea) {
    cursors.value = [];
    return;
  }

  if (boundTextarea !== textarea) {
    boundTextarea?.removeEventListener('scroll', scheduleRecompute);
    textarea.addEventListener('scroll', scheduleRecompute);
    boundTextarea = textarea;
    // 内容折行/字体加载/分栏拖拽都会改变 textarea 尺寸 → 尺寸一变就重测镜像位置
    resizeObserver?.disconnect();
    resizeObserver?.observe(textarea);
  }

  const taRect = textarea.getBoundingClientRect();
  const overlayRect = overlay.getBoundingClientRect();
  const next: RenderedCursor[] = [];

  for (const peer of props.peers) {
    if (!peer.cursor) continue;
    const pos = measureCaret(textarea, peer.cursor.head);
    next.push({
      clientId: peer.clientId,
      name: peer.name,
      color: peer.color,
      top: taRect.top - overlayRect.top + pos.top - textarea.scrollTop,
      left: taRect.left - overlayRect.left + pos.left - textarea.scrollLeft,
      height: pos.height,
    });
  }
  cursors.value = next;
}

watch(() => [props.tick, props.peers] as const, scheduleRecompute, { deep: true });

onMounted(() => {
  resizeObserver = new ResizeObserver(() => scheduleRecompute());
  scheduleRecompute();
  window.addEventListener('resize', scheduleRecompute);
  // webfont swap 完成后字体度量会变，补测一次（swap 期间测的坐标是旧字体的）
  document.fonts?.ready.then(() => scheduleRecompute());
});

onBeforeUnmount(() => {
  if (raf) window.cancelAnimationFrame(raf);
  boundTextarea?.removeEventListener('scroll', scheduleRecompute);
  window.removeEventListener('resize', scheduleRecompute);
  resizeObserver?.disconnect();
  resizeObserver = null;
});
</script>

<template>
  <div ref="overlayEl" class="collab-cursors" aria-hidden="true">
    <div
      v-for="cursor in cursors"
      :key="cursor.clientId"
      class="collab-cursors__caret"
      :style="{ top: cursor.top + 'px', left: cursor.left + 'px', height: cursor.height + 'px', background: cursor.color }"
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

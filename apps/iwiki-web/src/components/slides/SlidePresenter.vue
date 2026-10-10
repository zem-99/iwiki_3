<script setup lang="ts">
/**
 * 全屏放映（对标 WPS「放映」）：
 * 整屏黑底 + 居中画布，左右方向键/空格/点击翻页，Esc 退出，
 * 每页进入时播放该页配置的切换效果（CSS animation，见 transitions.ts）。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { Slide, SlideSize } from '@/types/slides';
import { SLIDE_BASE_SIZE } from '@/types/slides';
import SlideCanvas from './SlideCanvas.vue';
import { transitionStyle } from './transitions';

const props = withDefaults(
  defineProps<{
    slides: Slide[];
    size?: SlideSize;
    startIndex?: number;
    defaultColor?: string;
  }>(),
  { size: '16_9', startIndex: 0, defaultColor: '' }
);
const emit = defineEmits<{ close: [] }>();

const index = ref(Math.min(Math.max(0, props.startIndex), Math.max(0, props.slides.length - 1)));
const rootRef = ref<HTMLElement | null>(null);
const viewport = ref({ w: window.innerWidth, h: window.innerHeight });

const current = computed<Slide | null>(() => props.slides[index.value] ?? null);
const canvasWidth = computed(() => {
  const base = SLIDE_BASE_SIZE[props.size];
  const ratio = base.width / base.height;
  // 铺满：按宽度或高度其中一边顶满，黑边只出现在一对方向上
  // （16:9 幻灯片在 16:9 屏上 → 左右零黑边，只有上下；4:3 → 只有左右）
  return Math.min(viewport.value.w, viewport.value.h * ratio);
});
const animStyle = computed(() => transitionStyle(current.value?.transition?.type, current.value?.transition?.duration));

function next() {
  if (index.value < props.slides.length - 1) index.value += 1;
  else emit('close');
}
function prev() {
  if (index.value > 0) index.value -= 1;
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === ' ' || event.key === 'PageDown' || event.key === 'Enter') {
    event.preventDefault();
    next();
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'PageUp') {
    event.preventDefault();
    prev();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
  }
}
/** Esc 退出全屏时浏览器只会退出全屏、不会通知组件：这里直接结束放映，
 *  避免出现「半退出」的中间态（按第二次 Esc 才真的关掉） */
function onFullscreenChange() {
  if (!document.fullscreenElement) emit('close');
}
function onResize() {
  viewport.value = { w: window.innerWidth, h: window.innerHeight };
}
/** 滚轮翻页：累积阈值 + 节流，兼容触控板惯性滚动（不会一次滚好几页） */
let wheelAcc = 0;
let wheelLockUntil = 0;
function onWheel(event: WheelEvent) {
  event.preventDefault();
  if (Date.now() < wheelLockUntil) return;
  wheelAcc += event.deltaY;
  if (Math.abs(wheelAcc) < 40) return;
  wheelAcc = 0;
  wheelLockUntil = Date.now() + 320;
  if (event.deltaY > 0) next();
  else prev();
}

/** 触屏横滑翻页：位移超阈值且以横向为主才触发，避免与纵向滚动/点按冲突 */
let touchStartX = 0;
let touchStartY = 0;
let touchTracking = false;
/** 滑动已翻页时吞掉 touchend 合成的 click，防止同一次手势翻两页 */
let swipeConsumedUntil = 0;
function onTouchStart(event: TouchEvent) {
  if (event.touches.length !== 1) { touchTracking = false; return; }
  touchStartX = event.touches[0].clientX;
  touchStartY = event.touches[0].clientY;
  touchTracking = true;
}
function onTouchEnd(event: TouchEvent) {
  if (!touchTracking) return;
  touchTracking = false;
  const touch = event.changedTouches[0];
  const dx = touch.clientX - touchStartX;
  const dy = touch.clientY - touchStartY;
  if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
  swipeConsumedUntil = Date.now() + 500;
  if (dx < 0) next();
  else prev();
}
function onStageClick(event: MouseEvent) {
  if (Date.now() < swipeConsumedUntil) return;
  const target = event.currentTarget as HTMLElement;
  const ratio = event.clientX / target.clientWidth;
  if (ratio < 0.35) prev();
  else next();
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('resize', onResize);
  window.addEventListener('wheel', onWheel, { passive: false });
  document.addEventListener('fullscreenchange', onFullscreenChange);
  try {
    await rootRef.value?.requestFullscreen?.();
  } catch {
    /* 浏览器拒绝全屏时仍然以覆盖层放映 */
  }
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('resize', onResize);
  window.removeEventListener('wheel', onWheel);
  document.removeEventListener('fullscreenchange', onFullscreenChange);
  if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
});
</script>

<template>
  <div ref="rootRef" class="sl-present" @click="onStageClick" @touchstart="onTouchStart" @touchend="onTouchEnd">
    <div class="sl-present__stage">
      <SlideCanvas
        v-if="current"
        :key="current.id"
        :slide="current"
        :size="size"
        :width="canvasWidth"
        :default-color="defaultColor"
        :style="animStyle"
      />
    </div>
    <div class="sl-present__bar" @click.stop>
      <button type="button" @click="prev" :disabled="index === 0">上一页</button>
      <span class="sl-present__count">{{ index + 1 }} / {{ slides.length }}</span>
      <button type="button" @click="next">{{ index === slides.length - 1 ? '结束放映' : '下一页' }}</button>
      <button type="button" class="sl-present__exit" @click="emit('close')">退出</button>
    </div>
  </div>
</template>

<style scoped>
.sl-present {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #111318;
  cursor: pointer;
}
.sl-present__stage {
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}
.sl-present__bar {
  position: absolute;
  left: 50%;
  bottom: 1.25rem;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.3rem 0.45rem;
  border-radius: 999px;
  background: rgb(255 255 255 / 12%);
  backdrop-filter: blur(6px);
  cursor: default;
}
.sl-present__bar button {
  padding: 0.25rem 0.7rem;
  border: 0;
  border-radius: 999px;
  background: rgb(255 255 255 / 14%);
  color: #fff;
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
}
.sl-present__bar button:hover:not(:disabled) { background: rgb(255 255 255 / 26%); }
.sl-present__bar button:disabled { opacity: 0.4; cursor: not-allowed; }
.sl-present__exit { background: rgb(255 255 255 / 8%); }
.sl-present__count {
  min-width: 4.5rem;
  text-align: center;
  color: #fff;
  font-size: 0.78rem;
  font-variant-numeric: tabular-nums;
}
</style>

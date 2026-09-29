<script setup lang="ts">
/**
 * 阅读端的演示文稿（查看页），布局对标 Google Slides / WPS 的阅读态：
 * 顶部轻量工具条（幻灯片栏开关 · 页码 · 居中放映按钮 · 比例），
 * 左侧可折叠的幻灯片栏，中间当前页，底部状态栏给操作提示；
 * 换页支持 ← → 键、点击画布左右两侧、点缩略图，画布本身不可编辑。
 * 文档标题与编辑人由页面顶部（PageView 的标题区）提供。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { parseSlidesConfig } from '@/types/slides';
import SlideCanvas from './SlideCanvas.vue';
import SlidePresenter from './SlidePresenter.vue';

const props = defineProps<{ config?: Record<string, unknown> }>();
const emit = defineEmits<{ 'slide-change': [slideId: string] }>();

const parsed = computed(() =>
  parseSlidesConfig((props.config?.slides ?? undefined) as Record<string, unknown> | undefined)
);
const slides = computed(() => parsed.value.slides);
const sizeLabel = computed(() => (parsed.value.size === '4_3' ? '4:3' : '16:9'));

const current = ref(0);
const presenting = ref(false);
const startIndex = ref(0);
/** 幻灯片栏展开状态（对标 Google Slides 左上角那个开关） */
const thumbsOpen = ref(true);

const rootRef = ref<HTMLElement | null>(null);
const stageRef = ref<HTMLElement | null>(null);
const canvasWidth = ref(720);
const stageHeight = ref('');

const activeSlide = computed(() => slides.value[current.value] ?? slides.value[0] ?? null);

/** 高度实测：编辑器与查看页同一套算法，保证观感一致 */
function fitHeight() {
  const root = rootRef.value;
  if (!root) return;
  const top = root.getBoundingClientRect().top;
  stageHeight.value = `${Math.max(420, Math.round(window.innerHeight - top - 24))}px`;
}

/** 画布尺寸实测：按舞台实际可用空间取宽高较小者 */
function fitCanvas() {
  const stage = stageRef.value;
  if (!stage) return;
  const ratio = parsed.value.size === '4_3' ? 4 / 3 : 16 / 9;
  canvasWidth.value = Math.max(
    320,
    Math.floor(Math.min(stage.clientWidth - 44, (stage.clientHeight - 56) * ratio))
  );
}

/** 撑高度 → 下一帧再量画布（两者互相依赖，必须分两步，否则首屏画布会偏小） */
function fit() {
  fitHeight();
  void nextTick(fitCanvas);
}

function go(index: number) {
  current.value = Math.min(Math.max(0, index), Math.max(0, slides.value.length - 1));
}
function prev() {
  go(current.value - 1);
}

/** 当前页上报（页面级评论栏据此过滤）：immediate 保证首屏就给出页 id */
watch(
  [current, slides],
  ([index]) => {
    const target = slides.value[index];
    if (target) emit('slide-change', target.id);
  },
  { immediate: true }
);
function next() {
  go(current.value + 1);
}

/** 点击画布左右两侧换页（中间区域不响应，避免误触） */
function onStageClick(event: MouseEvent) {
  const stage = event.currentTarget as HTMLElement;
  const ratio = (event.clientX - stage.getBoundingClientRect().left) / stage.clientWidth;
  if (ratio < 0.32) prev();
  else if (ratio > 0.68) next();
}

function onKeydown(event: KeyboardEvent) {
  if (presenting.value) return;
  const tag = (event.target as HTMLElement | null)?.tagName ?? '';
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'PageUp') {
    event.preventDefault();
    prev();
  } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'PageDown') {
    event.preventDefault();
    next();
  }
}

function present(from = current.value) {
  startIndex.value = Math.max(0, Math.min(from, slides.value.length - 1));
  presenting.value = true;
}

let observer: ResizeObserver | null = null;
onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('resize', fit);
  observer = new ResizeObserver(fitCanvas);
  if (stageRef.value) observer.observe(stageRef.value);
  void nextTick(fit);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('resize', fit);
  observer?.disconnect();
  observer = null;
});
</script>

<template>
  <div ref="rootRef" class="sl-viewer" :style="{ minHeight: stageHeight || undefined }">
    <!-- 顶部轻量工具条：左开关+页码 · 中放映 · 右比例 -->
    <header class="sl-viewer__topbar">
      <div class="sl-viewer__topbar-left">
        <button
          type="button"
          class="sl-viewer__icon-btn"
          :class="{ 'is-on': thumbsOpen }"
          :title="thumbsOpen ? '隐藏幻灯片栏' : '显示幻灯片栏'"
          :aria-pressed="thumbsOpen"
          @click="thumbsOpen = !thumbsOpen"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
            <path d="M4 5h16M4 12h16M4 19h16" />
          </svg>
        </button>
        <span class="sl-viewer__count">第 {{ current + 1 }} / {{ slides.length }} 页</span>
      </div>
      <button type="button" class="sl-viewer__present" @click="present(current)">▶ 放映</button>
      <div class="sl-viewer__topbar-right">
        <span class="sl-viewer__ratio">{{ sizeLabel }}</span>
      </div>
    </header>

    <div class="sl-viewer__body">
      <!-- 左：幻灯片栏（只读，可折叠） -->
      <aside class="sl-viewer__thumbs" :class="{ 'sl-viewer__thumbs--hidden': !thumbsOpen }">
        <div class="sl-viewer__thumbs-head">幻灯片</div>
        <div class="sl-viewer__thumbs-list">
          <button
            v-for="(item, index) in slides"
            :key="item.id"
            type="button"
            class="sl-viewer__thumb"
            :class="{ 'sl-viewer__thumb--on': index === current }"
            :title="`第 ${index + 1} 页`"
            @click="go(index)"
          >
            <span class="sl-viewer__no">{{ index + 1 }}</span>
            <SlideCanvas :slide="item" :size="parsed.size" :width="132" />
          </button>
        </div>
      </aside>

      <!-- 中：当前页（点两侧换页） -->
      <main ref="stageRef" class="sl-viewer__stage" @click="onStageClick">
        <SlideCanvas v-if="activeSlide" :slide="activeSlide" :size="parsed.size" :width="canvasWidth" />
        <!-- 左右换页热区提示：悬停才显形 -->
        <button
          v-if="current > 0"
          type="button"
          class="sl-viewer__nav sl-viewer__nav--prev"
          title="上一页"
          @click.stop="prev"
        >‹</button>
        <button
          v-if="current < slides.length - 1"
          type="button"
          class="sl-viewer__nav sl-viewer__nav--next"
          title="下一页"
          @click.stop="next"
        >›</button>
      </main>
    </div>

    <!-- 底部状态栏 -->
    <footer class="sl-viewer__status">
      <span class="sl-viewer__hint">← → 或点击画布左右两侧换页 · 点缩略图跳页 · 右下角放映</span>
      <span class="sl-viewer__status-right">第 {{ current + 1 }} 页 / 共 {{ slides.length }} 页 · {{ sizeLabel }}</span>
    </footer>

    <SlidePresenter
      v-if="presenting"
      :slides="slides"
      :size="parsed.size"
      :start-index="startIndex"
      @close="presenting = false"
    />
  </div>
</template>

<style scoped>
.sl-viewer {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--iwiki-border, #e5e7eb);
  border-radius: 12px;
  overflow: hidden;
  background: var(--iwiki-card, #fff);
}
/* ---------- 顶部工具条 ---------- */
.sl-viewer__topbar {
  flex: none;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 0.5rem;
  padding: 0.4rem 0.6rem;
  border-bottom: 1px solid var(--iwiki-border-subtle, #eef0f3);
  background: var(--iwiki-card, #fff);
}
.sl-viewer__topbar-left { display: flex; align-items: center; gap: 0.5rem; min-width: 0; }
.sl-viewer__topbar-right { display: flex; align-items: center; justify-content: flex-end; }
.sl-viewer__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--iwiki-fg-secondary, #475569);
  cursor: pointer;
}
.sl-viewer__icon-btn:hover { background: var(--iwiki-muted, #f2f3f5); }
.sl-viewer__icon-btn.is-on { background: var(--iwiki-primary-soft, #eef4ff); color: var(--iwiki-primary, #2563eb); }
.sl-viewer__count {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg, #6b7280);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.sl-viewer__ratio {
  padding: 0.1rem 0.45rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 999px;
  font-size: 0.68rem;
  color: var(--iwiki-muted-fg, #6b7280);
}
.sl-viewer__present {
  padding: 0.28rem 0.9rem;
  border: 1px solid var(--iwiki-primary-border, #c7d9ff);
  border-radius: 999px;
  background: var(--iwiki-primary, #2563eb);
  color: #fff;
  font: inherit;
  font-size: 0.76rem;
  cursor: pointer;
}
.sl-viewer__present:hover { filter: brightness(1.06); }
/* ---------- 主体 ---------- */
.sl-viewer__body { flex: 1; min-height: 0; display: flex; align-items: stretch; }
.sl-viewer__thumbs {
  flex: none;
  width: 172px;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--iwiki-border-subtle, #eef0f3);
  background: #fafbfd;
  overflow: hidden;
  transition: width var(--iwiki-duration, 0.16s) var(--iwiki-ease, ease);
}
.sl-viewer__thumbs--hidden { width: 0; border-right-color: transparent; }
.sl-viewer__thumbs-head {
  flex: none;
  padding: 0.5rem 0.75rem;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--iwiki-fg-secondary, #475569);
  white-space: nowrap;
}
.sl-viewer__thumbs-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0.2rem 0.5rem 0.6rem;
}
.sl-viewer__thumb {
  display: flex;
  align-items: flex-start;
  gap: 0.25rem;
  width: 100%;
  margin-bottom: 0.6rem;
  padding: 0.25rem;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
}
.sl-viewer__thumb:hover { border-color: var(--iwiki-border, #e5e7eb); }
.sl-viewer__thumb--on { border-color: var(--iwiki-primary, #2563eb); background: var(--iwiki-primary-soft, #eef4ff); }
.sl-viewer__thumb :deep(.sl-canvas) { box-shadow: 0 1px 4px rgb(15 23 42 / 14%); pointer-events: none; }
.sl-viewer__no {
  flex: none;
  width: 0.9rem;
  font-size: 0.68rem;
  color: var(--iwiki-muted-fg, #6b7280);
  text-align: right;
  line-height: 1.2;
}
/* 舞台 */
.sl-viewer__stage {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  overflow: hidden;
  background: #f3f5f9;
  cursor: default;
}
.sl-viewer__nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 2rem;
  height: 3.2rem;
  border: 1px solid var(--iwiki-border, #e5e7eb);
  border-radius: 8px;
  background: rgb(255 255 255 / 88%);
  color: var(--iwiki-fg-secondary, #475569);
  font-size: 1.1rem;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  transition: opacity var(--iwiki-duration, 0.16s) var(--iwiki-ease, ease);
}
.sl-viewer__stage:hover .sl-viewer__nav { opacity: 1; }
.sl-viewer__nav:hover { color: var(--iwiki-primary, #2563eb); border-color: var(--iwiki-primary-border, #c7d9ff); }
.sl-viewer__nav--prev { left: 0.6rem; }
.sl-viewer__nav--next { right: 0.6rem; }
/* ---------- 底部状态栏 ---------- */
.sl-viewer__status {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.35rem 0.75rem;
  border-top: 1px solid var(--iwiki-border-subtle, #eef0f3);
  background: var(--iwiki-card, #fff);
  font-size: 0.7rem;
  color: var(--iwiki-muted-fg, #6b7280);
}
.sl-viewer__hint { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sl-viewer__status-right { white-space: nowrap; font-variant-numeric: tabular-nums; }
@media (max-width: 900px) {
  .sl-viewer__thumbs { width: 112px; }
  .sl-viewer__hint { display: none; }
}
/* 减少动效：折叠不做过渡 */
@media (prefers-reduced-motion: reduce) {
  .sl-viewer__thumbs { transition-duration: 0.01ms; }
}
</style>

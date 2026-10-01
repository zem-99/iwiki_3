<script setup lang="ts">
/**
 * 正文图片灯箱：点击查看大图。
 *
 * 阅读端有三条渲染分支（Markdown / 结构化只读 / 批注与评论里的片段），
 * 统一由这个组件承载，避免各处各写一套遮罩。
 */
import { onBeforeUnmount, ref, watch } from 'vue';

const props = defineProps<{
  modelValue: boolean;
  src?: string;
  alt?: string;
  /** 图注 / 表注（批次 5 起由 figure 里的 figcaption 提供） */
  caption?: string;
}>();
const emit = defineEmits<{ 'update:modelValue': [boolean] }>();

/** true = 按原始像素尺寸显示（可滚动查看细节） */
const natural = ref(false);
let touchStartY = 0;

function close() {
  natural.value = false;
  emit('update:modelValue', false);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') close();
}

function onTouchStart(event: TouchEvent) {
  touchStartY = event.touches[0]?.clientY ?? 0;
}

function onTouchEnd(event: TouchEvent) {
  const endY = event.changedTouches[0]?.clientY ?? 0;
  if (endY - touchStartY > 80) close();
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) window.addEventListener('keydown', onKeydown);
    else window.removeEventListener('keydown', onKeydown);
  }
);

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <Teleport to="body">
    <Transition name="sl-img-viewer">
      <div
        v-if="modelValue"
        class="sl-img-viewer"
        role="dialog"
        aria-modal="true"
        aria-label="查看图片"
        @click.self="close"
        @touchstart.passive="onTouchStart"
        @touchend.passive="onTouchEnd"
      >
        <button class="sl-img-viewer__close" type="button" aria-label="关闭" @click="close">
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path
              d="M3.5 3.5l9 9m0-9l-9 9"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
            />
          </svg>
        </button>

        <figure class="sl-img-viewer__stage">
          <img
            class="sl-img-viewer__img"
            :class="{ 'is-natural': natural }"
            :src="src"
            :alt="alt || ''"
            @click="natural = !natural"
          />
          <figcaption v-if="caption" class="sl-img-viewer__cap">{{ caption }}</figcaption>
        </figure>

        <div class="sl-img-viewer__bar" @click.stop>
          <button type="button" @click="natural = !natural">
            {{ natural ? '适应窗口' : '原始尺寸' }}
          </button>
          <a v-if="src" :href="src" target="_blank" rel="noopener noreferrer">新窗口打开</a>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sl-img-viewer {
  position: fixed;
  inset: 0;
  /* 高于 SlModal(1000)，低于全屏编辑器(9999) */
  z-index: 3000;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  padding: 3.25rem 1.5rem 1.5rem;
  background: rgba(15, 23, 42, 0.92);
}

.sl-img-viewer__stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.6rem;
  max-width: 100%;
  max-height: 100%;
  margin: 0;
  /* 原始尺寸模式下整张图可能远大于视口，这里允许滚动查看 */
  overflow: auto;
}

.sl-img-viewer__img {
  display: block;
  max-width: min(92vw, 1400px);
  max-height: 78vh;
  width: auto;
  height: auto;
  border-radius: 6px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
  cursor: zoom-in;
}

.sl-img-viewer__img.is-natural {
  max-width: none;
  max-height: none;
  cursor: zoom-out;
}

.sl-img-viewer__cap {
  max-width: 92vw;
  color: #e2e8f0;
  font-size: 0.8125rem;
  line-height: 1.6;
  text-align: center;
}

.sl-img-viewer__close {
  position: absolute;
  top: 1rem;
  right: 1rem;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  border: 1px solid rgba(226, 232, 240, 0.32);
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.55);
  color: #e2e8f0;
  cursor: pointer;
}

.sl-img-viewer__close:hover {
  background: rgba(51, 65, 85, 0.9);
  color: #fff;
}

.sl-img-viewer__bar {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  color: #cbd5e1;
  font-size: 0.8125rem;
}

.sl-img-viewer__bar button {
  padding: 0.3rem 0.7rem;
  border: 1px solid rgba(226, 232, 240, 0.32);
  border-radius: 999px;
  background: transparent;
  color: #e2e8f0;
  font-size: 0.8125rem;
  cursor: pointer;
}

.sl-img-viewer__bar button:hover {
  background: rgba(51, 65, 85, 0.9);
}

.sl-img-viewer__bar a {
  color: #cbd5e1;
  text-decoration: none;
}

.sl-img-viewer__bar a:hover {
  color: #fff;
  text-decoration: underline;
}

.sl-img-viewer-enter-active,
.sl-img-viewer-leave-active {
  transition: opacity 0.16s ease;
}

.sl-img-viewer-enter-from,
.sl-img-viewer-leave-to {
  opacity: 0;
}

@media (max-width: 900px) {
  .sl-img-viewer {
    padding: 3.25rem 0.75rem 1.25rem;
  }

  .sl-img-viewer__img {
    max-width: 96vw;
    max-height: 72vh;
  }
}
</style>

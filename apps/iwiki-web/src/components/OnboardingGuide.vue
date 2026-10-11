<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useOnboardingStore } from '@/stores/onboarding';

type Step = {
  id: 'welcome' | 'rail' | 'new-doc' | 'search' | 'ai-float' | 'avatar' | 'complete';
  target?: string;
  title: string;
  body: string;
  nextLabel?: string;
};

type Rect = { top: number; left: number; width: number; height: number };

type Placement = 'right' | 'bottom' | 'top' | 'left';

const steps: Step[] = [
  {
    id: 'welcome',
    title: '欢迎使用 iWiki',
    body: '我们用 30 秒介绍核心功能，帮你快速找到知识库、文档、搜索和 AI 助手。',
    nextLabel: '开始引导',
  },
  {
    id: 'rail',
    target: '[data-onboarding-target="space-list"]',
    title: '左侧空间列表',
    body: '这里是你的知识库空间，团队文档和个人文档都在这。',
  },
  {
    id: 'new-doc',
    target: '[data-onboarding-target="new-doc"]',
    title: '新建文档按钮',
    body: '支持富文本、Markdown、流程图、表格、PPT、图文等多种类型。',
  },
  {
    id: 'search',
    target: '[data-onboarding-target="search"]',
    title: '搜索框',
    body: '全文模糊搜索，支持语义检索。',
  },
  {
    id: 'ai-float',
    target: '[data-onboarding-target="ai-float"]',
    title: '问问wiki酱',
    body: '点击顶部导航栏的 AI 入口，可以帮你总结文档、回答问题、写笔记。',
  },
  {
    id: 'avatar',
    target: '[data-onboarding-target="avatar"]',
    title: '个人中心',
    body: '个人设置、API Token、我的文档都在这里。',
  },
  {
    id: 'complete',
    title: '开始使用吧',
    body: '核心入口已经介绍完毕，现在可以进入 iWiki 开始写作和协作。',
    nextLabel: '进入 iWiki',
  },
];

const CARD_WIDTH = 320;
const CARD_HEIGHT = 210;
const VIEWPORT_PAD = 16;
const GAP = 18;

const onboarding = useOnboardingStore();
const targetRect = ref<Rect | null>(null);
const tooltip = ref<{ top: number; left: number; placement: Placement }>({
  top: 0,
  left: 0,
  placement: 'bottom',
});
const isMobile = ref(false);
let measureRaf = 0;
let retryTimer: number | null = null;

const currentStep = computed(() => steps[onboarding.step] ?? steps[0]);
const progressText = computed(() => `${onboarding.step + 1} / ${steps.length}`);
const isIntroStep = computed(() => currentStep.value.id === 'welcome');
const isCompleteStep = computed(() => currentStep.value.id === 'complete');
const isCentered = computed(() => isIntroStep.value || isCompleteStep.value || (!isMobile.value && !currentStep.value.target));

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function updateViewportMode() {
  isMobile.value = window.innerWidth < 768;
}

function clearRetry() {
  if (retryTimer !== null) {
    window.clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function scheduleRetry() {
  clearRetry();
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    scheduleMeasure();
  }, 120);
}

function chooseTooltip(rect: Rect) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const candidates: { placement: Placement; top: number; left: number; fits: boolean }[] = [
    {
      placement: 'right',
      top: rect.top + rect.height / 2 - CARD_HEIGHT / 2,
      left: rect.left + rect.width + GAP,
      fits: rect.left + rect.width + GAP + CARD_WIDTH <= vw - VIEWPORT_PAD,
    },
    {
      placement: 'bottom',
      top: rect.top + rect.height + GAP,
      left: rect.left + rect.width / 2 - CARD_WIDTH / 2,
      fits: rect.top + rect.height + GAP + CARD_HEIGHT <= vh - VIEWPORT_PAD,
    },
    {
      placement: 'top',
      top: rect.top - CARD_HEIGHT - GAP,
      left: rect.left + rect.width / 2 - CARD_WIDTH / 2,
      fits: rect.top - CARD_HEIGHT - GAP >= VIEWPORT_PAD,
    },
    {
      placement: 'left',
      top: rect.top + rect.height / 2 - CARD_HEIGHT / 2,
      left: rect.left - CARD_WIDTH - GAP,
      fits: rect.left - CARD_WIDTH - GAP >= VIEWPORT_PAD,
    },
  ];
  const picked = candidates.find((candidate) => candidate.fits) ?? candidates[1];
  tooltip.value = {
    placement: picked.placement,
    top: clamp(picked.top, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, vh - CARD_HEIGHT - VIEWPORT_PAD)),
    left: clamp(picked.left, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, vw - CARD_WIDTH - VIEWPORT_PAD)),
  };
}

function measureNow() {
  cancelAnimationFrame(measureRaf);
  updateViewportMode();
  if (!onboarding.open || isMobile.value || !currentStep.value.target) {
    targetRect.value = null;
    return;
  }

  const candidates = Array.from(document.querySelectorAll<HTMLElement>(currentStep.value.target));
  const el = candidates.find((candidate) => {
    const rect = candidate.getBoundingClientRect();
    const style = window.getComputedStyle(candidate);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  });
  if (!el) {
    targetRect.value = null;
    scheduleRetry();
    return;
  }

  el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
  measureRaf = requestAnimationFrame(() => {
    const rect = el.getBoundingClientRect();
    targetRect.value = {
      top: Math.max(8, rect.top - 6),
      left: Math.max(8, rect.left - 6),
      width: rect.width + 12,
      height: rect.height + 12,
    };
    chooseTooltip(targetRect.value);
  });
}

function scheduleMeasure() {
  cancelAnimationFrame(measureRaf);
  measureRaf = requestAnimationFrame(() => void nextTick(measureNow));
}

async function goNext() {
  if (isIntroStep.value) {
    await onboarding.next();
    return;
  }
  if (isCompleteStep.value) {
    await onboarding.complete();
    return;
  }
  await onboarding.next();
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') onboarding.handleEscape();
}

onMounted(() => {
  updateViewportMode();
  window.addEventListener('resize', scheduleMeasure);
  window.addEventListener('scroll', scheduleMeasure, true);
  document.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  clearRetry();
  cancelAnimationFrame(measureRaf);
  window.removeEventListener('resize', scheduleMeasure);
  window.removeEventListener('scroll', scheduleMeasure, true);
  document.removeEventListener('keydown', onKeydown);
});

watch(
  () => [onboarding.open, onboarding.step] as const,
  () => {
    clearRetry();
    scheduleMeasure();
  },
  { immediate: true }
);
</script>

<template>
  <Teleport to="body">
    <div v-if="onboarding.open" class="onboarding" :class="{ 'onboarding--mobile': isMobile }">
      <template v-if="!isMobile && targetRect">
        <div
          class="onboarding__shade onboarding__shade--top"
          :style="{ height: `${targetRect.top}px` }"
          aria-hidden="true"
        />
        <div
          class="onboarding__shade onboarding__shade--left"
          :style="{
            top: `${targetRect.top}px`,
            width: `${targetRect.left}px`,
            height: `${targetRect.height}px`,
          }"
          aria-hidden="true"
        />
        <div
          class="onboarding__shade onboarding__shade--right"
          :style="{
            top: `${targetRect.top}px`,
            left: `${targetRect.left + targetRect.width}px`,
            height: `${targetRect.height}px`,
          }"
          aria-hidden="true"
        />
        <div
          class="onboarding__shade onboarding__shade--bottom"
          :style="{ top: `${targetRect.top + targetRect.height}px` }"
          aria-hidden="true"
        />
      </template>
      <div
        v-if="!isMobile && targetRect"
        class="onboarding__spotlight"
        :style="{
          top: `${targetRect.top}px`,
          left: `${targetRect.left}px`,
          width: `${targetRect.width}px`,
          height: `${targetRect.height}px`,
        }"
        aria-hidden="true"
      />
      <div v-if="!isMobile && !targetRect" class="onboarding__shade onboarding__shade--full" aria-hidden="true" />

      <section
        class="onboarding__card"
        :class="[
          `onboarding__card--${tooltip.placement}`,
          { 'onboarding__card--center': isCentered, 'onboarding__card--mobile': isMobile },
        ]"
        :style="
          !isMobile && !isCentered
            ? { top: `${tooltip.top}px`, left: `${tooltip.left}px` }
            : undefined
        "
        role="dialog"
        aria-modal="true"
        :aria-labelledby="`onboarding-title-${currentStep.id}`"
      >
        <div class="onboarding__meta" aria-live="polite">{{ progressText }}</div>
        <h2 :id="`onboarding-title-${currentStep.id}`" class="onboarding__title">
          {{ currentStep.title }}
        </h2>
        <p class="onboarding__body">{{ currentStep.body }}</p>

        <div class="onboarding__actions">
          <button type="button" class="onboarding__skip" @click="onboarding.skip()">
            跳过
          </button>
          <div class="onboarding__nav">
            <button
              v-if="!isIntroStep"
              type="button"
              class="onboarding__button onboarding__button--secondary"
              :disabled="onboarding.saving || onboarding.step === 0"
              @click="onboarding.back()"
            >
              上一步
            </button>
            <button
              type="button"
              class="onboarding__button onboarding__button--primary"
              :disabled="onboarding.saving"
              @click="goNext"
            >
              {{ currentStep.nextLabel ?? (isCompleteStep ? '完成' : '下一步') }}
            </button>
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.onboarding {
  position: fixed;
  inset: 0;
  z-index: 1000;
  pointer-events: none;
  color: var(--iwiki-fg);
}

.onboarding__shade {
  position: fixed;
  background: rgba(15, 23, 42, 0.46);
  pointer-events: auto;
  transition: opacity var(--iwiki-duration) var(--iwiki-ease);
}
.onboarding__shade--top,
.onboarding__shade--bottom { left: 0; right: 0; }
.onboarding__shade--top { top: 0; }
.onboarding__shade--bottom { bottom: 0; }
.onboarding__shade--left,
.onboarding__shade--right { width: auto; }
.onboarding__shade--left { left: 0; }
.onboarding__shade--right { right: 0; }

.onboarding__shade--full {
  inset: 0;

  background: rgba(15, 23, 42, 0.5);
}

.onboarding__spotlight {
  position: fixed;
  border-radius: 14px;
  box-shadow: 0 0 0 9999px rgba(15, 23, 42, 0.46), 0 0 0 3px rgba(59, 130, 246, 0.95), 0 12px 32px rgba(15, 23, 42, 0.24);
  pointer-events: none;
  transition: top 0.18s var(--iwiki-ease), left 0.18s var(--iwiki-ease), width 0.18s var(--iwiki-ease), height 0.18s var(--iwiki-ease);
}

.onboarding__card {
  position: fixed;
  width: min(20rem, calc(100vw - 2rem));
  min-height: 13rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1rem;
  border-radius: var(--iwiki-radius-lg);
  border: 1px solid var(--iwiki-border-subtle);
  background: var(--iwiki-card);
  box-shadow: var(--iwiki-shadow-md);
  pointer-events: auto;
  transition: transform var(--iwiki-duration) var(--iwiki-ease), opacity var(--iwiki-duration) var(--iwiki-ease);
}

.onboarding__card--center {
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  text-align: center;
}

.onboarding__meta {
  align-self: flex-start;
  padding: 0.125rem 0.5rem;
  border-radius: 999px;
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
  font-size: 0.75rem;
  font-weight: 600;
}

.onboarding__card--center .onboarding__meta { align-self: center; }

.onboarding__title {
  margin: 0;
  font-size: 1.125rem;
  line-height: 1.35;
  font-weight: 700;
  color: var(--iwiki-fg);
}

.onboarding__body {
  margin: 0;
  color: var(--iwiki-muted-fg);
  font-size: 0.875rem;
  line-height: 1.7;
}

.onboarding__actions {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 0.75rem;
  margin-top: auto;
}

.onboarding__skip {
  border: none;
  background: transparent;
  color: var(--iwiki-muted-fg);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}
.onboarding__skip:hover { color: var(--iwiki-fg); }

.onboarding__nav {
  display: flex;
  gap: 0.5rem;
  justify-content: flex-end;
}

.onboarding__button {
  height: 2rem;
  padding: 0 0.75rem;
  border-radius: var(--iwiki-radius);
  border: 1px solid var(--iwiki-border);
  font: inherit;
  font-size: 0.8125rem;
  font-weight: 600;
  cursor: pointer;
}
.onboarding__button:disabled { opacity: 0.55; cursor: default; }
.onboarding__button--secondary { background: var(--iwiki-card); color: var(--iwiki-fg); }
.onboarding__button--primary { border-color: var(--iwiki-primary); background: var(--iwiki-primary); color: var(--iwiki-primary-fg); }

.onboarding--mobile {
  pointer-events: none;
  background: linear-gradient(to top, rgba(15, 23, 42, 0.28), rgba(15, 23, 42, 0.08));
}

.onboarding__card--mobile {
  left: 0;
  right: 0;
  bottom: 0;
  top: auto;
  width: auto;
  min-height: min(50dvh, 24rem);
  max-height: calc(100dvh - 3.25rem);
  border-radius: 22px 22px 0 0;
  padding: 1.125rem 1rem calc(1rem + env(safe-area-inset-bottom, 0px));
  box-shadow: 0 -18px 42px rgba(15, 23, 42, 0.18);
}

@media (prefers-reduced-motion: reduce) {
  .onboarding__spotlight,
  .onboarding__card,
  .onboarding__shade {
    transition: none;
  }
}
</style>

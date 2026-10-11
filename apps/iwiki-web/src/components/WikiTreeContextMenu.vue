<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { SlActionSheet } from '@sse/ui';
import { useIsTouch } from '@/composables/useBreakpoint';
const isTouch = useIsTouch();
import type { TreeContextMenuItem } from '@/composables/wiki/tree-context-types';

const props = defineProps<{
  x: number;
  y: number;
  items: TreeContextMenuItem[];
}>();

const emit = defineEmits<{
  select: [id: string];
  close: [];
}>();

/** 落点先按鼠标位置，挂载后按菜单实际尺寸夹取到视口内（贴底/贴右自动翻转） */
const menuEl = ref<HTMLElement | null>(null);
const pos = ref({ left: props.x, top: props.y });
const VIEWPORT_PAD = 8;

function clampToViewport() {
  const el = menuEl.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  let left = props.x;
  let top = props.y;
  if (left + rect.width > window.innerWidth - VIEWPORT_PAD) {
    left = Math.max(VIEWPORT_PAD, props.x - rect.width);
  }
  if (top + rect.height > window.innerHeight - VIEWPORT_PAD) {
    top = Math.max(VIEWPORT_PAD, props.y - rect.height);
  }
  pos.value = { left: Math.max(VIEWPORT_PAD, left), top: Math.max(VIEWPORT_PAD, top) };
}

function onSelect(id: string) {
  emit('select', id);
  emit('close');
}

function onDocPointerDown(e: Event) {
  const target = e.target as HTMLElement;
  if (target.closest('.tree-ctx, .sl-sheet')) return;
  emit('close');
}

function onScroll() {
  if (isTouch.value) return;
  emit('close');
}

onMounted(() => {
  clampToViewport();
  window.addEventListener('pointerdown', onDocPointerDown, true);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('keydown', onEscape);
});

onUnmounted(() => {
  window.removeEventListener('pointerdown', onDocPointerDown, true);
  window.removeEventListener('scroll', onScroll, true);
  window.removeEventListener('keydown', onEscape);
});

function onEscape(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close');
}
</script>

<template>
  <SlActionSheet v-if="isTouch" :model-value="true" title="文档与目录操作" @update:model-value="!$event && emit('close')">
    <template v-for="item in items" :key="item.id">
      <div v-if="item.dividerBefore" class="tree-ctx__divider" role="separator" />
      <button type="button" class="tree-ctx__item" :class="{ 'tree-ctx__item--danger': item.danger }" :disabled="item.disabled" @click="onSelect(item.id)">{{ item.label }}</button>
    </template>
  </SlActionSheet>
  <Teleport v-else to="body">
    <div
      ref="menuEl"
      class="tree-ctx"
      :style="{ left: `${pos.left}px`, top: `${pos.top}px` }"
      role="menu"
      @mousedown.stop
      @contextmenu.prevent
    >
      <template v-for="item in items" :key="item.id">
        <div v-if="item.dividerBefore" class="tree-ctx__divider" role="separator" />
        <button
          type="button"
          class="tree-ctx__item"
          :class="{ 'tree-ctx__item--danger': item.danger }"
          :disabled="item.disabled"
          role="menuitem"
          @click="onSelect(item.id)"
        >
          {{ item.label }}
        </button>
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
.tree-ctx {
  position: fixed;
  z-index: 1000;
  min-width: 10rem;
  padding: 0.375rem;
  background: #fff;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
}
.tree-ctx__item {
  display: block;
  width: 100%;
  padding: 0.4375rem 0.625rem;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 0.8125rem;
  text-align: left;
  color: var(--iwiki-fg);
  border-radius: calc(var(--iwiki-radius) - 2px);
  cursor: pointer;
}
.tree-ctx__divider {
  height: 1px;
  margin: 0.25rem 0.375rem;
  background: var(--iwiki-border-subtle);
}
.tree-ctx__item:hover:not(:disabled) {
  background: var(--iwiki-muted);
}
.tree-ctx__item--danger {
  color: #dc2626;
}
.tree-ctx__item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.tree-ctx{max-width:calc(100vw - 16px);max-height:calc(100dvh - 16px);overflow:auto}
@media(hover:none) and (pointer:coarse){.tree-ctx__item{min-height:44px;font-size:15px}}
</style>

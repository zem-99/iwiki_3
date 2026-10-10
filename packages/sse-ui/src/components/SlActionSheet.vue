<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';

const props = withDefaults(defineProps<{ modelValue: boolean; title?: string }>(), { title: '操作' });
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();
const panel = ref<HTMLElement>();
let previousFocus: HTMLElement | null = null;
let previousOverflow = '', locked = false;
let dragStart: number | undefined;
const close = () => emit('update:modelValue', false);
function unlock() {
  if (!locked) return;
  document.body.style.overflow = previousOverflow; locked = false;
  if (previousFocus?.isConnected) previousFocus.focus();
}
watch(() => props.modelValue, async open => {
  if (!open) { unlock(); return; }
  previousFocus = document.activeElement as HTMLElement | null;
  previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden'; locked = true;
  await nextTick();
  if (props.modelValue) (panel.value?.querySelector<HTMLElement>('button:not(:disabled)') ?? panel.value)?.focus();
}, { immediate: true });
onBeforeUnmount(unlock);
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); close(); }
  if (event.key !== 'Tab') return;
  const items = Array.from(panel.value?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),[tabindex="0"]') ?? []);
  const first = items[0], last = items.at(-1);
  if (!first) { event.preventDefault(); panel.value?.focus(); return; }
  if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.value)) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}
function startHandleDrag(event: PointerEvent) {
  if (event.isPrimary === false) return;
  dragStart = event.clientY;
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
}
function endHandleDrag(event: PointerEvent) {
  if (dragStart !== undefined && event.clientY - dragStart > 60) close();
  dragStart = undefined;
}
</script>

<template>
  <Teleport to="body">
    <div v-if="modelValue" class="sl-sheet-overlay" @click.self="close" @keydown="keydown">
      <section ref="panel" class="sl-sheet" role="dialog" aria-modal="true" :aria-label="title" tabindex="-1">
        <div class="sl-sheet__handle" aria-hidden="true" @pointerdown="startHandleDrag" @pointerup="endHandleDrag" @pointercancel="dragStart = undefined"><span /></div>
        <header class="sl-sheet__head"><h2>{{ title }}</h2><button type="button" aria-label="关闭操作菜单" @click="close">×</button></header>
        <div class="sl-sheet__body"><slot /></div>
        <button type="button" class="sl-sheet__cancel" @click="close">取消</button>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.sl-sheet-overlay{position:fixed;inset:0;z-index:1200;background:rgb(15 23 42 / 35%);display:flex;align-items:flex-end;justify-content:center;overscroll-behavior:contain}
.sl-sheet{width:min(100%,560px);max-height:85vh;max-height:85dvh;display:flex;flex-direction:column;background:var(--sl-color-bg,#fff);border-radius:20px 20px 0 0;padding:0 16px calc(12px + env(safe-area-inset-bottom));box-sizing:border-box;box-shadow:0 -8px 32px #0f172a1a;outline:none}
.sl-sheet__handle{height:24px;display:grid;place-items:center;touch-action:none;flex:none}.sl-sheet__handle span{width:36px;height:4px;background:#cbd5e1;border-radius:3px}
.sl-sheet__head{display:flex;align-items:center;justify-content:space-between;flex:none}.sl-sheet__head h2{font-size:16px;margin:0;color:#334155}.sl-sheet__head button{width:44px;height:44px;background:none;border:0;font-size:26px;color:#64748b}
.sl-sheet__body{min-height:0;overflow:auto;overscroll-behavior:contain}.sl-sheet__cancel{flex:none;min-height:44px;border:0;border-radius:10px;background:#f1f5f9;margin-top:8px;color:#475569;font:inherit}
</style>

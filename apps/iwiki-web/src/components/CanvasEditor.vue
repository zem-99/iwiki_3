<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import type { CanvasConfig, CanvasElement, CanvasElementKind } from '@/types/canvas';

const props = defineProps<{ modelValue?: Record<string, unknown> }>();
const emit = defineEmits<{ 'update:modelValue': [value: Record<string, unknown>] }>();

const config = computed<CanvasConfig>(() => {
  const raw = props.modelValue as Partial<CanvasConfig> | undefined;
  return {
    version: 1,
    pageSize: raw?.pageSize ?? { width: 794, height: 1123 },
    grid: raw?.grid ?? 8,
    elements: Array.isArray(raw?.elements) ? raw.elements as CanvasElement[] : [],
  };
});
const selectedId = ref<string | null>(null);
/** 正在编辑文字的文本元素：只有它渲染可输入的 textarea，其余时候只是展示 */
const editingId = ref<string | null>(null);
const dragging = ref<{ id: string; dx: number; dy: number } | null>(null);
const editorRef = ref<HTMLElement | null>(null);
/** 键盘只在「在画布里点过」之后才响应，避免在页面别处打字时误删元素 */
const engaged = ref(false);
const hint = ref('');

/* ---------- 提交 / 撤销：每次改动前留一份快照 ---------- */
const history = ref<CanvasElement[][]>([]);
const future = ref<CanvasElement[][]>([]);

function update(elements: CanvasElement[], options: { keepHistory?: boolean } = {}) {
  if (!options.keepHistory) {
    history.value = [...history.value.slice(-49), config.value.elements];
    future.value = [];
  }
  emit('update:modelValue', { ...config.value, elements });
}
function undo() {
  const previous = history.value[history.value.length - 1];
  if (!previous) return;
  history.value = history.value.slice(0, -1);
  future.value = [...future.value, config.value.elements];
  emit('update:modelValue', { ...config.value, elements: previous });
  if (selectedId.value && !previous.some((el) => el.id === selectedId.value)) selectedId.value = null;
}
function redo() {
  const next = future.value[future.value.length - 1];
  if (!next) return;
  future.value = future.value.slice(0, -1);
  history.value = [...history.value, config.value.elements];
  emit('update:modelValue', { ...config.value, elements: next });
}

/* ---------- 增删改 ---------- */
function add(kind: CanvasElementKind) {
  const id = `canvas-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const defaults: Record<CanvasElementKind, Partial<CanvasElement>> = {
    text: { width: 320, height: 80, content: '', fontSize: 18, fontWeight: 500 },
    image: { width: 180, height: 120, content: '图片占位' },
    shape: { width: 180, height: 100, color: '#e0e7ff' },
    divider: { width: 320, height: 2, color: '#cbd5e1' },
    icon: { width: 64, height: 64, content: '✦' },
    skill: { width: 240, height: 36, content: '技能名称 · 80%' },
  };
  const el: CanvasElement = {
    id,
    kind,
    x: 48,
    y: 48 + config.value.elements.length * 24,
    z: config.value.elements.length + 1,
    ...defaults[kind],
  } as CanvasElement;
  selectedId.value = id;
  hint.value = '';
  update([...config.value.elements, el]);
}

const selected = computed(() => config.value.elements.find((el) => el.id === selectedId.value) ?? null);

/** 删除选中元素（退格 / Delete / 面板按钮都走这里） */
function removeSelected() {
  const target = selected.value;
  if (!target) return;
  hint.value = '';
  if (editingId.value === target.id) editingId.value = null;
  update(config.value.elements.filter((el) => el.id !== target.id));
  selectedId.value = null;
}

function duplicateSelected() {
  const target = selected.value;
  if (!target) return;
  const copy: CanvasElement = { ...target, id: `canvas-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, x: target.x + 16, y: target.y + 16, z: config.value.elements.length + 1 };
  selectedId.value = copy.id;
  update([...config.value.elements, copy]);
}

function bringToFront() {
  if (!selected.value) return;
  const max = Math.max(0, ...config.value.elements.map((el) => el.z));
  update(config.value.elements.map((el) => (el.id === selectedId.value ? { ...el, z: max + 1 } : el)));
}
function sendToBack() {
  if (!selected.value) return;
  const min = Math.min(0, ...config.value.elements.map((el) => el.z));
  update(config.value.elements.map((el) => (el.id === selectedId.value ? { ...el, z: min - 1 } : el)));
}

function nudge(dx: number, dy: number) {
  if (!selected.value) return;
  update(config.value.elements.map((el) => (el.id === selectedId.value
    ? { ...el, x: Math.max(0, el.x + dx), y: Math.max(0, el.y + dy) }
    : el)));
}

/* ---------- 拖动 ---------- */
/** 拖动前的快照：松手时若真的移动过，才记进历史 */
const dragBefore = ref<CanvasElement[] | null>(null);

function startDrag(event: PointerEvent, el: CanvasElement) {
  // 触屏没有双击惯例：已选中的文本元素再点一下即进入编辑（第一次点 = 选中）
  if (
    event.pointerType === 'touch' &&
    el.kind === 'text' &&
    selectedId.value === el.id &&
    editingId.value !== el.id
  ) {
    selectedId.value = el.id;
    startEditing(el);
    return;
  }
  selectedId.value = el.id;
  // 点别的元素时先退出文字编辑（双击才会重新进入编辑）
  if (editingId.value && editingId.value !== el.id) editingId.value = null;
  hint.value = '';
  dragBefore.value = config.value.elements;
  dragging.value = { id: el.id, dx: event.clientX - el.x, dy: event.clientY - el.y };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function moveDrag(event: PointerEvent) {
  if (!dragging.value) return;
  const grid = config.value.grid;
  const elements = config.value.elements.map((el) => {
    if (el.id !== dragging.value?.id) return el;
    return {
      ...el,
      x: Math.max(0, Math.round((event.clientX - dragging.value.dx) / grid) * grid),
      y: Math.max(0, Math.round((event.clientY - dragging.value.dy) / grid) * grid),
    };
  });
  // 拖动过程中不写历史，松手时才记一笔
  update(elements, { keepHistory: true });
}

function stopDrag() {
  const before = dragBefore.value;
  const draggedId = dragging.value?.id;
  dragBefore.value = null;
  dragging.value = null;
  if (!before || !draggedId) return;
  const moved = config.value.elements.find((el) => el.id === draggedId);
  const origin = before.find((el) => el.id === draggedId);
  if (moved && origin && (moved.x !== origin.x || moved.y !== origin.y)) {
    history.value = [...history.value.slice(-49), before];
    future.value = [];
  }
}

/** 双击文本元素进入编辑：单击只选中，退格才能删掉整个元素 */
function startEditing(el: CanvasElement) {
  if (el.kind !== 'text') return;
  selectedId.value = el.id;
  editingId.value = el.id;
  void nextTick(() => {
    const box = editorRef.value?.querySelector<HTMLTextAreaElement>('textarea');
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  });
}

function stopEditing() {
  editingId.value = null;
}

/** 输入文字：逐字输入不写历史（文本框自身的撤销足够用） */
function updateText(el: CanvasElement, value: string) {
  update(config.value.elements.map((item) => (item.id === el.id ? { ...item, content: value } : item)), { keepHistory: true });
}

/* ---------- 键盘：退格 / Delete 删除，以及常用快捷键 ---------- */
function onKeyDown(event: KeyboardEvent) {
  if (!engaged.value) return;
  const target = event.target as HTMLElement | null;
  // 正在编辑文字：所有按键都交给文本框（Esc 退出编辑），否则退格既删字又删元素
  if (target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT' || target?.isContentEditable) {
    if (event.key === 'Escape') {
      stopEditing();
      target.blur();
    }
    return;
  }
  const meta = event.ctrlKey || event.metaKey;

  if (meta && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    return;
  }
  if (meta && event.key.toLowerCase() === 'y') { event.preventDefault(); redo(); return; }
  if (meta && event.key.toLowerCase() === 'd') { event.preventDefault(); duplicateSelected(); return; }
  if (meta && event.key.toLowerCase() === 'a') return; // 交给浏览器（选中文本）
  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (!selected.value) return;
    event.preventDefault();
    removeSelected();
    return;
  }
  if (event.key === 'Escape') {
    selectedId.value = null;
    return;
  }
  if (event.key.startsWith('Arrow') && selected.value) {
    event.preventDefault();
    const step = event.shiftKey ? config.value.grid * 4 : config.value.grid;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    nudge(dx, dy);
  }
}

function onPointerDownOutside(event: PointerEvent) {
  engaged.value = Boolean(editorRef.value?.contains(event.target as Node));
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('pointerdown', onPointerDownOutside, true);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown);
  document.removeEventListener('pointerdown', onPointerDownOutside, true);
});
</script>

<template>
  <div ref="editorRef" class="canvas-editor">
    <aside class="canvas-editor__tools">
      <strong>组件</strong>
      <button type="button" @click="add('text')">文本</button>
      <button type="button" @click="add('image')">图片</button>
      <button type="button" @click="add('shape')">形状</button>
      <button type="button" @click="add('divider')">分割线</button>
      <button type="button" @click="add('icon')">图标</button>
      <button type="button" @click="add('skill')">技能条</button>

      <strong class="canvas-editor__gap">选中元素</strong>
      <button v-if="selected?.kind === 'text'" type="button" @click="startEditing(selected)">编辑文字</button>
      <button type="button" :disabled="!selected" @click="duplicateSelected">复制一份</button>
      <button type="button" :disabled="!selected" @click="bringToFront">置于顶层</button>
      <button type="button" :disabled="!selected" @click="sendToBack">置于底层</button>
      <button type="button" class="canvas-editor__danger" :disabled="!selected" @click="removeSelected">删除</button>

      <p class="canvas-editor__hint">
        {{ selected ? 'Delete / 退格 删除选中元素，方向键微调位置' : '点选元素后可用 Delete / 退格 删除' }}<br />
        双击文本元素编辑文字 · Ctrl+Z 撤销 · Ctrl+D 复制一份
      </p>
    </aside>

    <div class="canvas-editor__viewport">
      <div
        class="canvas-editor__page"
        :style="{ width: `${config.pageSize.width}px`, height: `${config.pageSize.height}px` }"
        @pointermove="moveDrag"
        @pointerup="stopDrag"
        @pointercancel="stopDrag"
        @pointerdown="selectedId = null; stopEditing()"
      >
        <div
          v-for="el in config.elements"
          :key="el.id"
          class="canvas-editor__element"
          :class="[`canvas-editor__element--${el.kind}`, { 'canvas-editor__element--selected': selectedId === el.id }]"
          :style="{ left: `${el.x}px`, top: `${el.y}px`, width: `${el.width}px`, height: `${el.height}px`, zIndex: el.z, color: el.color, fontSize: `${el.fontSize ?? 14}px`, fontWeight: el.fontWeight ?? 400 }"
          @pointerdown.stop="startDrag($event, el)"
          @dblclick.stop="startEditing(el)"
        >
          <textarea
            v-if="el.kind === 'text' && editingId === el.id"
            :value="el.content"
            placeholder="输入文字"
            @input="updateText(el, ($event.target as HTMLTextAreaElement).value)"
            @blur="stopEditing"
          />
          <span v-else-if="el.kind === 'text'" class="canvas-editor__text">{{ el.content }}</span>
          <span v-else>{{ el.content }}</span>
        </div>

        <p v-if="!config.elements.length" class="canvas-editor__empty">
          从左侧添加组件，拖到合适的位置；选中后按 Delete 或退格即可删除。
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.canvas-editor { display: flex; min-height: 0; height: 100%; background: #f1f5f9; }
.canvas-editor__tools { display: flex; flex-direction: column; gap: .35rem; width: 9.5rem; flex: 0 0 9.5rem; padding: 1rem .75rem; border-right: 1px solid #dbe2ea; background: #fff; overflow: auto; }
.canvas-editor__tools strong { margin-bottom: .35rem; font-size: .75rem; color: #475569; }
.canvas-editor__gap { margin-top: .9rem; }
.canvas-editor__tools button { padding: .45rem .55rem; border: 1px solid #dbe2ea; border-radius: 5px; background: #fff; text-align: left; font: inherit; font-size: .75rem; cursor: pointer; }
.canvas-editor__tools button:hover:not(:disabled) { border-color: #6366f1; background: #eef2ff; }
.canvas-editor__tools button:disabled { opacity: .45; cursor: not-allowed; }
.canvas-editor__danger:hover:not(:disabled) { border-color: #dc2626 !important; background: #fef2f2 !important; color: #b42318; }
.canvas-editor__hint { margin: .5rem 0 0; color: #64748b; font-size: .6875rem; line-height: 1.5; }
.canvas-editor__viewport { flex: 1; min-width: 0; overflow: auto; padding: 2rem; }
.canvas-editor__page { position: relative; margin: 0 auto; background: #fff; box-shadow: 0 8px 30px rgb(15 23 42 / 12%); background-image: linear-gradient(#f1f5f9 1px, transparent 1px), linear-gradient(90deg, #f1f5f9 1px, transparent 1px); background-size: 8px 8px; }
.canvas-editor__empty { position: absolute; left: 50%; top: 45%; transform: translate(-50%, -50%); width: min(26rem, 80%); margin: 0; color: #94a3b8; font-size: .8125rem; text-align: center; line-height: 1.6; }
.canvas-editor__element { position: absolute; display: flex; align-items: center; overflow: hidden; padding: .4rem; border: 1px solid transparent; cursor: move; user-select: none; }
.canvas-editor__element--selected { border-color: #6366f1; outline: 2px solid rgb(99 102 241 / 15%); }
.canvas-editor__element--text { align-items: flex-start; }
.canvas-editor__element--text textarea { width: 100%; height: 100%; resize: none; border: 0; outline: 0; background: transparent; font: inherit; }
.canvas-editor__text { width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; }
.canvas-editor__element--text textarea::placeholder { color: #b6bec9; }
.canvas-editor__element--image { justify-content: center; background: #e2e8f0; color: #64748b; }
.canvas-editor__element--shape { border-radius: 8px; background: #e0e7ff; }
.canvas-editor__element--divider { padding: 0; background: #cbd5e1; }
.canvas-editor__element--icon { justify-content: center; font-size: 2rem; }
.canvas-editor__element--skill { border-radius: 4px; background: #dbeafe; color: #1d4ed8; }

@media(max-width:900px){.canvas-editor{flex-direction:column;min-height:65dvh}.canvas-editor__tools{width:100%;flex:0 0 auto;max-height:150px;flex-direction:row;flex-wrap:wrap;padding:8px;gap:6px;box-sizing:border-box}.canvas-editor__tools strong,.canvas-editor__hint{display:none}.canvas-editor__tools button{min-height:44px;white-space:nowrap}.canvas-editor__viewport{padding:12px}}
</style>

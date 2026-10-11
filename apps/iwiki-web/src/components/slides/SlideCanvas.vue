<script setup lang="ts">
/**
 * 幻灯片画布：把一页 Slide 渲染成等比缩放的画面。
 *
 * 四处共用同一份渲染（缩略图栏 / 编辑画布 / 阅读端 / 放映），
 * 保证「编辑所见 = 阅读所见 = 放映所见」。
 * interactive=true 时额外提供：选中框、八向控制点缩放、拖动、双击文本内联编辑。
 */
import { computed, nextTick, ref, watch } from 'vue';
import type { Slide, SlideElement, SlideParagraph, SlideSize, SlideTextSegment, SlideAlign } from '@/types/slides';
import { SLIDE_BASE_SIZE, elementParagraphs, elementText, paragraphsToText } from '@/types/slides';
import { normalizeColor, slideAspect, slideFontCss } from './constants';

const props = withDefaults(
  defineProps<{
    slide: Slide | null;
    size?: SlideSize;
    /** 渲染宽度（px）；高度按画布比例自动 */
    width?: number;
    /** 编辑交互（选中/拖动/缩放/文本编辑） */
    interactive?: boolean;
    selectedId?: string | null;
    /** 默认字体颜色（模板正文色），元素未指定颜色时用它 */
    defaultColor?: string;
    /** 默认字体档位（模板） */
    defaultFontFace?: string;
  }>(),
  { size: '16_9', width: 960, interactive: false, selectedId: null, defaultColor: '', defaultFontFace: '' }
);

const emit = defineEmits<{
  select: [id: string | null];
  move: [payload: { id: string; x: number; y: number }];
  resize: [payload: { id: string; x: number; y: number; w: number; h: number }];
  'text-change': [payload: { id: string; text: string; paragraphs: SlideParagraph[] }];
  'edit-end': [];
}>();

const base = computed(() => SLIDE_BASE_SIZE[props.size]);
/** 逻辑 pt → 屏幕 px 的缩放比 */
const scale = computed(() => props.width / base.value.width);
const height = computed(() => base.value.height * scale.value);

const rootStyle = computed(() => ({
  width: `${props.width}px`,
  height: `${height.value}px`,
  aspectRatio: slideAspect(props.size),
  background: props.slide?.background?.color || '#ffffff',
}));

/** 让一屏内可交互元素按 z 序渲染（后加的在上） */
const elements = computed<SlideElement[]>(() => props.slide?.elements ?? []);

function elStyle(el: SlideElement) {
  return {
    left: `${el.x * scale.value}px`,
    top: `${el.y * scale.value}px`,
    width: `${el.w * scale.value}px`,
    height: `${el.h * scale.value}px`,
    zIndex: '1',
  };
}

function textStyle(el: SlideElement) {
  return {
    fontFamily: slideFontCss(el.fontFace || props.defaultFontFace),
    fontSize: `${(el.fontSize ?? 18) * scale.value}px`,
    lineHeight: String(el.lineHeight ?? 1.4),
    // 元素级 = 整框兜底，被片段级覆盖
    color: el.color || props.defaultColor || '#1f2937',
    fontWeight: el.bold ? '700' : '400',
    fontStyle: el.italic ? 'italic' : 'normal',
    textDecoration: [el.underline ? 'underline' : '', el.strike ? 'line-through' : ''].filter(Boolean).join(' ') || 'none',
    textAlign: el.align ?? 'left',
    background: el.highlight || 'transparent',
  };
}

/** 片段样式：只输出「显式设置」的那几项，其余继承元素级 / 画布默认 */
function segmentStyle(seg: SlideTextSegment) {
  const style: Record<string, string> = {};
  if (seg.color) style.color = seg.color;
  if (seg.highlight) style.background = seg.highlight;
  if (seg.bold) style.fontWeight = '700';
  if (seg.italic) style.fontStyle = 'italic';
  const deco = [seg.underline ? 'underline' : '', seg.strike ? 'line-through' : ''].filter(Boolean).join(' ');
  if (deco) style.textDecoration = deco;
  return style;
}

function shapeStyle(el: SlideElement) {
  return {
    background: el.fill || '#dbe4ff',
    border: el.outlineWidth ? `${el.outlineWidth * scale.value}px solid ${el.outlineColor || '#94a3b8'}` : 'none',
    borderRadius: el.shape === 'ellipse' ? '50%' : '2px',
  };
}

/* ---------------- 交互：选中 / 拖动 / 缩放 ---------------- */
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
type Handle = (typeof HANDLES)[number];


function onRootDown() {
  // 点到空白：先提交正在编辑的文本，再清空选中
  if (editingId.value) commitEdit();
  emit('select', null);
}

function onElDown(el: SlideElement, event: PointerEvent) {
  if (!props.interactive || editingId.value === el.id) return;
  emit('select', el.id);
  const startX = event.clientX;
  const startY = event.clientY;
  const originX = el.x;
  const originY = el.y;
  const onMove = (ev: PointerEvent) => {
    emit('move', {
      id: el.id,
      x: Math.round(originX + (ev.clientX - startX) / scale.value),
      y: Math.round(originY + (ev.clientY - startY) / scale.value),
    });
  };
  const onUp = () => {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.body.style.cursor = '';
  };
  document.body.style.cursor = 'move';
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
}

function onHandleDown(el: SlideElement, handle: Handle, event: PointerEvent) {
  if (!props.interactive) return;
  event.stopPropagation();
  const startX = event.clientX;
  const startY = event.clientY;
  const box = { x: el.x, y: el.y, w: el.w, h: el.h };
  const minSize = 20;
  const onMove = (ev: PointerEvent) => {
    const dx = (ev.clientX - startX) / scale.value;
    const dy = (ev.clientY - startY) / scale.value;
    let { x, y, w, h } = box;
    if (handle.includes('e')) w = Math.max(minSize, box.w + dx);
    if (handle.includes('s')) h = Math.max(minSize, box.h + dy);
    if (handle.includes('w')) {
      w = Math.max(minSize, box.w - dx);
      x = box.x + (box.w - w);
    }
    if (handle.includes('n')) {
      h = Math.max(minSize, box.h - dy);
      y = box.y + (box.h - h);
    }
    emit('resize', { id: el.id, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  };
  const onUp = () => {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
}

function handleStyle(handle: Handle) {
  const map: Record<Handle, { left: string; top: string; cursor: string }> = {
    nw: { left: '-4px', top: '-4px', cursor: 'nwse-resize' },
    n: { left: '50%', top: '-4px', cursor: 'ns-resize' },
    ne: { left: 'calc(100% - 4px)', top: '-4px', cursor: 'nesw-resize' },
    e: { left: 'calc(100% - 4px)', top: '50%', cursor: 'ew-resize' },
    se: { left: 'calc(100% - 4px)', top: 'calc(100% - 4px)', cursor: 'nwse-resize' },
    s: { left: '50%', top: 'calc(100% - 4px)', cursor: 'ns-resize' },
    sw: { left: '-4px', top: 'calc(100% - 4px)', cursor: 'nesw-resize' },
    w: { left: '-4px', top: '50%', cursor: 'ew-resize' },
  };
  const pos = map[handle];
  return { left: pos.left, top: pos.top, cursor: pos.cursor, transform: 'translate(-50%, -50%)' };
}

/* ---------------- 文本原位编辑（双击直接在框内改字） ----------------
 * 关键：编辑期间**不提交快照**（本地 DOM 为权威），blur 时一次性提交。
 * 否则每敲一个字都会重建快照 → Vue 重渲染该节点 → 光标跳回开头。 */
const rootRef = ref<HTMLElement | null>(null);
const editingId = ref<string | null>(null);

function elDom(id: string): HTMLElement | null {
  return rootRef.value?.querySelector<HTMLElement>(`[data-el-id="${CSS.escape(id)}"]`) ?? null;
}

function startEdit(el: SlideElement, event?: MouseEvent) {
  if (!props.interactive || el.type !== 'text') return;
  emit('select', el.id);
  // 先把「点击位置」换算成 Range（此时元素还是普通文本，能命中字符）
  let range: Range | null = null;
  if (event) {
    const doc = document as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    if (typeof doc.caretRangeFromPoint === 'function') {
      range = doc.caretRangeFromPoint(event.clientX, event.clientY);
    } else if (typeof doc.caretPositionFromPoint === 'function') {
      const pos = doc.caretPositionFromPoint(event.clientX, event.clientY);
      if (pos) {
        range = document.createRange();
        range.setStart(pos.offsetNode, pos.offset);
        range.collapse(true);
      }
    }
  }
  editingId.value = el.id;
  void nextTick(() => {
    const host = elDom(el.id);
    if (!host) return;
    // 编辑层是独立节点（Vue 不管理其子节点）：这里注入一次富文本 HTML 作为初始内容
    host.innerHTML = buildEditableHtml(el);
    host.focus();
    // 元素内容没被 Vue 重建（提交前快照不变），Range 依然有效 → 光标落在双击处
    if (range && host.contains(range.startContainer)) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    } else {
      // 兜底：光标放到末尾
      const sel = window.getSelection();
      const fallback = document.createRange();
      fallback.selectNodeContents(host);
      fallback.collapse(false);
      sel?.removeAllRanges();
      sel?.addRange(fallback);
    }
  });
}

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function segCssText(seg: SlideTextSegment) {
  const style = segmentStyle(seg);
  return Object.entries(style)
    .map(([k, v]) => `${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}:${v}`)
    .join(';');
}

/** 段落/片段 → 可编辑 HTML（进入编辑时注入一次） */
function buildEditableHtml(el: SlideElement) {
  return elementParagraphs(el)
    .map((para) => {
      const align = para.align ?? el.align;
      const styleAttr = align && align !== 'left' ? ` style="text-align:${align}"` : '';
      const inner = para.segments
        .map((seg) => {
          const css = segCssText(seg);
          const body = escapeHtml(seg.text);
          return css ? `<span style="${css}">${body}</span>` : body;
        })
        .join('');
      return `<div${styleAttr}>${inner || '<br>'}</div>`;
    })
    .join('');
}

/** 读「显式」写在该元素上的样式（不看继承，避免把元素级兜底当成片段样式） */
function readInlineStyle(el: HTMLElement): Partial<SlideTextSegment> {
  const out: Partial<SlideTextSegment> = {};
  const tag = el.tagName.toLowerCase();
  if (tag === 'b' || tag === 'strong') out.bold = true;
  if (tag === 'i' || tag === 'em') out.italic = true;
  if (tag === 'u') out.underline = true;
  if (tag === 's' || tag === 'strike' || tag === 'del') out.strike = true;
  const inline = el.style;
  if (inline.backgroundColor) out.highlight = normalizeColor(inline.backgroundColor);
  if (inline.color) out.color = normalizeColor(inline.color);
  if (inline.fontWeight === 'bold' || Number(inline.fontWeight) >= 600) out.bold = true;
  if (inline.fontStyle === 'italic') out.italic = true;
  const deco = `${inline.textDecorationLine ?? ''} ${inline.textDecoration ?? ''}`;
  if (deco.includes('underline')) out.underline = true;
  if (deco.includes('line-through')) out.strike = true;
  return out;
}

function sameStyle(a: Partial<SlideTextSegment>, b: Partial<SlideTextSegment>) {
  return (
    (a.color ?? '') === (b.color ?? '') &&
    (a.highlight ?? '') === (b.highlight ?? '') &&
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    Boolean(a.strike) === Boolean(b.strike)
  );
}

/** 收集一段内的片段：按字符遍历，样式相同的相邻字符合并，减少碎片 */
function collectSegments(root: HTMLElement): SlideTextSegment[] {
  const out: SlideTextSegment[] = [];
  const push = (text: string, style: Partial<SlideTextSegment>) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && sameStyle(last, style)) {
      last.text += text;
      return;
    }
    out.push({ text, ...style });
  };
  const walk = (node: Node, style: Partial<SlideTextSegment>) => {
    if (node.nodeType === Node.TEXT_NODE) {
      push((node.textContent ?? '').replace(/\u200b/g, ''), style);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.tagName.toLowerCase() === 'br') {
      push('\n', style);
      return;
    }
    const next = { ...style, ...readInlineStyle(el) };
    for (const child of Array.from(el.childNodes)) walk(child, next);
  };
  walk(root, {});
  return out;
}

function isBlockEl(el: HTMLElement) {
  return ['DIV', 'P', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE'].includes(el.tagName);
}

/** 编辑 DOM → 段落/片段（提交时调用） */
function parseEditable(host: HTMLElement): { paragraphs: SlideParagraph[]; text: string } {
  const childEls = Array.from(host.children).filter((n): n is HTMLElement => n instanceof HTMLElement);
  const blocks = childEls.filter(isBlockEl);
  const targets: HTMLElement[] = blocks.length ? blocks : [host];
  const flat: SlideParagraph[] = [];
  for (const block of targets) {
    // 段内软换行（<br>）会变成片段里的 \n，这里再按 \n 拆成多段，保证「一行 = 一段」
    const segments = collectSegments(block);
    const lines: SlideTextSegment[][] = [[]];
    for (const seg of segments) {
      const parts = seg.text.split('\n');
      parts.forEach((part, index) => {
        if (index > 0) lines.push([]);
        if (part) lines[lines.length - 1]!.push({ ...seg, text: part });
      });
    }
    // 只看内联/属性上的显式对齐：继承来的值不算（否则整框对齐会被写进每一段）
    const inlineAlign = (block.style.textAlign || block.getAttribute('align') || '').toLowerCase();
    const align = (['left', 'center', 'right', 'justify'] as const).includes(inlineAlign as SlideAlign)
      ? (inlineAlign as SlideAlign)
      : undefined;
    for (const segs of lines) {
      const para: SlideParagraph = { segments: segs.length ? segs : [{ text: '' }] };
      if (align) para.align = align;
      flat.push(para);
    }
  }
  return { paragraphs: flat, text: paragraphsToText(flat) };
}

/** 提交编辑内容（失焦时调用）：只在真的改了才写回 */
function commitEdit() {
  const id = editingId.value;
  if (!id) return;
  const host = elDom(id);
  const el = elements.value.find((item) => item.id === id);
  editingId.value = null;
  if (!host || !el) {
    emit('edit-end');
    return;
  }
  const { paragraphs, text } = parseEditable(host);
  const changed = text !== elementText(el) || JSON.stringify(paragraphs) !== JSON.stringify(el.paragraphs ?? null);
  if (changed) emit('text-change', { id, text, paragraphs });
  emit('edit-end');
}

/* ---------------- 选区级样式：供工具栏作用于「选中的那几个字」 ---------------- */
function hasEditingSelection(): boolean {
  const id = editingId.value;
  if (!id) return false;
  const host = elDom(id);
  const sel = window.getSelection();
  if (!host || !sel || sel.rangeCount === 0) return false;
  return Boolean(sel.anchorNode && host.contains(sel.anchorNode));
}

/** 对选中的文字执行行内样式命令（荧光笔 / 字体颜色 / 粗斜下删） */
function applyInlineStyle(command: string, value?: string): boolean {
  const id = editingId.value;
  const host = id ? elDom(id) : null;
  if (!host) return false;
  host.focus();
  document.execCommand('styleWithCSS', false, 'true');
  return document.execCommand(command, false, value);
}

/** 对选区覆盖的段落执行对齐命令（行级对齐） */
function applyParagraphAlign(align: SlideAlign): boolean {
  const map: Record<SlideAlign, string> = {
    left: 'justifyLeft',
    center: 'justifyCenter',
    right: 'justifyRight',
    justify: 'justifyFull',
  };
  return applyInlineStyle(map[align]);
}

function onEditKeydown(event: KeyboardEvent) {
  // Esc 结束编辑；Enter 正常换行
  if (event.key === 'Escape') {
    event.preventDefault();
    commitEdit();
  }
  event.stopPropagation();
}

/** 双击进入文本编辑（图片/形状双击不处理） */
function onElDblClick(el: SlideElement, event: MouseEvent) {
  if (el.type === 'text') startEdit(el, event);
}

/** 外部切换页码/退出编辑态时收尾 */
watch(
  () => props.slide?.id,
  () => {
    editingId.value = null;
  }
);

defineExpose({
  startEdit,
  commitEdit,
  editingId,
  hasEditingSelection,
  applyInlineStyle,
  applyParagraphAlign,
});
</script>

<template>
  <div ref="rootRef" class="sl-canvas" :style="rootStyle" @pointerdown="onRootDown">
    <div
      v-for="el in elements"
      :key="el.id"
      class="sl-canvas__el"
      :class="{ 'sl-canvas__el--selected': interactive && el.id === selectedId && editingId !== el.id }"
      :style="elStyle(el)"
      @pointerdown.stop="onElDown(el, $event)"
    >
      <template v-if="el.type === 'text'">
        <!-- 编辑层：独立节点，Vue 不管理子节点（内容由 buildEditableHtml 注入） -->
        <div
          v-if="editingId === el.id"
          class="sl-canvas__text sl-canvas__text--editing"
          :style="textStyle(el)"
          :data-el-id="el.id"
          contenteditable="true"
          spellcheck="false"
          @blur="commitEdit"
          @keydown="onEditKeydown"
          @pointerdown.stop
        />
        <div
          v-else
          class="sl-canvas__text"
          :style="textStyle(el)"
          :data-el-id="el.id"
          @dblclick.stop="onElDblClick(el, $event)"
        >
          <div
            v-for="(para, pi) in elementParagraphs(el)"
            :key="pi"
            class="sl-canvas__para"
            :style="{ textAlign: para.align ?? el.align ?? 'left' }"
          ><span
            v-for="(seg, si) in para.segments"
            :key="si"
            :style="segmentStyle(seg)"
          >{{ seg.text }}</span></div>
        </div>
      </template>
      <img v-else-if="el.type === 'image'" class="sl-canvas__img" :src="el.src" :alt="''" draggable="false" />
      <div v-else class="sl-canvas__shape" :style="shapeStyle(el)">
        <svg v-if="el.shape === 'triangle'" viewBox="0 0 100 100" preserveAspectRatio="none">
          <polygon points="50,0 100,100 0,100" :fill="el.fill || '#dbe4ff'" />
        </svg>
      </div>

      <button v-if="interactive && el.id === selectedId && editingId !== el.id && el.type === 'text'" type="button" class="sl-canvas__touch-edit" @pointerdown.stop @click.stop="startEdit(el)">编辑文字</button>
      <template v-if="interactive && el.id === selectedId && editingId !== el.id">
        <span
          v-for="handle in HANDLES"
          :key="handle"
          class="sl-canvas__handle"
          :style="handleStyle(handle)"
          @pointerdown="onHandleDown(el, handle, $event)"
        />
      </template>
    </div>

  </div>
</template>

<style scoped>
.sl-canvas {
  position: relative;
  overflow: hidden;
  box-shadow: 0 6px 24px rgb(15 23 42 / 12%);
  user-select: none;
  cursor: default;
}
.sl-canvas__el {
  position: absolute;
  box-sizing: border-box;
}
.sl-canvas__el--selected { outline: 1.5px solid var(--iwiki-primary, #2563eb); }
.sl-canvas__el:hover .sl-canvas__text { cursor: text; }
.sl-canvas__para { min-height: 1em; }
.sl-canvas__text {
  width: 100%;
  height: 100%;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  overflow: hidden;
  box-sizing: border-box;
}
.sl-canvas__img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  pointer-events: none;
}
.sl-canvas__shape { width: 100%; height: 100%; box-sizing: border-box; }
.sl-canvas__shape svg { width: 100%; height: 100%; display: block; }
.sl-canvas__handle {
  position: absolute;
  width: 8px;
  height: 8px;
  border: 1px solid var(--iwiki-primary, #2563eb);
  border-radius: 2px;
  background: #fff;
}
.sl-canvas__text--editing {
  cursor: text;
  user-select: text;
  outline: 1px dashed var(--iwiki-primary, #2563eb);
  outline-offset: 1px;
}

.sl-canvas__touch-edit{display:none}
@media(hover:none) and (pointer:coarse){.sl-canvas__touch-edit{display:block;position:absolute;left:0;top:0;z-index:3;min-height:36px;padding:4px 10px;background:#2563eb;color:white;border:0;border-radius:6px;font-size:12px}.sl-canvas__handle{min-width:18px;min-height:18px;touch-action:none}}
</style>

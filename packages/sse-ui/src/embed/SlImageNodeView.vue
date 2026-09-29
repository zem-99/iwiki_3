<script setup lang="ts">
/**
 * 图片块的 nodeView：在原生图片渲染之上加「右键气泡」，
 * 让图片也能像 PPT/PDF/HTML/附件块一样发起评论。
 *
 * 块锚点用图片地址派生出的稳定 id（同一张图重复插入时共用锚点，属可接受折中），
 * 父级通过 data-embed-block 找到 DOM 做评论输入卡定位。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/vue-3';

const props = defineProps<NodeViewProps>();
const src = computed(() => String(props.node.attrs.src ?? ''));
const alt = computed(() => String(props.node.attrs.alt ?? ''));

/** 稳定块 id：用地址派生的短哈希（图片节点本身没有 blockId 属性） */
function hash(input: string): string {
  let h = 5381;
  for (let i = 0; i < input.length; i += 1) h = ((h << 5) + h + input.charCodeAt(i)) | 0;
  return Math.abs(h).toString(36);
}
const blockId = computed(() => `img-${hash(src.value)}`);

const menu = ref<{ x: number; y: number } | null>(null);
function onContextMenu(event: MouseEvent) {
  if (props.editor.isEditable === false) return;
  event.preventDefault();
  event.stopPropagation();
  menu.value = { x: event.clientX, y: event.clientY };
}
function closeMenu() {
  menu.value = null;
}
function commentBlock() {
  closeMenu();
  props.extension.options.onComment?.({ name: alt.value || '图片', blockId: blockId.value });
}
function removeBlock() {
  closeMenu();
  const pos = typeof props.getPos === 'function' ? props.getPos() : null;
  if (typeof pos === 'number') props.editor.chain().focus().deleteRange({ from: pos, to: pos + 1 }).run();
}
function onDocumentPointerDown(event: MouseEvent) {
  if ((event.target as HTMLElement | null)?.closest('.sl-image__menu')) return;
  closeMenu();
}
onMounted(() => document.addEventListener('pointerdown', onDocumentPointerDown, true));
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocumentPointerDown, true));
</script>

<template>
  <NodeViewWrapper
    class="sl-image"
    :data-embed-block="blockId"
    contenteditable="false"
    @contextmenu="onContextMenu"
  >
    <img v-if="src" class="sl-image__img" :src="src" :alt="alt" :title="alt || '图片'" draggable="false" />
    <span v-else class="sl-image__broken">图片地址为空</span>

    <Teleport to="body">
      <div
        v-if="menu"
        class="sl-image__menu"
        :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
        @pointerdown.stop
        @contextmenu.prevent
      >
        <button v-if="extension.options.onComment" type="button" @click="commentBlock">
          评论这张图片
        </button>
        <a class="sl-image__menu-link" :href="src" target="_blank" rel="noopener">新标签查看原图</a>
        <a class="sl-image__menu-link" :href="src" download>下载图片</a>
        <button type="button" class="sl-image__menu-danger" @click="removeBlock">移除图片</button>
      </div>
    </Teleport>
  </NodeViewWrapper>
</template>

<style scoped>
.sl-image { margin: 0.5rem 0; }
.sl-image__img { display: block; max-width: 100%; height: auto; border-radius: 6px; }
.sl-image__broken { font-size: 0.76rem; color: var(--iwiki-danger, #dc2626); }
.sl-image__menu {
  position: fixed;
  z-index: 2100;
  min-width: 10rem;
  padding: 0.25rem;
  border: 1px solid var(--iwiki-border, #e5e7eb);
  border-radius: 8px;
  background: var(--iwiki-card, #fff);
  box-shadow: 0 10px 28px rgb(15 23 42 / 18%);
}
.sl-image__menu button,
.sl-image__menu-link {
  display: block;
  width: 100%;
  padding: 0.4rem 0.6rem;
  border: 0;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  font: inherit;
  font-size: 0.78rem;
  color: var(--iwiki-fg, #111827);
  text-decoration: none;
  cursor: pointer;
  box-sizing: border-box;
}
.sl-image__menu button:hover,
.sl-image__menu-link:hover { background: var(--iwiki-muted, #f2f3f5); }
.sl-image__menu-danger { color: var(--iwiki-danger, #dc2626); }
</style>

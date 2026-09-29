<script setup lang="ts">
/**
 * 只读渲染结构化正文（编辑器文档 JSON）。
 * 与编辑器共用同一套 schema，因此「编辑时看到的」和「发布后渲染的」完全一致，
 * 不再经过 Markdown 往返。
 */
import { getCurrentInstance, onBeforeUnmount, ref, watch } from 'vue';
import { Editor, type JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import { Table } from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Image from '@tiptap/extension-image';
import { common, createLowlight } from 'lowlight';
import { VideoEmbed } from '../markdown/video-node';
import { RichEmbed } from '../embed/embed-node';
import { DiagramEmbed } from '../embed/diagram-node';
import { InlineFontMark } from '../markdown/inline-font-mark';
import { InlineAlignMark } from '../markdown/inline-align-mark';

const props = defineProps<{ doc: Record<string, unknown> }>();

const lowlight = createLowlight(common);
const root = ref<HTMLElement | null>(null);
let editor: Editor | null = null;

function mount() {
  const element = root.value;
  if (!element) return;
  editor?.destroy();
  // 防御性归一化：缺顶层 type:doc 的 JSON 会被 Tiptap 静默渲染成空白
  const doc = props.doc;
  const normalized =
    doc && typeof doc === 'object' && doc.type !== 'doc'
      ? ({ type: 'doc', ...doc } as Record<string, unknown>)
      : doc;
  editor = new Editor({
    element,
    editable: false,
    content: normalized as JSONContent,
    // 自定义 nodeView（万能文档的嵌入块）需要 Vue 组件上下文，手动 new Editor 时必须显式传。
    // 注意要传「内部实例」（它有 appContext），传 .proxy 拿不到 appContext，nodeView 不会接管渲染。
    contentComponent: getCurrentInstance() as never,
    extensions: [
      StarterKit.configure({ codeBlock: false }),
      Link.configure({ openOnClick: false, autolink: true }),
      // 与编辑器同一套 schema：正文里的行内字体标记要能原样渲染，
      // 否则含字体覆盖的文档 JSON 会让渲染器直接抛错（内容空白）
      InlineFontMark,
      // 与编辑器同一套 schema：正文里的行内对齐标记要能原样渲染，
      // 否则含对齐覆盖的文档 JSON 会让渲染器直接抛错（内容空白）
      InlineAlignMark,
      // 与编辑器同一套 schema：正文里的图片节点要能原样渲染出来
      Image.configure({ inline: false, allowBase64: false }),
      VideoEmbed.configure({ readonly: true }),
      // 万能文档的富内容嵌入块：查看页同样用同一套 nodeView（PDF 翻页、HTML 内嵌照常可用）
      RichEmbed.configure({ readonly: true }),
      DiagramEmbed.configure({ readonly: true }),
      Table,
      TableRow,
      TableHeader,
      TableCell,
      CodeBlockLowlight.configure({ lowlight, defaultLanguage: 'plaintext' }),
    ],
  } as never);
}

watch([() => props.doc, root], mount, { immediate: true });
onBeforeUnmount(() => {
  editor?.destroy();
  editor = null;
});
</script>

<template>
  <div ref="root" class="sl-doc-viewer" />
</template>

<style scoped>
.sl-doc-viewer { display: block; }
.sl-doc-viewer :deep(img) {
  /* 只读渲染也要和编辑时一样大，否则「编辑时看到的 = 发布后」又不成立 */
  max-width: min(100%, var(--sl-content-img-max-width, 720px));
  max-height: var(--sl-content-img-max-height, 540px);
  width: auto;
  height: auto;
  display: block;
  margin: 1rem auto;
  border-radius: 4px;
}
.sl-doc-viewer :deep(.sl-md-video-embed) {
  display: block;
  width: min(100%, 900px);
  aspect-ratio: 16 / 9;
  margin: 1rem auto;
  border: 0;
  border-radius: 8px;
  background: #0f172a;
}
</style>

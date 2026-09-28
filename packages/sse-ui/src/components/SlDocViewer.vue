<script setup lang="ts">
/**
 * 只读渲染结构化正文（编辑器文档 JSON）。
 * 与编辑器共用同一套 schema，因此「编辑时看到的」和「发布后渲染的」完全一致，
 * 不再经过 Markdown 往返。
 */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { Editor, type JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import { Table } from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { common, createLowlight } from 'lowlight';
import { VideoEmbed } from '../markdown/video-node';
import { CaptionImage } from '../markdown/caption-image';
import { CaptionTable } from '../markdown/caption-table';
import { CaptionWidgets } from '../markdown/caption-widgets';
import { fitContentImages } from '../utils/content-image-fit';
import SlImageViewer from './SlImageViewer.vue';

const props = defineProps<{ doc: Record<string, unknown> }>();

const lowlight = createLowlight(common);
const root = ref<HTMLElement | null>(null);
const viewer = ref<{ src: string; alt: string; caption: string } | null>(null);
let editor: Editor | null = null;

/** 正文图片尺寸适配（大图通栏 / 小图最多放大 120%）；重挂载后重算 */
let stopFit: (() => void) | null = null;
function scheduleFit() {
  stopFit?.();
  stopFit = null;
  void nextTick(() => {
    stopFit = fitContentImages(root.value);
  });
}

function mount() {
  const element = root.value;
  if (!element) return;
  editor?.destroy();
  editor = new Editor({
    element,
    editable: false,
    content: props.doc as JSONContent,
    extensions: [
      StarterKit.configure({ codeBlock: false }),
      Link.configure({ openOnClick: false, autolink: true }),
      // 与编辑器同一套 schema：正文里的图片 / 表格节点要能原样渲染出来（含图注 / 表注）
      CaptionImage.configure({ inline: false, allowBase64: false }),
      VideoEmbed.configure({ readonly: true }),
      CaptionTable,
      TableRow,
      TableHeader,
      TableCell,
      CodeBlockLowlight.configure({ lowlight, defaultLanguage: 'plaintext' }),
      // 图注 / 表注 / 视频注的只读显示（widget 装饰，与编辑器同一套）
      CaptionWidgets,
    ],
  });
  scheduleFit();
}

function onClickDoc(event: MouseEvent) {
  const img = (event.target as HTMLElement | null)?.closest?.('img') as HTMLImageElement | null;
  if (!img) return;
  const display = typeof window !== 'undefined' ? window.getComputedStyle(img).display : '';
  if (display === 'inline' || display === 'inline-block') return;
  event.preventDefault();
  event.stopPropagation();
  // 图注存在节点的 data-caption 上（widget 装饰负责显示，见 caption-widgets.ts）
  const caption = img.getAttribute('data-caption')?.trim() ?? '';
  viewer.value = {
    src: img.currentSrc || img.getAttribute('src') || '',
    alt: img.getAttribute('alt') || '',
    caption: caption || '',
  };
}

watch([() => props.doc, root], mount, { immediate: true });
onBeforeUnmount(() => {
  editor?.destroy();
  editor = null;
  stopFit?.();
  stopFit = null;
});
</script>

<template>
  <div class="sl-doc-viewer-host">
    <div ref="root" class="sl-doc-viewer" @click="onClickDoc" />
    <SlImageViewer
      :model-value="viewer !== null"
      :src="viewer?.src ?? ''"
      :alt="viewer?.alt ?? ''"
      :caption="viewer?.caption ?? ''"
      @update:model-value="viewer = null"
    />
  </div>
</template>

<style scoped>
.sl-doc-viewer-host { display: block; }
.sl-doc-viewer { display: block; }
/*
 * 结构化正文的标题层级：与块编辑器（SlBlockEditor）完全一致，
 * 否则「编辑时看到的」和「发布后渲染的」就对不上。
 * 每一级都不小于正文字号、字重加粗、颜色比正文更深。
 */
.sl-doc-viewer :deep(h1) { font-size: 1.625rem; font-weight: 700; font-style: italic; margin: 0 0 1rem; line-height: 1.35; letter-spacing: -0.02em; color: #0f172a; }
.sl-doc-viewer :deep(h2) { font-size: 1.375rem; font-weight: 700; font-style: italic; margin: 2rem 0 .75rem; line-height: 1.4; color: #0f172a; }
.sl-doc-viewer :deep(h3) { font-size: 1.1875rem; font-weight: 700; margin: 1.5rem 0 .5rem; color: #0f172a; }
.sl-doc-viewer :deep(h4) { font-size: 1.0625rem; font-weight: 700; margin: 1.25rem 0 .4rem; color: #0f172a; }
.sl-doc-viewer :deep(h5) { font-size: 1rem; font-weight: 700; margin: 1.1rem 0 .35rem; color: #0f172a; }
.sl-doc-viewer :deep(h6) { font-size: .9375rem; font-weight: 700; margin: 1rem 0 .3rem; color: #1f2937; }
.sl-doc-viewer :deep(img) {
  /*
   * 只读渲染也要和编辑时一样大，否则「编辑时看到的 = 发布后」又不成立。
   * 宽度由 utils/content-image-fit 按 naturalWidth 算好写成内联样式，
   * 这里只留兜底；不设 max-height（会把竖长图压成一条窄条）。
   */
  max-width: 100%;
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
/*
 * 表格：Tiptap 的表格被 .tableWrapper 包着，必须让 wrapper 自己横向滚动，
 * 否则宽表格会把整篇文档拖出横向滚动条（整页左右晃）。
 * 边框也比 .iwiki-prose 的 #eff0f1 深一档——那个颜色在手机上几乎看不见，
 * 看起来就像「表格没有线」。
 */
.sl-doc-viewer :deep(.tableWrapper) {
  overflow-x: auto;
  max-width: 100%;
  -webkit-overflow-scrolling: touch;
  margin: 0.6rem 0 1rem;
}
.sl-doc-viewer :deep(table) {
  min-width: 100%;
  border-collapse: collapse;
}
.sl-doc-viewer :deep(td),
.sl-doc-viewer :deep(th) {
  border: 1px solid #cbd5e1;
  padding: 0.55rem 0.7rem;
  text-align: left;
  vertical-align: top;
  overflow-wrap: anywhere;
}
.sl-doc-viewer :deep(th) {
  background: #f4f5f7;
  font-weight: 600;
  color: #334155;
}
/* 代码块：与 Markdown 链路同一套深色观感（原先结构化文档吃的是浅色规则） */
.sl-doc-viewer :deep(pre) {
  overflow-x: auto;
  background: #1f2329;
  color: #d5d8dc;
  padding: 0.875rem 1rem;
  border-radius: 0.5rem;
  font-size: 0.8125rem;
  line-height: 1.6;
}
.sl-doc-viewer :deep(code) {
  font-family: var(--sl-font-mono, 'JetBrains Mono', Consolas, monospace);
}
/*
 * 图注 / 表注 / 视频注（widget 装饰，见 caption-widgets.ts）。
 * widget 是运行时创建的 DOM，拿不到 scoped 的 data-v 属性，必须从根容器 :deep() 下来。
 */
.sl-doc-viewer :deep(.sl-caption-widget) {
  pointer-events: none;
  user-select: none;
  margin: -0.35rem auto 0.85rem;
  max-width: 100%;
  color: #64748b;
  font-size: 0.8125rem;
  line-height: 1.6;
  text-align: center;
}
/* 长链接 / 长英文串不撑破版心 */
.sl-doc-viewer :deep(p),
.sl-doc-viewer :deep(li) {
  overflow-wrap: anywhere;
}
/* ---- 移动端 ---- */
@media (max-width: 900px) {
  .sl-doc-viewer {
    font-size: 15px;
    line-height: 1.6;
  }
  .sl-doc-viewer :deep(td),
  .sl-doc-viewer :deep(th) {
    font-size: 0.8125rem;
    padding: 0.45rem 0.5rem;
    min-width: 4.5rem;
  }
  .sl-doc-viewer :deep(pre) {
    padding: 0.7rem 0.8rem;
    font-size: 0.75rem;
  }
}
</style>

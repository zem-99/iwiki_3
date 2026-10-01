<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { exportMarkdown, exportPdf, exportPlainText } from '@/services/document-export';

const props = defineProps<{
  title: string;
  /** Markdown 正文（富文档 / Markdown 文档） */
  markdown?: string;
  /** 结构化页面的纯文本投影（表格/PPT/流程图等没有 Markdown 源时的兜底） */
  plainText?: string;
  pageTypeLabel?: string;
  /**
   * 自定义 PDF 导出：简历这类结构化文档直接排版成矢量 PDF，
   * 不走浏览器打印（打印会带上页眉页脚、页面背景，也不受控）。
   */
  pdfExporter?: () => Promise<void>;
}>();

const open = ref(false);
const pdfBusy = ref(false);
const root = ref<HTMLElement | null>(null);
const canExportMarkdown = computed(() => typeof props.markdown === 'string' && props.markdown.trim().length > 0);

function toggle() {
  open.value = !open.value;
}
function close() {
  open.value = false;
}
function onDocumentPointerDown(event: PointerEvent) {
  if (!open.value) return;
  if (root.value && !root.value.contains(event.target as Node)) close();
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') close();
}

watch(open, (value) => {
  if (value) {
    document.addEventListener('pointerdown', onDocumentPointerDown);
    document.addEventListener('keydown', onKeydown);
  } else {
    document.removeEventListener('pointerdown', onDocumentPointerDown);
    document.removeEventListener('keydown', onKeydown);
  }
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown);
  document.removeEventListener('keydown', onKeydown);
});

function onMarkdown() {
  // 没有 Markdown 源的结构化页面，退化成纯文本导出，而不是导出一段空文件
  if (canExportMarkdown.value) exportMarkdown(props.title, props.markdown ?? '', { pageTypeLabel: props.pageTypeLabel });
  else exportPlainText(props.title, props.plainText ?? '');
  close();
}
async function onPdf() {
  close();
  if (!props.pdfExporter) {
    exportPdf();
    return;
  }
  pdfBusy.value = true;
  try {
    await props.pdfExporter();
  } catch (e) {
    window.alert(e instanceof Error ? e.message : 'PDF 导出失败，请重试');
  } finally {
    pdfBusy.value = false;
  }
}
</script>

<template>
  <div ref="root" class="page-export">
    <button
      type="button"
      class="page-export__trigger"
      :aria-expanded="open"
      aria-haspopup="menu"
      @click="toggle"
    >
      导出
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>
    <div v-if="open" class="page-export__menu" role="menu">
      <button type="button" role="menuitem" @click="onMarkdown">
        {{ canExportMarkdown ? '导出 Markdown' : '导出纯文本' }}
      </button>
      <button type="button" role="menuitem" :disabled="pdfBusy" @click="onPdf">
        {{ pdfBusy ? '正在生成 PDF…' : pdfExporter ? '导出 PDF（A4）' : '导出 PDF（A4 打印）' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.page-export { position: relative; display: inline-flex; }
.page-export__trigger {
  display: inline-flex; align-items: center; gap: .25rem;
  padding: .35rem .6rem; border: 1px solid var(--iwiki-border-subtle);
  border-radius: 6px; background: var(--iwiki-card); color: inherit;
  font: inherit; font-size: .78rem; cursor: pointer;
}
.page-export__trigger:hover { border-color: var(--iwiki-primary); color: var(--iwiki-primary); }
.page-export__menu {
  position: absolute; top: calc(100% + .35rem); right: 0; z-index: 30;
  display: flex; flex-direction: column; min-width: 12rem; padding: .3rem;
  border: 1px solid var(--iwiki-border); border-radius: 8px;
  background: var(--iwiki-card); box-shadow: 0 10px 28px rgb(15 23 42 / 14%);
}
.page-export__menu button {
  padding: .5rem .6rem; border: 0; border-radius: 5px; background: transparent;
  color: inherit; font: inherit; font-size: .8rem; text-align: left; cursor: pointer;
}
.page-export__menu button:hover, .page-export__menu button:focus-visible {
  background: var(--iwiki-primary-soft); color: var(--iwiki-primary); outline: none;
}
</style>

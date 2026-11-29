<script setup lang="ts">
import { ref, watch } from 'vue';
import type { PDFDocumentLoadingTask } from 'pdfjs-dist';
import { getAppBasePath } from '@/config/app-base';

const props = defineProps<{ pdf: Blob }>();
const surface = ref<HTMLDivElement>();
const status = ref('');

watch(() => [props.pdf, surface.value] as const, async ([blob, target], _, onCleanup) => {
  if (!target) return;
  let live = true;
  let task: PDFDocumentLoadingTask | undefined;
  onCleanup(() => {
    live = false;
    if (task) void task.destroy().catch(() => undefined);
  });
  target.replaceChildren();
  status.value = '正在渲染 PDF…';
  try {
    const [pdfjs, data] = await Promise.all([import('pdfjs-dist'), blob.arrayBuffer()]);
    if (!live) return;
    const base = new URL(getAppBasePath(), window.location.origin);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.js', base).href;
    task = pdfjs.getDocument({
      data, cMapUrl: new URL('pdfjs/cmaps/', base).href, cMapPacked: true,
      standardFontDataUrl: new URL('pdfjs/standard_fonts/', base).href,
    });
    const pdf = await task.promise;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      if (!live) return;
      const viewport = page.getViewport({ scale: 1.65 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', 'PDF 第 ' + number + ' 页');
      await page.render({ canvas, viewport }).promise;
      if (!live) return;
      const text = await page.getTextContent().catch(() => undefined);
      if (!live) return;
      const section = document.createElement('section');
      section.setAttribute('aria-label', '第 ' + number + ' 页');
      section.append(canvas);
      if (text) {
        const content = text.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
        if (content) {
          canvas.setAttribute('aria-hidden', 'true');
          const details = document.createElement('details');
          const summary = document.createElement('summary');
          summary.textContent = '查看第 ' + number + ' 页文字';
          const body = document.createElement('p');
          body.textContent = content;
          details.append(summary, body);
          section.append(details);
        }
      }
      target.append(section);
      page.cleanup();
    }
    if (live) status.value = '';
  } catch {
    if (live) status.value = '暂时无法预览 PDF，请重新打开。';
  }
}, { immediate: true, flush: 'post' });
</script>

<template>
  <div>
    <p v-if="status" class="pa-lead" role="status">{{ status }}</p>
    <div ref="surface" class="party-pdf-pages"></div>
  </div>
</template>

<style scoped>
.party-pdf-pages { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: center; gap: 12px; }
.party-pdf-pages :deep(section) { width: min(100%, 760px); }
.party-pdf-pages :deep(canvas) { display: block; width: 100%; height: auto; border: 1px solid var(--pa-line); }
.party-pdf-pages :deep(details) { margin-block: 8px 12px; }
.party-pdf-pages :deep(details p) { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>

<script setup lang="ts">
/**
 * 富内容嵌入块的 nodeView：按 kind / mode 分支渲染。
 *
 * - pdf / ppt（render 模式）→ SlPdfViewer（滚轮翻页、双页、放映）
 * - html（render 模式）    → iframe（sandbox 隔离，等同内嵌网页，滚轮上下滚动）
 * - 其余（含 card 模式）   → 附件卡片：点击新标签页全屏预览 + 下载源文件
 *
 * 右键任意嵌入块 → 气泡菜单：评论（交给宿主编辑器走块级评论）/ 下载 / 切换渲染模式 / 移除。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/vue-3';
import SlPdfViewer from './SlPdfViewer.vue';
import SlOfficeViewer from './SlOfficeViewer.vue';
import { fileUrlById, formatFileSize, type EmbedAttrs } from './embed-types';

const props = defineProps<NodeViewProps>();
const attrs = computed(() => props.node.attrs as EmbedAttrs);

/** 页内 PDF 渲染器引用（翻页接口登记用）与当前显示页码 */
const viewerRef = ref<InstanceType<typeof SlPdfViewer> | null>(null);
const currentPage = ref(1);

const renderUrl = computed(() => fileUrlById(attrs.value.fileId, attrs.value.kind));
const sourceUrl = computed(() =>
  fileUrlById(attrs.value.srcFileId || attrs.value.fileId, attrs.value.kind === 'html' ? 'file' : attrs.value.kind)
);
const previewUrl = computed(() => renderUrl.value || sourceUrl.value);

const canRenderInline = computed(
  () => attrs.value.mode === 'render' && ['pdf', 'ppt', 'html'].includes(attrs.value.kind)
);
/**
 * 渲染目标判定：
 * - 文件本身是 PDF（含历史数据里"PPT 转换后的 PDF"）→ 用 pdfjs 渲染；
 * - PPT 源文件（.ppt/.pptx）→ 交给 Office 在线预览（本机不装 LibreOffice 也能看）。
 */
const renderFileEndsWithPdf = computed(() => /\.pdf(\?|#|$)/i.test(renderUrl.value || ''));
const isPdfLike = computed(
  () => canRenderInline.value && (attrs.value.kind === 'pdf' || (attrs.value.kind === 'ppt' && renderFileEndsWithPdf.value))
);
const isOfficeDoc = computed(() => canRenderInline.value && attrs.value.kind === 'ppt' && !renderFileEndsWithPdf.value);
const isHtml = computed(() => canRenderInline.value && attrs.value.kind === 'html');
/** 上传未完成的半成品：连文件 id 都没有 → 给可移除的占位，别尝试渲染 */
const isMissingFile = computed(() => !attrs.value.fileId && !attrs.value.srcFileId);

const kindLabel = computed(() => {
  const map: Record<string, string> = { ppt: 'PPT', pdf: 'PDF', html: 'HTML', file: '附件' };
  return map[attrs.value.kind] ?? '附件';
});
const iconText = computed(() => {
  if (attrs.value.kind === 'ppt') return 'P';
  if (attrs.value.kind === 'pdf') return 'PDF';
  if (attrs.value.kind === 'html') return '<>';
  return '📎';
});
const sizeText = computed(() => formatFileSize(attrs.value.size));

/* ---------------- 右键菜单 ---------------- */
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
  props.extension.options.onComment?.(attrs.value, attrs.value.blockId);
}

/* ---------------- 按页评论（仅 PDF 页内渲染模式） ---------------- */
/** 老数据可能没有 blockId：没有块 id 就没有锚定主体，评论入口不出现 */
const canCommentPage = computed(() => isPdfLike.value && Boolean(attrs.value.blockId));

function commentCurrentPage() {
  closeMenu();
  props.extension.options.onCommentPage?.(attrs.value, attrs.value.blockId, currentPage.value);
}
function onViewerPageChange(page: number) {
  currentPage.value = page;
  props.extension.options.onPageChange?.(attrs.value.blockId, page);
}
/** 登记/注销本块翻页接口：宿主点页级评论卡时按 blockId 自动翻页 */
function syncViewerRegistration() {
  const register = props.extension.options.registerViewer;
  const unregister = props.extension.options.unregisterViewer;
  const blockId = attrs.value.blockId;
  if (!blockId || !register || !unregister) return;
  unregister(blockId);
  if (isPdfLike.value) register(blockId, { go: (page: number) => viewerRef.value?.go(page) });
}
watch(() => [attrs.value.blockId, isPdfLike.value], syncViewerRegistration);
onMounted(syncViewerRegistration);
onBeforeUnmount(() => {
  const unregister = props.extension.options.unregisterViewer;
  if (attrs.value.blockId && unregister) unregister(attrs.value.blockId);
});
function toggleMode() {
  closeMenu();
  props.updateAttributes({ mode: attrs.value.mode === 'render' ? 'card' : 'render' });
}
function removeBlock() {
  closeMenu();
  const pos = typeof props.getPos === 'function' ? props.getPos() : null;
  if (typeof pos === 'number') props.editor.chain().focus().deleteRange({ from: pos, to: pos + 1 }).run();
}
function onDocumentPointerDown(event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  if (target?.closest('.sl-embed__menu')) return;
  closeMenu();
}
onMounted(() => document.addEventListener('pointerdown', onDocumentPointerDown, true));
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocumentPointerDown, true));
</script>

<template>
  <NodeViewWrapper
    class="sl-embed"
    :data-embed-kind="attrs.kind"
    :data-embed-file="attrs.fileId"
    :data-embed-src="attrs.srcFileId"
    :data-embed-name="attrs.name"
    :data-embed-mode="attrs.mode"
    :data-embed-size="attrs.size"
    :data-embed-block="attrs.blockId"
    contenteditable="false"
    @contextmenu="onContextMenu"
  >
    <!-- 页面内渲染：PDF / PPT（转 PDF 后同一渲染器） -->
    <p v-if="isMissingFile && attrs.mode === 'render'" class="sl-embed__missing">
      文件信息缺失（上传未完成）。右键可移除这块内容。
    </p>
    <SlPdfViewer
      v-else-if="isPdfLike"
      ref="viewerRef"
      :url="renderUrl"
      :name="attrs.name"
      :readonly="props.editor.isEditable === false"
      :on-comment-page="canCommentPage && extension.options.onCommentPage ? commentCurrentPage : undefined"
      @page-change="onViewerPageChange"
    />
    <SlOfficeViewer
      v-else-if="isOfficeDoc"
      :src-file-id="attrs.srcFileId"
      :file-id="attrs.fileId"
      kind="ppt"
      :name="attrs.name"
      :readonly="props.editor.isEditable === false"
    />

    <!-- 页面内渲染：HTML（sandbox 隔离，滚轮上下滚动等同内嵌网页） -->
    <div v-else-if="isHtml" class="sl-embed__html">
      <iframe
        class="sl-embed__frame"
        :src="renderUrl"
        :title="attrs.name || 'HTML 内容'"
        loading="lazy"
        sandbox="allow-scripts allow-popups allow-forms allow-modals"
        referrerpolicy="no-referrer"
      />
      <div class="sl-embed__html-bar">
        <span class="sl-embed__html-name">{{ attrs.name }}</span>
        <a class="sl-embed__link" :href="previewUrl" target="_blank" rel="noopener">新标签打开</a>
        <a class="sl-embed__link" :href="sourceUrl" :download="attrs.name">下载</a>
      </div>
    </div>

    <!-- 附件卡片 -->
    <a
      v-else
      class="sl-embed__card"
      :href="previewUrl"
      target="_blank"
      rel="noopener"
      :title="`新标签页预览：${attrs.name}`"
    >
      <span class="sl-embed__card-icon" aria-hidden="true">{{ iconText }}</span>
      <span class="sl-embed__card-body">
        <strong class="sl-embed__card-name">{{ attrs.name || '未命名文件' }}</strong>
        <small class="sl-embed__card-meta">{{ kindLabel }}<template v-if="sizeText"> · {{ sizeText }}</template> · 点击预览</small>
      </span>
      <span class="sl-embed__card-actions">
        <a class="sl-embed__pill" :href="previewUrl" target="_blank" rel="noopener" @click.stop>预览</a>
        <a class="sl-embed__pill" :href="sourceUrl" :download="attrs.name" @click.stop>下载</a>
      </span>
    </a>

    <Teleport to="body">
      <div
        v-if="menu"
        class="sl-embed__menu"
        :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
        @pointerdown.stop
        @contextmenu.prevent
      >
        <button v-if="extension.options.onComment" type="button" @click="commentBlock">
          评论这块内容
        </button>
        <button
          v-if="canCommentPage && extension.options.onCommentPage"
          type="button"
          @click="commentCurrentPage"
        >
          评论当前页（第 {{ currentPage }} 页）
        </button>
        <button type="button" @click="toggleMode">
          {{ attrs.mode === 'render' ? '改为附件卡片' : '改为页面内渲染' }}
        </button>
        <a class="sl-embed__menu-link" :href="sourceUrl" :download="attrs.name">下载源文件</a>
        <button type="button" class="sl-embed__menu-danger" @click="removeBlock">移除插入</button>
      </div>
    </Teleport>
  </NodeViewWrapper>
</template>

<style scoped>
.sl-embed { margin: 0.6rem 0; }
.sl-embed__html {
  position: relative;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 10px;
  overflow: hidden;
  background: var(--iwiki-card, #fff);
}
.sl-embed__missing {
  margin: 0.5rem 0;
  padding: 0.75rem 0.9rem;
  border: 1px dashed var(--iwiki-border, #e5e7eb);
  border-radius: 8px;
  font-size: 0.78rem;
  color: var(--iwiki-muted-fg, #6b7280);
  background: var(--iwiki-muted, #f8fafc);
}
.sl-embed__frame { display: block; width: 100%; height: 520px; border: 0; background: #fff; }
.sl-embed__html-bar {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.3rem 0.6rem;
  border-top: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  background: var(--iwiki-card, #fff);
  font-size: 0.72rem;
  color: var(--iwiki-muted-fg, #6b7280);
}
.sl-embed__html-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sl-embed__link { margin-left: auto; color: var(--iwiki-primary, #2563eb); text-decoration: none; }
.sl-embed__link + .sl-embed__link { margin-left: 0.6rem; }
/* 附件卡片 */
.sl-embed__card {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  padding: 0.7rem 0.85rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 10px;
  background: var(--iwiki-card, #fff);
  text-decoration: none;
  color: inherit;
  transition: border-color var(--iwiki-duration, 0.16s) var(--iwiki-ease, ease),
    box-shadow var(--iwiki-duration, 0.16s) var(--iwiki-ease, ease);
}
.sl-embed__card:hover { border-color: var(--iwiki-primary-border, #c7d9ff); box-shadow: var(--iwiki-shadow-sm, 0 2px 8px rgb(15 23 42 / 8%)); }
.sl-embed__card-icon {
  flex: none;
  width: 2.4rem;
  height: 2.4rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: var(--iwiki-primary-soft, #eef4ff);
  color: var(--iwiki-primary, #2563eb);
  font-size: 0.7rem;
  font-weight: 700;
}
.sl-embed__card-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.1rem; }
.sl-embed__card-name { font-size: 0.82rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sl-embed__card-meta { font-size: 0.7rem; color: var(--iwiki-muted-fg, #6b7280); }
.sl-embed__card-actions { flex: none; display: inline-flex; gap: 0.35rem; }
.sl-embed__pill {
  padding: 0.15rem 0.55rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 999px;
  font-size: 0.7rem;
  color: var(--iwiki-fg-secondary, #475569);
  text-decoration: none;
  cursor: pointer;
}
.sl-embed__pill:hover { border-color: var(--iwiki-primary-border, #c7d9ff); color: var(--iwiki-primary, #2563eb); }
/* 右键菜单 */
.sl-embed__menu {
  position: fixed;
  z-index: 2100;
  min-width: 10rem;
  padding: 0.25rem;
  border: 1px solid var(--iwiki-border, #e5e7eb);
  border-radius: 8px;
  background: var(--iwiki-card, #fff);
  box-shadow: 0 10px 28px rgb(15 23 42 / 18%);
}
.sl-embed__menu button,
.sl-embed__menu-link {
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
.sl-embed__menu button:hover,
.sl-embed__menu-link:hover { background: var(--iwiki-muted, #f2f3f5); }
.sl-embed__menu-danger { color: var(--iwiki-danger, #dc2626); }
</style>

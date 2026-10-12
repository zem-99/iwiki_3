<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api } from '@/services/api';
import { applyWikilinks, type PageLinkItem } from '@/services/wikilink-render';
import { SlMarkdownSplitEditor, SlMarkdownEditor, SlBlockEditor, SlSpinner } from '@sse/ui';
import CanvasEditor from '@/components/CanvasEditor.vue';
import DiagramEditor from '@/components/DiagramEditor.vue';
import TableEditor from '@/components/TableEditor.vue';
import SlidesEditor from '@/components/slides/SlidesEditor.vue';
import ResumeEditor from '@/components/ResumeEditor.vue';
import CollabCursors from '@/components/CollabCursors.vue';
import CollabCursorsContentEditable from '@/components/CollabCursorsContentEditable.vue';
import type { usePageEditor } from '@/composables/wiki/usePageEditor';
import DiagramEmbedNodeView from '@/components/diagram/DiagramEmbedNodeView.vue';

/** 编辑器状态与动作全部来自父级（阅读页）调用一次的 usePageEditor()，本组件只负责渲染编辑器区 */
type PageEditorApi = ReturnType<typeof usePageEditor>;
const props = defineProps<{
  editor: PageEditorApi;
  /** 评论锚点列表（协同块编辑器的红虚线标记） */
  commentAnchors?: { id: string; quote: string; anchorJson: string }[];
  /** 评论栏是否可用（气泡里是否显示「评论」） */
  commentsEnabled?: boolean;
  /** 阅读页的在线文档走飞书式插入流（不常驻工具栏，+ / 斜杠唤出插入面板）；编辑页保持工具栏 */
  insertFlow?: boolean;
}>();

const {
  ready,
  isNew,
  isDraftNew,
  title,
  content,
  editorMode,
  collabMode,
  pageType,
  pageConfig,
  pageId,
  spaceId,
  collabConnected,
  collabSynced,
  collabPeers,
  collabTick,
  collabDocFragment,
  collabDocSeedAllowed,
  collabYDoc,
  setLocalCursor,
  clearLocalCursor,
  setEditorActive,
} = props.editor;

const rootRef = ref<HTMLElement | null>(null);

/* ---------- wikilink 编辑体验（FM 规范 §3，本地优先改造 M2） ---------- */

/** 已保存链接的预解析结果：编辑器预览把 [[…]] 渲染成真链接（新写未保存的保持原文） */
const editorLinkItems = ref<PageLinkItem[]>([]);
watch(
  pageId,
  (id) => {
    editorLinkItems.value = [];
    if (!id) return;
    void api
      .getPageLinks(id)
      .then((r) => {
        if (pageId.value === id) editorLinkItems.value = r.links;
      })
      .catch(() => {});
  },
  { immediate: true }
);

const previewTransform = (markdown: string) => applyWikilinks(markdown, editorLinkItems.value);

/** `[[` 补全数据源：picker 搜索（服务端权限过滤）；插入文本按同/跨空间选形式（规范 §3.1） */
const searchWikilinks = async (q: string) => {
  const r = await api.searchPickerPages({ q: q || undefined, limit: 8 });
  const current = spaceId.value;
  return r.pages.map((p) => ({
    label: p.title,
    insert: p.spaceId === current ? `[[${p.title}]]` : `[[${p.spaceName}/${p.title}]]`,
    hint: p.spaceId === current ? undefined : p.spaceName,
  }));
};

/** 评论锚点：气泡评论 / 正文锚点点击 / 锚点定位 都来自块编辑器实例，这里做中转 */
const emit = defineEmits<{
  /** 演示文稿：当前选中页 id 变化（页面级评论栏跟随） */
  'slide-change': [slideId: string];
  /** 气泡「评论」：选区文本 + Yjs 锚点编码 */
  'editor-comment': [payload: { text: string; anchorJson: string }];
  /** 点击正文里的评论锚点标记 */
  'anchor-click': [annotationId: string];
}>();

interface BlockEditorApi {
  resolveAnchor: (anchorJson: string, quote?: string) => { from: number; to: number; text: string } | null;
  scrollToAnchor: (anchorJson: string, quote?: string) => boolean;
  flashAnchor: (annotationId: string) => void;
  getAnchorRect: (anchorJson: string, quote?: string) => DOMRect | null;
  /** PDF 嵌入块翻到指定页（按页评论：点评论卡自动翻页） */
  goEmbedPage?: (blockId: string, page: number) => boolean;
}
function onEditorComment(payload: { text: string; anchorJson: string }) {
  emit('editor-comment', payload);
}
function onAnchorClick(annotationId: string) {
  emit('anchor-click', annotationId);
}
defineExpose({
  /** 块编辑器锚点 API（非块编辑器模式为 null） */
  getBlockEditor: (): BlockEditorApi | null => (blockEditorRef.value as BlockEditorApi | null) ?? null,
});

/** 焦点离开编辑页面（含切走浏览器标签页）→ 状态回落为「正在查看」并清掉自己的协同光标 */
function onFocusOut(e: FocusEvent) {
  const root = e.currentTarget as HTMLElement;
  const next = e.relatedTarget instanceof Node ? e.relatedTarget : null;
  if (next && root.contains(next)) return;
  setEditorActive(false);
  clearLocalCursor();
}
function onVisibilityChange() {
  if (document.hidden) {
    setEditorActive(false);
    clearLocalCursor();
    return;
  }
  const active = document.activeElement;
  setEditorActive(Boolean(active && rootRef.value?.contains(active)));
}
onMounted(() => document.addEventListener('visibilitychange', onVisibilityChange));
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisibilityChange));

/* ---- 文档级字体（仅文字型文档） ---- */
const DOC_FONT_TYPES = ['doc', 'md', 'universal'];
const supportsDocFont = computed(() => DOC_FONT_TYPES.includes(pageType.value));
/** 「PPT / PDF / HTML / 流程图」这些内嵌插入项属于万能文档；普通文档的插入菜单不显示 */
const embedInsertEnabled = computed(() => pageType.value === 'universal');
const docFont = computed(() => (typeof pageConfig.value.font === 'string' ? pageConfig.value.font : ''));
function setDocFont(value: string) {
  const next = { ...pageConfig.value };
  if (value) next.font = value;
  else delete next.font;
  pageConfig.value = next;
}

/* ---- 文档级对齐（仅文字型文档）：与字体同一套两层模型，工具栏改的是全文兜底 ---- */
const docAlign = computed(() => (typeof pageConfig.value.align === 'string' ? pageConfig.value.align : ''));
function setDocAlign(value: string) {
  const next = { ...pageConfig.value };
  if (value && value !== 'left') next.align = value;
  else delete next.align;
  pageConfig.value = next;
}

/** 演示文稿：标题跟随首页标题（由编辑器抛上来），
 *  写回 title 后走 usePageEditor 既有的自动保存链路（协同文档 PATCH /meta） */
function onTitleChange(value: string) {
  const next = value.trim();
  if (!next || next === title.value) return;
  title.value = next;
}

/* ---- 字数统计（对标腾讯文档口径：汉字与单词各计 1，空白不计） ---- */
const wordCount = computed(() => {
  const text = (content.value ?? '').trim();
  if (!text) return 0;
  const cjk = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? []).length;
  const words = (text.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').match(/[A-Za-z0-9]+(?:[''-][A-Za-z0-9]+)*/g) ?? []).length;
  return cjk + words;
});

/* ---- 协同光标定位 ---- */
const splitEditorRef = ref<{ getTextarea?: () => HTMLTextAreaElement | null } | null>(null);
interface RichEditorApi {
  getEditorElement: () => HTMLElement | null;
  isFocused: () => boolean;
  getMarkdownCaretRect: (mdOffset: number) => DOMRect | null;
  getSelectionMarkdownOffsets: () => { anchor: number; head: number } | null;
  /** 评论锚点 API（仅块编辑器实现） */
  resolveAnchor?: (anchorJson: string, quote?: string) => { from: number; to: number; text: string } | null;
  scrollToAnchor?: (anchorJson: string, quote?: string) => boolean;
  flashAnchor?: (annotationId: string) => void;
  getAnchorRect?: (anchorJson: string, quote?: string) => DOMRect | null;
}
const richEditorRef = ref<RichEditorApi | null>(null);
const blockEditorRef = ref<RichEditorApi | null>(null);

function getCollabTextarea(): HTMLTextAreaElement | null {
  const el = splitEditorRef.value?.getTextarea?.();
  return el instanceof HTMLTextAreaElement ? el : null;
}
function getRichEditorElement(): HTMLElement | null {
  return richEditorRef.value?.getEditorElement?.() ?? blockEditorRef.value?.getEditorElement?.() ?? null;
}
function getRichCaretRect(offset: number): DOMRect | null {
  return (
    richEditorRef.value?.getMarkdownCaretRect?.(offset) ??
    blockEditorRef.value?.getMarkdownCaretRect?.(offset) ??
    null
  );
}
function onSelectionChange() {
  const ta = getCollabTextarea();
  if (ta && document.activeElement === ta) {
    setLocalCursor(ta.selectionStart, ta.selectionEnd);
    return;
  }
  const rich = richEditorRef.value;
  if (rich?.isFocused?.()) {
    const sel = rich.getSelectionMarkdownOffsets?.();
    if (sel) setLocalCursor(sel.anchor, sel.head);
    return;
  }
  const block = blockEditorRef.value;
  if (block?.isFocused?.()) {
    const sel = block.getSelectionMarkdownOffsets?.();
    if (sel) setLocalCursor(sel.anchor, sel.head);
  }
}

/**
 * 是否渲染分栏 textarea 编辑器：光标组件必须按同一条件选择，否则 textarea 版会去 CE 版拿不到元素。
 * 共享在线文档（collabMode=collab）的编辑态一律用块编辑器（富文档就富文档，与 Markdown 不混用）；
 * 分栏只服务 Markdown 文档与普通（normal）富文档的 Markdown 模式。
 */
const useTextareaCursors = computed(
  () =>
    collabMode.value !== 'collab' &&
    (pageType.value === 'md' || (pageType.value === 'doc' && editorMode.value === 'markdown'))
);

onMounted(() => document.addEventListener('selectionchange', onSelectionChange));
onBeforeUnmount(() => document.removeEventListener('selectionchange', onSelectionChange));

/* ---- 图片 / 附件上传（透传编辑器） ---- */
async function uploadImage(file: File, onProgress?: (percent: number) => void) {
  return api.uploadImage(file, onProgress);
}
async function uploadFile(file: File, onProgress?: (percent: number) => void) {
  return api.uploadFile(file, onProgress);
}

/**
 * 万能文档的富内容上传：
 * - ppt/pptx：**不再做服务端转换**（那依赖 LibreOffice）。改为保留源文件，
 *   渲染时交给微软 Office 在线预览（见 SlOfficeViewer）——零安装、零转换、不会卡在上传中。
 *   若后续要"和 PDF 完全一致"的私有预览，可在此处接入云端转换后再返回 PDF 的 fileId。
 * - html：走受控通道（服务端写死 CSP sandbox）
 * - pdf：普通文件上传
 */
async function uploadEmbed(
  file: File,
  kind: 'pdf' | 'ppt' | 'html' | 'file',
  onProgress?: (percent: number) => void
): Promise<{ fileId: string; srcFileId: string; name: string; size: number; warning?: string }> {
  if (kind === 'html') {
    const text = await file.text();
    const stored = await api.uploadHtmlSnippet(file.name, text);
    return { fileId: stored.filename, srcFileId: stored.filename, name: stored.name, size: file.size };
  }
  if (kind === 'pdf' || kind === 'file') {
    const stored = await api.uploadFile(file, onProgress);
    return { fileId: stored.filename, srcFileId: stored.filename, name: stored.name, size: file.size };
  }
  // ppt：只存源文件，预览交给 Office 在线预览（不依赖本机 LibreOffice）
  const source = await api.uploadFile(file, onProgress);
  return {
    fileId: source.filename,
    srcFileId: source.filename,
    name: file.name,
    size: file.size,
  };
}

/** 嵌入块右键「评论这块内容」：复用既有评论输入流程（锚点=块坐标编码） */
function onEmbedComment(payload: { blockId: string; blockName: string; kind: string }) {
  emit('editor-comment', {
    text: payload.blockName,
    anchorJson: JSON.stringify({ kind: 'block', blockId: payload.blockId, embedKind: payload.kind }),
  });
}
</script>

<template>
  <div
    ref="rootRef"
    class="page-editor"
    @focusin="setEditorActive(true)"
    @focusout="onFocusOut"
  >
    <!-- 演示文稿的标题以首页标题为准，这里不再放标题输入框 -->
    <div
      v-if="pageType !== 'slides'"
      class="page-editor__head"
      :data-doc-font="supportsDocFont ? docFont || undefined : undefined"
    >
      <input
        v-model="title"
        class="page-editor__title"
        placeholder="无标题文档"
        :autofocus="isNew"
      />
      <!-- 字体设置入口在编辑器上方工具栏的字体下拉（兜底），头部不再重复放置 -->
    </div>

    <div
      class="page-editor__body"
      :data-doc-font="supportsDocFont ? docFont || undefined : undefined"
    >
      <template v-if="ready">
        <SlMarkdownSplitEditor
          v-if="useTextareaCursors"
          ref="splitEditorRef"
          v-model="content"
          :doc-font="supportsDocFont ? docFont : ''"
          :doc-align="supportsDocFont ? docAlign : ''"
          :upload-image="uploadImage"
          :upload-file="uploadFile"
          :search-wikilinks="searchWikilinks"
          :preview-transform="previewTransform"
          placeholder="输入 Markdown… 支持 # 标题、表格、```mermaid 流程图、[[ 双链"
          @update:doc-font="setDocFont"
          @update:doc-align="setDocAlign"
        />
        <SlBlockEditor
          v-else-if="(pageType === 'doc' && (editorMode === 'block' || isDraftNew)) || pageType === 'universal'"
          :key="collabDocFragment ? `yjs-${pageId}` : `md-${pageId}`"
          ref="blockEditorRef"
          v-model="content"
          :insert-flow="insertFlow"
          :doc-json="(pageConfig.doc as Record<string, unknown> | undefined) ?? null"
          :diagram-node-view="DiagramEmbedNodeView"
          :collab-fragment="collabDocFragment"
          :seed-allowed="collabDocSeedAllowed"
          :doc-font="supportsDocFont ? docFont : ''"
          :doc-align="supportsDocFont ? docAlign : ''"
          placeholder="开始输入，或粘贴 Markdown…"
          :comment-anchors="commentAnchors"
          :comments-enabled="commentsEnabled ?? false"
          :collab-editor="collabMode === 'collab'"
          :upload-image="uploadImage"
          :upload-embed="embedInsertEnabled ? uploadEmbed : undefined"
          @update:doc-json="pageConfig = { ...pageConfig, doc: $event }"
          @embed-comment="onEmbedComment"
          @update:doc-font="setDocFont($event)"
          @update:doc-align="setDocAlign($event)"
          @comment="onEditorComment"
          @anchor-click="onAnchorClick"
        />
        <SlMarkdownEditor
          v-else-if="pageType === 'doc'"
          ref="richEditorRef"
          v-model="content"
          :insert-flow="insertFlow"
          :doc-font="supportsDocFont ? docFont : ''"
          :doc-align="supportsDocFont ? docAlign : ''"
          :upload-image="uploadImage"
          :upload-file="uploadFile"
          :search-wikilinks="searchWikilinks"
          placeholder="开始输入，或粘贴 Markdown…"
          @update:doc-font="setDocFont($event)"
          @update:doc-align="setDocAlign($event)"
        />
        <CanvasEditor v-else-if="pageType === 'canvas'" v-model="pageConfig" />
        <DiagramEditor v-else-if="pageType === 'diagram'" v-model="pageConfig" v-model:content="content" />
        <TableEditor v-else-if="pageType === 'table'" v-model="pageConfig" v-model:content="content" />
        <SlidesEditor
          v-else-if="pageType === 'slides'"
          v-model="pageConfig"
          v-model:content="content"
          :collab-doc="collabYDoc"
          :collab-can-seed="collabDocSeedAllowed"
          :upload-image="uploadImage"
          :page-title="title"
          @title-change="onTitleChange"
          @slide-change="emit('slide-change', $event)"
        />
        <ResumeEditor v-else-if="pageType === 'resume'" v-model="pageConfig" />
        <SlMarkdownEditor
          v-else
          ref="richEditorRef"
          v-model="content"
          :doc-font="supportsDocFont ? docFont : ''"
          :doc-align="supportsDocFont ? docAlign : ''"
          :upload-image="uploadImage"
          :upload-file="uploadFile"
          :search-wikilinks="searchWikilinks"
          placeholder="开始输入，或粘贴 Markdown…"
          @update:doc-font="setDocFont($event)"
          @update:doc-align="setDocAlign($event)"
        />
        <CollabCursors
          v-if="collabConnected && useTextareaCursors"
          :peers="collabPeers"
          :tick="collabTick"
          :get-textarea="getCollabTextarea"
        />
        <CollabCursorsContentEditable
          v-else-if="collabConnected"
          :peers="collabPeers"
          :tick="collabTick"
          :get-editor-element="getRichEditorElement"
          :get-caret-rect="getRichCaretRect"
        />
      </template>
      <div v-else class="page-editor__loading" aria-live="polite">
        <SlSpinner size="sm" />
        <span>正在载入正文…</span>
      </div>
    </div>

    <footer class="page-editor__status">
      <span v-if="wordCount" class="page-editor__wordcount">{{ wordCount }} 字</span>
      <span v-else class="page-editor__wordcount">&nbsp;</span>
      <span
        v-if="collabMode !== 'normal' && (!collabConnected || !collabSynced)"
        class="page-editor__saved-hint page-editor__saved-hint--warn"
        title="实时协同通道未连接/未同步，此时输入不会自动保存到服务器，请检查网络后重试"
      >
        ⚠ 内容尚未同步到服务器
      </span>
      <span v-else-if="collabMode !== 'normal' && collabConnected" class="page-editor__saved-hint">
        内容已自动保存
      </span>
    </footer>
  </div>
</template>

<style scoped>
.page-editor {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  /* 协同光标 overlay 的定位基准：不再隐式依赖 PageView 的 .doc-article（page-edit 路径下会错位） */
  position: relative;
}
.page-editor__head {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  /* 与工具栏、正文同一列边缘起笔（列容器已无横向内边距） */
  padding: 0.75rem 0 0.25rem;
}
.page-editor__title {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  /* 与阅读页的页面大标题（.doc-article__title）完全一致：换行不回车，
     在线文档的标题仍然可以直接点击修改 */
  font-family: var(--iwiki-font-display);
  font-size: 1.75rem;
  font-weight: 700;
  font-style: italic;
  font-synthesis: style;
  letter-spacing: -0.022em;
  line-height: 1.35;
  color: var(--iwiki-fg, #111827);
}
.page-editor__font {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg, #6b7280);
}
.page-editor__font select {
  padding: 0.25rem 0.4rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 6px;
  background: var(--iwiki-bg, #fff);
  font: inherit;
  font-size: 0.75rem;
}
.page-editor__body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  /* 横向内边距归零：正文起笔与阅读端 .doc-article__body（padding:0）对齐 */
  padding: 0 0 1rem;
}
.page-editor__loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  height: 60%;
  font-size: 0.875rem;
  color: var(--iwiki-muted-fg, #6b7280);
}
.page-editor__status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.3rem 0.75rem;
  border-top: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  color: var(--iwiki-muted-fg, #6b7280);
  font-size: 0.75rem;
}
.page-editor__wordcount { font-variant-numeric: tabular-nums; }
.page-editor__saved-hint { margin-left: auto; }
.page-editor__saved-hint--warn {
  color: #b45309;
  font-weight: 600;
}

@media(max-width:900px){.page-editor{min-width:0;width:100%;max-width:100%}.page-editor__head{padding:16px 16px 8px}.page-editor__title{font-size:24px;line-height:1.4;min-width:0;max-width:100%}.page-editor__body{min-width:0;max-width:100%;overflow-x:auto}}
@media(max-width:640px){.page-editor__title{font-size:22px}.page-editor__status{flex-wrap:wrap;padding-inline:12px}}

</style>

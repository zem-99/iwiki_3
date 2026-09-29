<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { applyGlossaryHighlight, type GlossaryHighlightTerm } from '@sse/ui';
import PermissionGate from '@/components/PermissionGate.vue';
import PageStaleBanner from '@/components/PageStaleBanner.vue';
import { usePageReader } from '@/composables/wiki/usePageReader';
import { useGlossary } from '@/composables/wiki/useGlossary';
import { api } from '@/services/api';
import { formatPageEditorsSummary, normalizePersonName } from '@/utils/page-editors';
import { normalizeAppRoute } from '@/config/app-base';
import { appPath } from '@/utils/app-path';
import ResourceNotFound from '@/components/ResourceNotFound.vue';
import SelectionCompanion from '@/components/SelectionCompanion.vue';
import PageHistoryModal from '@/components/PageHistoryModal.vue';
import { findPageByTitleToken, titleTokenFromHref } from '@/utils/wiki-link';
import { useFavoriteStore } from '@/stores/wiki/useFavoriteStore';
import PageComments from '@/components/PageComments.vue';
import AnnotationToolbar from '@/components/AnnotationToolbar.vue';
import AnnotationNotes from '@/components/AnnotationNotes.vue';
import AnnotationEditorModal from '@/components/AnnotationEditorModal.vue';
import { useAnnotationSelection } from '@/composables/wiki/useAnnotationSelection';
import { removeQuoteFromSource } from '@/utils/annotation-dom';
import type { PageAnnotation, SelectionInfo } from '@/types/comment';
import CanvasViewer from '@/components/CanvasViewer.vue';
import DiagramViewer from '@/components/DiagramViewer.vue';
import TableViewer from '@/components/TableViewer.vue';
import SlidesViewer from '@/components/SlidesViewer.vue';
import ResumeViewer from '@/components/ResumeViewer.vue';
import { SlDocViewer } from '@sse/ui';
import PageTypeBadge from '@/components/PageTypeBadge.vue';
import PageExportMenu from '@/components/PageExportMenu.vue';
import { useDiagramGrid } from '@/composables/wiki/useDiagramGrid';
import { PAGE_TYPE_OPTIONS } from '@/types/page-type';

const {
  wiki,
  space,
  page,
  canView,
  canEdit,
  resolving,
  notFound,
  loadError,
  permissionDenied,
  staleUpdate,
  reloadForUpdate,
  retryLoad,
  goSpaces,
} = usePageReader();

const favoriteStore = useFavoriteStore();
const pageFavorited = computed(() => (page.value ? favoriteStore.isFavorited(page.value.id) : false));
const pagePinned = computed(() => (page.value ? favoriteStore.isPinned(page.value.id) : false));

/* ---------- 正文行内批注（评论上的批注由评论区自己渲染） ---------- */
const docBodyRef = ref<HTMLElement | null>(null);
const docAnnotations = ref<PageAnnotation[]>([]);
const annotationEditorOpen = ref(false);
const pendingSelection = ref<SelectionInfo | null>(null);
const editingAnnotationId = ref('');
const editingAnnotationBody = ref('');

const pageLevelAnnotations = computed(() =>
  docAnnotations.value.filter((item) => !item.commentId)
);

/** 评论区只在「已发布 + 公开」的文档出现 */
const commentsVisible = computed(
  () => Boolean(page.value) && page.value!.published !== false && page.value!.visibility === 'public'
);

async function loadAnnotations() {
  const current = page.value;
  if (!current) return;
  try {
    const data = await api.getPageAnnotations(current.id);
    docAnnotations.value = data.annotations;
  } catch {
    /* 批注是附加能力，拉取失败不影响正文阅读 */
  }
}

/** 评论区实例：公开文档的批注由它统一拉取，文档页直接复用，避免同一次进页请求两遍 */
const commentsRef = ref<InstanceType<typeof PageComments> | null>(null);

function onCommentsAnnotationsLoaded(list: PageAnnotation[]) {
  docAnnotations.value = list;
}

async function refreshAnnotations() {
  if (commentsVisible.value && commentsRef.value) {
    await commentsRef.value.reload();
    return;
  }
  await loadAnnotations();
}

watch(
  () => page.value?.id,
  () => {
    docAnnotations.value = [];
    // 公开文档交给评论区拉（它会回传），其余文档本页自己拉
    if (!commentsVisible.value) void loadAnnotations();
  },
  { immediate: true }
);

async function removeDocAnnotation(annotationId: string) {
  try {
    await api.deletePageAnnotation(annotationId);
    await refreshAnnotations();
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '取消批注失败');
  }
}

const annotationLayer = useAnnotationSelection({
  container: docBodyRef,
  annotations: pageLevelAnnotations,
  canCut: () => Boolean(page.value) && wiki.canEditPage(page.value!),
  onCut: cutDocSelection,
  onAnnotate: (selection) => {
    pendingSelection.value = selection;
    editingAnnotationId.value = '';
    editingAnnotationBody.value = '';
    annotationEditorOpen.value = true;
  },
  onRemove: removeDocAnnotation,
});

function openAnnotationEditor(annotation: PageAnnotation) {
  pendingSelection.value = null;
  editingAnnotationId.value = annotation.id;
  editingAnnotationBody.value = annotation.body;
  annotationEditorOpen.value = true;
}

function onClickDocBody(event: MouseEvent) {
  // 术语高亮：先看是否点在高亮术语上（划选文字时不跳转，避免和批注选区抢事件）
  const glossaryEl = (event.target as HTMLElement | null)?.closest?.('.iwiki-glossary') as
    | HTMLElement
    | null;
  if (glossaryEl) {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    const term = glossaryTerms.value.find((item) => item.id === glossaryEl.dataset.glossaryId);
    if (term) openGlossaryDoc(term);
    return;
  }

  const mark = (event.target as HTMLElement | null)?.closest?.('mark[data-anno-id]') as
    | HTMLElement
    | null;
  const id = mark?.dataset.annoId;
  if (!id) return;
  const annotation = docAnnotations.value.find((item) => item.id === id);
  if (annotation) openAnnotationEditor(annotation);
}

async function submitDocAnnotation(text: string) {
  const current = page.value;
  if (!current) return;
  try {
    if (editingAnnotationId.value) {
      await api.updatePageAnnotation(editingAnnotationId.value, text);
    } else {
      const selection = pendingSelection.value;
      if (!selection) return;
      await api.createPageAnnotation(current.id, {
        quote: selection.text,
        prefix: selection.prefix,
        suffix: selection.suffix,
        startOffset: selection.startOffset,
        endOffset: selection.endOffset,
        body: text,
      });
    }
    annotationEditorOpen.value = false;
    await refreshAnnotations();
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '保存批注失败');
  }
}

/** 剪切正文：从文档源文里删除选中文字并保存（需要编辑权限） */
async function cutDocSelection(selection: SelectionInfo) {
  const current = page.value;
  if (!current || !wiki.canEditPage(current)) return;
  const next = removeQuoteFromSource(current.content, selection);
  if (next === null) {
    window.alert('剪切失败：选中文字与文档源文不完全一致（可能来自标题或自动生成的目录），请到编辑页处理。');
    return;
  }
  if (!window.confirm('剪切会直接修改并保存文档正文，确定继续？')) return;
  try {
    await api.updatePage(current.id, { content: next });
    await wiki.loadPageContent(current.id, { force: true });
    await refreshAnnotations();
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '剪切失败');
  }
}

async function onToggleFavorite() {
  const p = page.value;
  const s = space.value;
  if (!p || !s) return;
  try {
    await favoriteStore.toggleFavorite(p, s);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '操作失败');
  }
}

/*
 * 手动重建这篇文档的 RAG 向量索引。写路径的异步索引是尽力而为（队列打满、
 * 进程重启、上游限流都可能漏掉），用户发现「AI 搜不到刚写的内容」时可以
 * 主动点一下，把当前文档重新排队索引，不用等每日校准任务。
 */
const reindexing = ref(false);
const reindexQueued = ref(false);
async function onReindexRag() {
  const p = page.value;
  if (!p || reindexing.value) return;
  reindexing.value = true;
  try {
    await api.reindexPageRag(p.id);
    reindexQueued.value = true;
    setTimeout(() => {
      reindexQueued.value = false;
    }, 2500);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '更新检索索引失败');
  } finally {
    reindexing.value = false;
  }
}

/** 流程图：网格显示开关（放在操作栏里，和分享/收藏/导出一行） */
const { showGrid: showDiagramGrid, toggleGrid: toggleDiagramGrid } = useDiagramGrid();

/** 分享：复制文档链接。编辑者可分享；剪贴板不可用时降级提示 */
const shareCopied = ref(false);
let shareCopiedTimer: ReturnType<typeof setTimeout> | null = null;
async function onShare() {
  const p = page.value;
  if (!p) return;
  const url = `${location.origin}/space/${p.spaceId}/page/${p.id}`;
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = url;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  shareCopied.value = true;
  if (shareCopiedTimer) clearTimeout(shareCopiedTimer);
  shareCopiedTimer = setTimeout(() => (shareCopied.value = false), 2000);
}

/* ---------- 需求7：分享下拉（权限快捷切换：公开 / 私密 / 指定成员） ---------- */
type ShareVisibilityValue = 'public' | 'private' | 'restricted';

const shareMenuOpen = ref(false);
const shareMenuRef = ref<HTMLElement | null>(null);
const shareMenuTriggerRef = ref<HTMLButtonElement | null>(null);
/** 正在保存的目标可见性（'' 表示空闲）：保存中禁止重复提交 */
const visibilitySaving = ref<ShareVisibilityValue | ''>('');

const SHARE_VISIBILITY_OPTIONS: { value: ShareVisibilityValue; label: string; hint: string }[] = [
  { value: 'public', label: '公开', hint: '所有可访问成员都能查看' },
  { value: 'private', label: '私密', hint: '仅创建者与已授权成员可查看' },
  { value: 'restricted', label: '指定成员', hint: '到编辑页设置可查看 / 可编辑成员' },
];

/** 触发按钮上的当前可见性文案：优先用下拉自己的措辞（与菜单项一致），其余可见性沿用 store 文案 */
function shareVisibilityLabel(v: import('@/stores/wiki').PageVisibility) {
  return SHARE_VISIBILITY_OPTIONS.find((opt) => opt.value === v)?.label ?? wiki.visibilityLabel(v);
}

function toggleShareMenu() {
  if (visibilitySaving.value) return;
  shareMenuOpen.value = !shareMenuOpen.value;
}

/**
 * 公开 / 私密：复用既有可见性更新接口（PUT /api/pages/:id，只提交 visibility，不动正文与协同状态）；
 * 指定成员：只跳转到编辑页并让既有权限弹窗自动打开（?perm=1），不在这里重写权限弹窗。
 */
async function onSelectShareVisibility(value: ShareVisibilityValue) {
  const p = page.value;
  if (!p || visibilitySaving.value) return;
  if (value === 'restricted') {
    shareMenuOpen.value = false;
    router.push({
      name: 'page-edit',
      params: { spaceId: p.spaceId, pageId: p.id },
      query: { perm: '1' },
    });
    return;
  }
  if (p.visibility === value) {
    shareMenuOpen.value = false;
    return;
  }
  const previous = p.visibility;
  visibilitySaving.value = value;
  try {
    // 专用可见性接口：只改授权，不会像「保存」那样把未发布草稿顺带发布
    const { page: updated } = await api.updatePageVisibility(p.id, value);
    if (updated) wiki.upsertPage(updated);
    shareMenuOpen.value = false;
  } catch (e) {
    // 失败回滚显示：本地没有乐观写入，界面继续显示原可见性，并给出明确错误
    window.alert(
      `切换为「${wiki.visibilityLabel(value)}」失败：${e instanceof Error ? e.message : '网络异常'}。当前仍为「${wiki.visibilityLabel(previous)}」。`
    );
  } finally {
    visibilitySaving.value = '';
  }
}

/** 换页时收起下拉，避免菜单停留在上一篇文档的可见性上 */
watch(
  () => page.value?.id,
  () => {
    shareMenuOpen.value = false;
  }
);

/** 点击外部关闭下拉（与仓库既有下拉一致：捕获阶段 pointerdown） */
function onShareMenuPointerDown(e: MouseEvent) {
  if (!shareMenuOpen.value) return;
  if (shareMenuRef.value?.contains(e.target as Node)) return;
  shareMenuOpen.value = false;
}

/** ESC 关闭下拉并把焦点还给触发按钮 */
function onShareMenuKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !shareMenuOpen.value) return;
  shareMenuOpen.value = false;
  shareMenuTriggerRef.value?.focus();
}

onMounted(() => {
  document.addEventListener('mousedown', onShareMenuPointerDown, true);
  document.addEventListener('keydown', onShareMenuKeydown);
});

onUnmounted(() => {
  document.removeEventListener('mousedown', onShareMenuPointerDown, true);
  document.removeEventListener('keydown', onShareMenuKeydown);
  if (shareCopiedTimer) clearTimeout(shareCopiedTimer);
});

async function onTogglePinned() {
  const p = page.value;
  const s = space.value;
  if (!p || !s) return;
  try {
    await favoriteStore.togglePinned(p, s);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '操作失败');
  }
}

const retrying = ref(false);
async function onRetryLoad() {
  if (retrying.value) return;
  retrying.value = true;
  try {
    await retryLoad();
  } finally {
    retrying.value = false;
  }
}

const router = useRouter();
const staleDismissed = ref(false);
const showStaleBanner = computed(() => staleUpdate.value && !staleDismissed.value);

watch(
  () => page.value?.id,
  () => {
    staleDismissed.value = false;
    editorsDetail.value = null;
  }
);

const editorsModalOpen = ref(false);
const readersModalOpen = ref(false);
const historyModalOpen = ref(false);
const pageReaders = ref<{ userId: string; name: string; avatarUrl?: string; readAt: string }[]>([]);
const loadingReaders = ref(false);
const pageHistory = ref<{ revNo: number; editorId: string; editor: string; createdAt: string; isSnapshot: boolean }[]>([]);
const loadingHistory = ref(false);

/**
 * 目录懒加载来的页面对象只有元数据（editor 为空、editors 为空），
 * 正文命中缓存时不会回源详情接口，「编辑人」就会一直显示空。
 * 这里按需补一次详情元数据，且只在缺字段时请求。
 */
const editorsDetail = ref<{ id: string; name: string }[] | null>(null);

const pageEditors = computed(() => {
  const p = page.value;
  if (!p) return [];
  const list = editorsDetail.value?.length
    ? editorsDetail.value
    : p.editors?.length
      ? p.editors
      : [{ id: p.editorId, name: p.editor }];
  return list
    .filter((e) => Boolean(e.id) || Boolean(e.name))
    .map((e) => ({ id: e.id, name: normalizePersonName(e.name) }));
});

const editorsSummary = computed(() =>
  formatPageEditorsSummary(pageEditors.value, wiki.allUsers.length || undefined)
);

/** 当前页的直接子文档（已加载部分，可能需按需补拉） */
const childPages = computed(() => {
  const p = page.value;
  if (!p) return [];
  return wiki.getChildPages(p.spaceId, p.id);
});

/** 子文档总数（该层目录的服务端统计值） */
const childTotal = computed(() => {
  const p = page.value;
  if (!p) return childPages.value.length;
  return wiki.catalogTotalOf(p.spaceId, p.id);
});

const hasMoreChildren = computed(() => {
  const p = page.value;
  if (!p) return false;
  return wiki.catalogHasMoreEntries(p.spaceId, p.id);
});

const loadingChildren = ref(false);

async function ensureChildren() {
  const p = page.value;
  if (!p || wiki.isCatalogLoaded(p.spaceId, p.id)) return;
  loadingChildren.value = true;
  try {
    await wiki.ensureCatalog(p.spaceId, p.id);
  } finally {
    loadingChildren.value = false;
  }
}

async function loadMoreChildren() {
  const p = page.value;
  if (!p) return;
  loadingChildren.value = true;
  try {
    await wiki.loadMoreSpaceCatalog(p.spaceId, p.id);
  } finally {
    loadingChildren.value = false;
  }
}

watch(
  () => page.value?.id,
  () => void ensureChildren(),
  { immediate: true }
);

/** 用户未实质撰写：空正文 / 仅标题 / 占位文案 */
function isUnwrittenContent(content: string, title: string): boolean {
  const raw = (content || '').trim();
  if (!raw) return true;
  if (/生成中[，,].*稍候/.test(raw) && raw.length < 120) return true;

  const lines = raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return true;

  // 去掉与页面标题相同的一级标题后，若无实质内容则视为未写
  const rest = lines.filter((line) => {
    const m = line.match(/^#\s+(.+)$/);
    if (!m) return true;
    return m[1].trim() !== title.trim();
  });
  if (!rest.length) return true;

  // 仅有「子文档」空壳标题也算未写
  if (rest.every((l) => /^##?\s*子文档\s*$/.test(l) || l === '---')) return true;

  return false;
}

/** 去掉与页面标题重复的文首一级标题（阅读页已有 h1） */
function stripRedundantLeadingH1(content: string, title: string): string {
  const raw = (content || '').replace(/^\uFEFF/, '');
  const m = raw.match(/^(\s*)#\s+(.+?)(\r?\n|$)/);
  if (!m) return content;
  if (m[2].trim() !== (title || '').trim()) return content;
  return raw.slice(m[0].length).replace(/^\s*\n/, '');
}

function buildChildIndexMarkdown(
  _title: string,
  spaceId: string,
  children: { id: string; title: string }[]
) {
  const links = children
    .map((c) => `- [${c.title}](${appPath(`/space/${spaceId}/page/${c.id}`)})`)
    .join('\n');
  return `## 子文档\n\n以下为本目录下的文档，点击即可打开：\n\n${links}\n`;
}

/** 「子文档」索引是拼进来的其他文档列表，不属于本文档大纲 */
const CHILD_INDEX_HEADING = '子文档';

/**
 * 大纲直接读渲染后的标题 DOM。
 * 之前按 Markdown 源码逐行匹配 `#`，会把代码块里的 `# xxx` 也当成标题，
 * 生成一个正文里并不存在的锚点；点击时又被 <base href="/"> 解析成首页，用户被带离文档。
 * 以 DOM 为准可以保证「目录里有的，正文里一定点得到」，并且自动跟随渲染器的 id 规则。
 */
const tocItems = ref<{ level: number; text: string; id: string }[]>([]);
/** 是否显示大纲：只有富文档/Markdown 且确实有标题时才占那一列 */
const hasToc = computed(() => {
  const type = page.value?.pageType ?? 'doc';
  return tocItems.value.length > 0 && (type === 'doc' || type === 'md');
});
/**
 * 文档级字体（作者在编辑页选的）：挂在正文容器上，通过 [data-doc-font] 覆盖 --iwiki-font。
 * 只有文字型文档认这个设置；没选（空）就跟随读者自己的字体偏好。
 */
const docFont = computed(() => {
  const type = page.value?.pageType ?? '';
  if (type !== 'doc' && type !== 'md') return '';
  const value = page.value?.pageConfig?.font;
  return typeof value === 'string' ? value : '';
});

let tocRaf = 0;

function collectToc() {
  const root = docBodyRef.value;
  if (!root) {
    tocItems.value = [];
    return;
  }
  const items: { level: number; text: string; id: string }[] = [];
  const headings = root.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id]');
  for (const heading of headings) {
    const text = heading.textContent?.trim() ?? '';
    if (!text || !heading.id) continue;
    // 只列当前文档：跳过拼进来的「子文档」索引及其余文档链接
    if (text === CHILD_INDEX_HEADING || heading.querySelector('a[href*="/page/"]')) continue;
    const level = Number(heading.tagName.slice(1));
    if (level > 3) continue;
    items.push({ level, text, id: heading.id });
  }
  tocItems.value = items;
}

function scheduleToc() {
  cancelAnimationFrame(tocRaf);
  tocRaf = requestAnimationFrame(() => collectToc());
}

/** 折叠大纲：状态记在本浏览器，默认展开 */
const tocCollapsed = ref(readTocCollapsed());
function readTocCollapsed(): boolean {
  try { return localStorage.getItem('iwiki-toc-collapsed') === '1'; } catch { return false; }
}
function toggleToc() {
  tocCollapsed.value = !tocCollapsed.value;
  try { localStorage.setItem('iwiki-toc-collapsed', tocCollapsed.value ? '1' : '0'); } catch { /* ignore */ }
}

/**
 * 跳转到正文标题。
 * 不用 href="#id"：页面存在 <base href="/">，片段链接会被解析成 `/#id`，
 * 触发路由把 `/` 重定向到 `/spaces`，直接把用户带离文档。
 */
function gotoHeading(event: MouseEvent, id: string) {
  event.preventDefault();
  const target = docBodyRef.value?.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
  if (!target) return;
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // 更新地址栏但不触发路由；replaceState 不受 <base> 影响
  const next = `${location.pathname}${location.search}#${encodeURIComponent(id)}`;
  window.history.replaceState(window.history.state, '', next);
}

/** 富文档若保存了结构化正文，阅读端直接渲染它，不再走 Markdown 往返 */
const hasStructuredDoc = computed(() => {
  const type = page.value?.pageType ?? 'doc';
  if (type !== 'doc') return false;
  const doc = page.value?.pageConfig?.doc as { content?: unknown } | undefined;
  return Array.isArray(doc?.content);
});

/** 富文档/Markdown 才有 Markdown 源可直接导出；结构化类型走纯文本投影 */
const isMarkdownPage = computed(() => {
  const type = page.value?.pageType ?? 'doc';
  return type === 'doc' || type === 'md';
});
const pageTypeLabel = computed(() => {
  const type = page.value?.pageType ?? 'doc';
  return PAGE_TYPE_OPTIONS.find((option) => option.type === type)?.label ?? '富文档';
});
/**
 * 简历导出成排版好的矢量 PDF（不是浏览器打印）；
 * 其他类型保持原来的打印式导出，pdfExporter 为空即走默认。
 */
const pdfExporter = computed(() => {
  if ((page.value?.pageType ?? '') !== 'resume') return undefined;
  // 按需加载排版库：pdf-lib + fontkit 有 1MB 左右，不该跟着每个页面一起进首屏
  return async () => {
    const { exportResumePdf } = await import('@/services/resume-pdf');
    await exportResumePdf(page.value?.pageConfig, page.value?.title ?? '简历');
  };
});

/** 结构化页面的纯文本导出：取阅读区可见文本，避免导出空文件 */
const plainTextExport = computed(() => {
  const body = docBodyRef.value?.innerText ?? '';
  return body.trim() || page.value?.title || '';
});

const displayContent = computed(() => {
  const p = page.value;
  if (!p) return '';
  const kids = childPages.value;
  if (kids.length && isUnwrittenContent(p.content, p.title)) {
    return buildChildIndexMarkdown(p.title, p.spaceId, kids);
  }
  return stripRedundantLeadingH1(p.content, p.title);
});

watch(
  () => page.value?.id,
  () => {
    if (wiki.allUsers.length === 0) {
      void wiki.loadUsers();
    }
  },
  { immediate: true }
);

/** 正文渲染完成后重建大纲：以真实标题 DOM 为准，保证目录项一定可跳转 */
watch(
  [() => page.value?.id, displayContent, () => resolving.value],
  () => scheduleToc(),
  { immediate: true, flush: 'post' }
);
onMounted(() => scheduleToc());
onUnmounted(() => cancelAnimationFrame(tocRaf));

function openEditorsModal() {
  editorsModalOpen.value = true;
  void hydrateEditors();
}

/** 历史版本回滚成功：重新拉取正文，阅读页立即展示回滚后的内容 */
async function onRolledBack(restoredPage: import('@/stores/wiki').WikiPage) {
  // 使用事务返回的正文，避免二次请求失败后沿用旧缓存（包括恢复为空正文）。
  wiki.upsertPage(restoredPage);
  const { putCachedPageContent } = await import('@/services/page-content-cache');
  await putCachedPageContent({ id: restoredPage.id, content: restoredPage.content, updatedAt: restoredPage.updatedAt });
  if (page.value?.id !== restoredPage.id) return;
  pageHistory.value = [];
  await hydrateEditors();
}

/** 打开「文档编辑人」时补全编辑人列表（目录元数据里只有创建者，没有协作者） */
async function hydrateEditors() {
  const p = page.value;
  if (!p) return;
  loadingHistory.value = true;
  try {
    const [metaResult, historyResult] = await Promise.all([
      p.editors?.length ? Promise.resolve(null) : api.getPageMeta(p.id),
      api.getPageHistory(p.id),
    ]);
    if (page.value?.id !== p.id) return;
    if (metaResult?.page.editors?.length) editorsDetail.value = metaResult.page.editors;
    pageHistory.value = historyResult.revisions;
  } catch {
    /* 补全失败不阻塞弹窗，已有创建者兜底 */
  } finally {
    loadingHistory.value = false;
  }
}

async function openReadersModal() {
  if (!page.value || !wiki.canViewReaders(page.value)) return;

  loadingReaders.value = true;
  try {
    const readers = await wiki.getPageReaders(page.value.id);
    pageReaders.value = readers.map((r) => ({ ...r, name: normalizePersonName(r.name) }));
    readersModalOpen.value = true;
  } catch (error) {
    console.error('Failed to load readers:', error);
    // 可以在这里添加用户友好的错误提示，例如使用 toast notification
    // SlMessage.error('加载读者列表失败，请稍后重试');
  } finally {
    loadingReaders.value = false;
  }
}

function openChild(child: { spaceId: string; id: string }) {
  router.push({ name: 'page', params: { spaceId: child.spaceId, pageId: child.id } });
}

function onMarkdownNavigate(path: string) {
  const clean = path.split('?')[0].split('#')[0];
  // 附件/上传文件下载链接：直接走浏览器下载，不走 SPA 路由
  // （生产环境路径带 /iwiki-api 前缀，故按 /uploads/files/ 片段识别）
  if (clean.startsWith('/api/uploads/') || clean.includes('/uploads/files/')) {
    window.location.href = clean;
    return;
  }
  // /space/:spaceId/page/:pageId（相对路径已在渲染层解析为绝对路径）
  const m = clean.match(/\/space\/([^/]+)\/page\/([^/]+)\/?$/);
  if (m) {
    let pageId = m[2];
    try { pageId = decodeURIComponent(m[2]); } catch { /* 保留原文 */ }
    // 页面 ID 真实存在 → 直接跳转（既有行为），空间用页面自身的真实 spaceId
    // （历史迁移可能只在链接里写了已废弃的父空间 space-code-wiki，用它会 404）
    const targetPage = wiki.getPage(pageId);
    if (targetPage) {
      router.push({ name: 'page', params: { spaceId: targetPage.spaceId, pageId } });
      return;
    }
    // ID 不存在 → 当作「标题/文件名」型站内链接（如 ./流式输出、./API参考.md），
    // 在可访问页面里按标题匹配真实页面
    const hit = findPageByTitleToken(wiki.getAccessiblePages(), pageId, m[1]);
    if (hit) {
      router.push({ name: 'page', params: { spaceId: hit.spaceId, pageId: hit.id } });
      return;
    }
  } else if (/\.(md|markdown|txt)$/i.test(clean)) {
    // 目录型/文件型相对链接（如 ../design-system/00-设计系统规范.md）→ 按 basename 匹配标题
    const token = titleTokenFromHref(clean);
    const hit = token ? findPageByTitleToken(wiki.getAccessiblePages(), token, space.value?.id) : undefined;
    if (hit) {
      router.push({ name: 'page', params: { spaceId: hit.spaceId, pageId: hit.id } });
      return;
    }
  }
  const routePath = normalizeAppRoute(path.startsWith('/') ? path : `/${path}`);
  router.push(routePath);
}

/* ---------- 公共词库 · 正文术语高亮 ---------- */
const {
  terms: glossaryTerms,
  version: glossaryVersion,
  ensureLoaded: ensureGlossaryLoaded,
} = useGlossary();

/** 悬停提示：展示解释 + 「查看关联文档」（无权/已删除文档只显示解释） */
const glossaryTip = ref<GlossaryHighlightTerm | null>(null);
const glossaryTipPos = ref({ top: 0, left: 0 });
/** 与 .doc-glossary-tip 的尺寸保持一致，用于视口边界收敛（右侧限宽 / 下方放不下时上翻） */
const GLOSSARY_TIP_WIDTH = 288;
const GLOSSARY_TIP_HEIGHT = 132;

/** 把已加载的词条套用到正文：只处理文本节点，不改标签名/属性值 */
function applyGlossary() {
  const root = docBodyRef.value?.querySelector('.sl-markdown');
  if (!root || !glossaryTerms.value.length) return;
  applyGlossaryHighlight(root, glossaryTerms.value);
}

/** 正文渲染完成后套用高亮；词库懒加载（首次进阅读页才拉），拉回来经 glossaryVersion 再套一次 */
function refreshGlossary() {
  void nextTick().then(() => {
    applyGlossary();
    if (!glossaryTerms.value.length) void ensureGlossaryLoaded();
  });
}

watch([() => page.value?.id, displayContent, glossaryVersion], refreshGlossary, {
  immediate: true,
  flush: 'post',
});
// immediate 那次跑在 setup 阶段（正文 DOM 还没挂载），挂载后再补一次
onMounted(refreshGlossary);

function openGlossaryDoc(term: GlossaryHighlightTerm | null | undefined) {
  if (!term?.docReadable || !term.docId || !term.docSpaceId) return;
  glossaryTip.value = null;
  router.push({ name: 'page', params: { spaceId: term.docSpaceId, pageId: term.docId } });
}

function onDocBodyMouseOver(event: MouseEvent) {
  const el = (event.target as HTMLElement | null)?.closest?.('.iwiki-glossary') as
    | HTMLElement
    | null;
  if (!el) return;
  const term = glossaryTerms.value.find((item) => item.id === el.dataset.glossaryId);
  if (!term) return;
  const rect = el.getBoundingClientRect();
  // 视口下方放不下时翻到术语上方，避免提示被裁掉
  const below = rect.bottom + GLOSSARY_TIP_HEIGHT + 8 <= window.innerHeight;
  glossaryTipPos.value = {
    top: below ? rect.bottom + 8 : Math.max(8, rect.top - GLOSSARY_TIP_HEIGHT - 8),
    left: Math.max(8, Math.min(rect.left, window.innerWidth - GLOSSARY_TIP_WIDTH - 8)),
  };
  glossaryTip.value = term;
}

function formatReadTime(readAt: string): string {
  const date = new Date(readAt);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  
  // 1小时内显示"刚刚"
  if (diff < 60 * 60 * 1000) {
    return '刚刚';
  }
  
  // 24小时内显示"X小时前"
  if (diff < 24 * 60 * 60 * 1000) {
    const hours = Math.floor(diff / (60 * 60 * 1000));
    return `${hours}小时前`;
  }
  
  // 30天内显示"X天前"
  if (diff < 30 * 24 * 60 * 60 * 1000) {
    const days = Math.floor(diff / (24 * 60 * 60 * 1000));
    return `${days}天前`;
  }
  
  // 超过30天显示具体日期
  return date.toLocaleDateString('zh-CN');
}
</script>

<template>
  <PageStaleBanner
    :visible="showStaleBanner"
    @reload="reloadForUpdate"
    @dismiss="staleDismissed = true"
  />
  <div v-if="notFound" class="doc-page__empty">
    <ResourceNotFound
      title="页面不存在"
      description="该文档不存在、已被删除，或链接中的空间与文档不匹配。"
    >
      <SlButton @click="goSpaces">返回文档首页</SlButton>
    </ResourceNotFound>
  </div>
  <!-- 加载失败优先于 page 分支：侧栏目录树会把文档骨架写进 store（有标题、无正文），
       若先命中 page 分支，正文会静默渲染成空白，且用户看不到任何错误与重试入口。 -->
  <!-- 403：文档存在但没权限。重试没有任何意义，所以要单独给出口 -->
  <div v-else-if="permissionDenied" class="doc-page__empty">
    <ResourceNotFound
      title="无权查看此文档"
      description="这篇文档对你不可见。可以联系文档负责人开通权限，或请对方把文档设为公开后重新打开链接。"
      :code="null"
    >
      <SlButton variant="secondary" @click="goSpaces">返回文档首页</SlButton>
    </ResourceNotFound>
  </div>
  <div v-else-if="loadError" class="doc-page__empty">
    <ResourceNotFound
      title="文档加载失败"
      :description="loadError"
      :code="null"
    >
      <SlButton :disabled="retrying" @click="onRetryLoad">
        {{ retrying ? '重试中…' : '重试' }}
      </SlButton>
      <SlButton variant="secondary" @click="goSpaces">返回文档首页</SlButton>
    </ResourceNotFound>
  </div>
  <div v-else-if="page" class="doc-page">
    <div class="doc-page__scroll">
      <PermissionGate v-if="!canView" :page="page" />
      <article v-else-if="space" class="doc-article iwiki-animate-in">
        <header class="doc-article__header">
          <div class="doc-article__header-main">
            <h1 class="doc-article__title">{{ page.title }}</h1>
            <div class="doc-article__meta">
              <PageTypeBadge :type="page.pageType" />
              <button
                type="button"
                class="doc-article__editors"
                :class="{ 'doc-article__editors--link': pageEditors.length > 0 }"
                @click="openEditorsModal"
              >
                编辑人：{{ editorsSummary.label }}
              </button>
              <span class="doc-article__dot" />
              <time>{{ page.updatedAt }}</time>
              <span class="doc-article__dot" />
              <span>{{ page.viewCount }} 次阅读</span>
              <button
                v-if="page && wiki.canViewReaders(page)"
                type="button"
                class="doc-article__readers"
                @click="openReadersModal"
              >
                查看读者
              </button>
              <SlTag>{{ wiki.visibilityLabel(page.visibility) }}</SlTag>
            </div>
          </div>
          <div class="doc-article__fav">
            <!-- 分享：复制链接（既有行为）+ 权限快捷切换下拉（需求7，仅可编辑文档） -->
            <div v-if="page && wiki.canEditPage(page)" ref="shareMenuRef" class="doc-article__share">
              <button
                type="button"
                class="doc-article__fav-btn"
                :title="shareCopied ? '已复制链接' : '复制文档链接'"
                @click="onShare"
              >
                {{ shareCopied ? '已复制' : '分享' }}
              </button>
              <button
                ref="shareMenuTriggerRef"
                type="button"
                class="doc-article__fav-btn"
                :class="{ 'doc-article__fav-btn--on': shareMenuOpen }"
                aria-haspopup="menu"
                :aria-expanded="shareMenuOpen"
                :aria-busy="Boolean(visibilitySaving)"
                :disabled="Boolean(visibilitySaving)"
                :title="`切换可见性（当前：${shareVisibilityLabel(page.visibility)}）`"
                @click="toggleShareMenu"
              >
                {{ visibilitySaving ? '切换中…' : `${shareVisibilityLabel(page.visibility)} ▾` }}
              </button>
              <div v-if="shareMenuOpen" class="doc-article__share-menu" role="menu" aria-label="文档可见性">
                <button
                  v-for="opt in SHARE_VISIBILITY_OPTIONS"
                  :key="opt.value"
                  type="button"
                  role="menuitemradio"
                  :aria-checked="page.visibility === opt.value"
                  class="doc-article__share-item"
                  :class="{ 'doc-article__share-item--on': page.visibility === opt.value }"
                  :disabled="Boolean(visibilitySaving)"
                  @click="onSelectShareVisibility(opt.value)"
                >
                  <span class="doc-article__share-item-label">
                    {{ opt.label }}<template v-if="visibilitySaving === opt.value">（保存中…）</template>
                  </span>
                  <span class="doc-article__share-item-hint">{{ opt.hint }}</span>
                </button>
              </div>
            </div>
            <button
              type="button"
              class="doc-article__fav-btn"
              :class="{ 'doc-article__fav-btn--on': pageFavorited }"
              :aria-pressed="pageFavorited"
              @click="onToggleFavorite"
            >
              {{ pageFavorited ? '已收藏' : '收藏' }}
            </button>
            <button
              v-if="pageFavorited"
              type="button"
              class="doc-article__fav-btn"
              :class="{ 'doc-article__fav-btn--on': pagePinned }"
              :aria-pressed="pagePinned"
              @click="onTogglePinned"
            >
              {{ pagePinned ? '取消置顶' : '置顶' }}
            </button>
            <button
              v-if="page.pageType === 'diagram'"
              type="button"
              class="doc-article__fav-btn"
              :class="{ 'doc-article__fav-btn--on': showDiagramGrid }"
              :aria-pressed="showDiagramGrid"
              :title="showDiagramGrid ? '隐藏画布背景网格' : '显示画布背景网格'"
              @click="toggleDiagramGrid"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <path d="M4 4h16v16H4z" />
                <path d="M4 10h16M4 16h16M10 4v16M16 4v16" />
              </svg>
              {{ showDiagramGrid ? '隐藏网格' : '显示网格' }}
            </button>
            <!-- 更新检索：手动重建这篇文档的向量索引（异步索引是尽力而为，AI 问答要能搜到最新内容） -->
            <button
              v-if="canEdit"
              type="button"
              class="doc-article__fav-btn"
              :class="{ 'doc-article__fav-btn--on': reindexQueued }"
              :disabled="reindexing"
              title="重建这篇文档的 AI 检索索引；适用于「刚写的内容 AI 搜不到」的情况"
              @click="onReindexRag"
            >
              {{ reindexQueued ? '已排队重建' : reindexing ? '排队中…' : '更新检索' }}
            </button>
            <!-- 导出：Markdown 源文件 / A4 PDF（结构化成文类型导出纯文本投影） -->
            <PageExportMenu
              :title="page.title"
              :markdown="isMarkdownPage ? page.content : undefined"
              :plain-text="plainTextExport"
              :page-type-label="pageTypeLabel"
              :pdf-exporter="pdfExporter"
            />
          </div>
        </header>

        <div class="doc-article__body-wrap" :class="{ 'doc-article__body-wrap--single': !hasToc }">
          <nav v-if="hasToc" class="doc-article__toc" aria-label="文档大纲">
            <button
              type="button"
              class="doc-article__toc-head"
              :aria-expanded="!tocCollapsed"
              @click="toggleToc"
            >
              <span>大纲</span>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path :d="tocCollapsed ? 'M9 6l6 6-6 6' : 'M6 9l6 6 6-6'" />
              </svg>
            </button>
            <div v-show="!tocCollapsed" class="doc-article__toc-list">
              <button
                v-for="item in tocItems"
                :key="item.id"
                type="button"
                class="doc-article__toc-item"
                :class="`doc-article__toc-item--l${item.level}`"
                :title="item.text"
                @click="gotoHeading($event, item.id)"
              >
                {{ item.text }}
              </button>
            </div>
          </nav>
          <div
            ref="docBodyRef"
            class="doc-article__body iwiki-prose anno-host"
            :data-doc-font="docFont || undefined"
            @mouseup="annotationLayer.onMouseUp"
            @click="onClickDocBody"
            @mouseover="onDocBodyMouseOver"
            @mouseleave="glossaryTip = null"
          >
          <p v-if="resolving && !page.content" class="doc-article__loading">正在加载文档…</p>
          <CanvasViewer v-else-if="page.pageType === 'canvas'" :config="page.pageConfig" />
          <DiagramViewer v-else-if="page.pageType === 'diagram'" :config="page.pageConfig" />
          <TableViewer v-else-if="page.pageType === 'table'" :config="page.pageConfig" :content="page.content" />
          <SlidesViewer v-else-if="page.pageType === 'slides'" :config="page.pageConfig" />
          <ResumeViewer v-else-if="page.pageType === 'resume'" :config="page.pageConfig" />
          <div v-else-if="page.pageType && !['doc', 'md', 'canvas', 'diagram', 'table', 'slides', 'resume'].includes(page.pageType)" class="doc-article__type-placeholder">
            <strong>PPT 文档</strong>
            <p>该文档使用独立结构化编辑器，阅读投影将在对应编辑器完成后启用。</p>
          </div>
          <!-- 有结构化正文时用编辑器同一份 JSON 渲染，保证「发布所见 = 编辑所见」 -->
          <SlDocViewer v-else-if="hasStructuredDoc" :doc="page.pageConfig!.doc as Record<string, unknown>" />
          <SlMarkdownView v-else :content="displayContent" @navigate="onMarkdownNavigate" />

          <!-- 术语提示：挂在正文容器内部，指针移入提示时不会触发容器的 mouseleave -->
          <div
            v-if="glossaryTip"
            class="doc-glossary-tip"
            :style="{ top: `${glossaryTipPos.top}px`, left: `${glossaryTipPos.left}px` }"
            @click.stop
          >
            <p class="doc-glossary-tip__term">{{ glossaryTip.term }}</p>
            <p class="doc-glossary-tip__def">{{ glossaryTip.definition || '暂无解释' }}</p>
            <button
              v-if="glossaryTip.docReadable && glossaryTip.docId"
              type="button"
              class="doc-glossary-tip__link"
              @click.stop="openGlossaryDoc(glossaryTip)"
            >
              查看关联文档{{ glossaryTip.docTitle ? `：${glossaryTip.docTitle}` : '' }}
            </button>
            <p v-else-if="glossaryTip.docId" class="doc-glossary-tip__muted">关联文档无权访问或已删除</p>
          </div>
          </div>
        </div>

        <section v-if="pageLevelAnnotations.length" class="doc-annotations">
          <h2 class="doc-annotations__title">本页批注</h2>
          <AnnotationNotes
            :annotations="pageLevelAnnotations"
            :orphan-ids="annotationLayer.orphanIds.value"
            @edit="openAnnotationEditor"
            @remove="(annotation: PageAnnotation) => removeDocAnnotation(annotation.id)"
          />
        </section>

        <!-- 子文档：飞书式「本页目录」，按需加载、可续拉，不整屏罗列 -->
        <section
          v-if="childPages.length || loadingChildren || hasMoreChildren"
          class="doc-children"
        >
          <header class="doc-children__head">
            <h2 class="doc-children__title">子文档</h2>
            <span class="doc-children__count">
              {{ childPages.length }}<template v-if="childTotal > childPages.length"> / {{ childTotal }}</template> 篇
            </span>
          </header>
          <ul v-if="childPages.length" class="doc-children__list">
            <li v-for="child in childPages" :key="child.id">
              <button
                type="button"
                class="doc-children__item"
                :title="child.title"
                @click="openChild(child)"
              >
                <span class="doc-children__icon" aria-hidden="true">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <path d="M14 2v6h6" />
                  </svg>
                </span>
                <span class="doc-children__label">{{ child.title }}</span>
                <span class="doc-children__time">{{ child.updatedAt }}</span>
              </button>
            </li>
          </ul>
          <button
            v-if="hasMoreChildren || loadingChildren"
            type="button"
            class="doc-children__more"
            :disabled="loadingChildren"
            @click="loadMoreChildren"
          >
                {{ loadingChildren ? '加载中…' : '加载更多' }}
          </button>
        </section>

        <!-- 评论区：仅「已发布 + 公开」的文档 -->
        <PageComments
          v-if="commentsVisible"
          ref="commentsRef"
          :page-id="page.id"
          :publisher-id="page.editorId"
          @annotations-loaded="onCommentsAnnotationsLoaded"
        />
      </article>
      <!-- 页面已取回但空间信息缺失（极端竞态兜底）：给出可重试提示，避免整屏空白 -->
      <div v-else class="doc-page__empty">
        <ResourceNotFound
          title="未能打开文档"
          description="文档信息不完整，可能是网络波动导致。请重试；若反复失败，请返回文档首页。"
          :code="null"
        >
          <SlButton :disabled="retrying" @click="onRetryLoad">
            {{ retrying ? '重试中…' : '重试' }}
          </SlButton>
          <SlButton variant="secondary" @click="goSpaces">返回文档首页</SlButton>
        </ResourceNotFound>
      </div>
    </div>

    <!-- 选中文本伴写（仅阅读页，§6）：选区浮动工具条 + 流式结果小窗（组件内部 Teleport 到 body） -->
    <SelectionCompanion v-if="canView" :title="page.title" :page-id="page.id" />

    <SlModal v-model="editorsModalOpen" title="协作者与编辑历史" width="520px">
      <div v-if="loadingHistory" class="doc-readers-loading">加载中…</div>
      <template v-else>
        <h3 class="doc-history__heading">协作者</h3>
        <ul class="doc-editors-list">
          <li v-for="editor in pageEditors" :key="editor.id" class="doc-editors-list__item">
            <span class="doc-editors-list__name">{{ editor.name }}</span>
            <span v-if="editor.id === page?.editorId" class="doc-editors-list__tag">创建者</span>
          </li>
        </ul>
        <h3 class="doc-history__heading">
          编辑历史
          <button type="button" class="doc-history__more" @click="historyModalOpen = true">
            查看完整历史 · 预览 / 对比 / 回滚
          </button>
        </h3>
        <p v-if="!pageHistory.length" class="doc-readers-empty">暂无版本记录</p>
        <ul v-else class="doc-history__list">
          <li v-for="revision in pageHistory.slice(0, 5)" :key="revision.revNo" class="doc-history__item">
            <span>版本 {{ revision.revNo }} · {{ revision.editor }}</span>
            <time>{{ revision.createdAt }}</time>
          </li>
        </ul>
      </template>
    </SlModal>

    <PageHistoryModal
      v-model="historyModalOpen"
      :page-id="page?.id ?? ''"
      :can-edit="page ? wiki.canEditPage(page) : false"
      @rolled-back="onRolledBack"
    />

    <SlModal v-model="readersModalOpen" title="文档读者" width="520px">
      <div v-if="loadingReaders" class="doc-readers-loading">加载中...</div>
      <div v-else-if="pageReaders.length === 0" class="doc-readers-empty">
        暂无读者记录
      </div>
      <div v-else class="doc-readers-list">
        <div class="doc-readers-list__header">
          <div class="doc-readers-list__count">
            {{ pageReaders.length }} 人阅读过
            <span v-if="pageReaders.length >= 50" class="doc-readers-list__note">（仅显示最近50位）</span>
          </div>
          <div class="doc-readers-list__subtitle">按最近阅读时间排序</div>
        </div>
        <ul class="doc-readers-list__items">
          <li v-for="reader in pageReaders" :key="reader.userId" class="doc-readers-list__item">
            <div class="doc-readers-list__avatar">
              <img v-if="reader.avatarUrl" :src="reader.avatarUrl" :alt="reader.name" />
              <div v-else class="doc-readers-list__avatar-placeholder">{{ reader.name.charAt(0) }}</div>
            </div>
            <div class="doc-readers-list__info">
              <div class="doc-readers-list__name">{{ reader.name }}</div>
              <div class="doc-readers-list__time">{{ formatReadTime(reader.readAt) }}</div>
            </div>
          </li>
        </ul>
      </div>
    </SlModal>
  </div>
  <div v-else-if="resolving" class="doc-page__empty">
    <p class="doc-page__loading">正在加载文档…</p>
  </div>
  <div v-else class="doc-page__empty">
    <ResourceNotFound title="页面不存在">
      <SlButton @click="goSpaces">返回文档首页</SlButton>
    </ResourceNotFound>
  </div>

  <AnnotationToolbar
    :state="annotationLayer.toolbar"
    @annotate="annotationLayer.annotateSelection"
    @copy="annotationLayer.copySelection"
    @cut="annotationLayer.cutSelection"
    @remove="annotationLayer.removeAnnotation"
  />

  <AnnotationEditorModal
    v-model="annotationEditorOpen"
    :selection="pendingSelection"
    :initial-body="editingAnnotationId ? editingAnnotationBody : undefined"
    @submit="submitDocAnnotation"
  />
</template>

<style scoped>
.doc-page {
  position: relative;
  min-height: calc(100vh - var(--iwiki-header-h));
  min-height: calc(100dvh - var(--iwiki-header-h));
  background: var(--iwiki-card);
}
.doc-page__scroll {
  min-height: calc(100vh - var(--iwiki-header-h));
  min-height: calc(100dvh - var(--iwiki-header-h));
  padding: 2rem 2rem 6rem;
  display: flex;
  justify-content: center;
}
.doc-page__empty {
  padding: 4rem 1.25rem;
  display: flex;
  justify-content: center;
}
.doc-page__loading {
  margin: 0;
  font-size: 0.875rem;
  color: var(--iwiki-muted-fg);
}
.doc-annotations {
  margin-top: 1.5rem;
  padding-top: 1rem;
  border-top: 1px solid var(--iwiki-border-subtle);
}
.doc-annotations__title {
  margin: 0;
  font-size: 0.95rem;
  font-weight: 650;
  color: var(--iwiki-fg);
}
.doc-article {
  width: 100%;
  max-width: var(--iwiki-prose-width);
}
.doc-article__breadcrumb {
  display: none;
}
.doc-article__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.75rem;
  margin-bottom: 1.5rem;
  padding-bottom: 1.25rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.doc-article__header-main { min-width: 0; }
.doc-article__fav {
  display: flex;
  gap: 0.4rem;
  flex-shrink: 0;
}
.doc-article__fav-btn {
  padding: 0.3rem 0.7rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: var(--iwiki-card);
  color: var(--iwiki-muted-fg);
  font: inherit;
  font-size: 0.72rem;
  cursor: pointer;
}
.doc-article__fav-btn:hover {
  border-color: var(--iwiki-primary-border);
  color: var(--iwiki-primary);
}
.doc-article__fav-btn--on {
  border-color: var(--iwiki-primary-border);
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
}
/* 需求7：分享（复制链接）+ 可见性下拉 */
.doc-article__share {
  position: relative;
  display: inline-flex;
  gap: 0.4rem;
}
.doc-article__share .doc-article__fav-btn:disabled {
  opacity: 0.7;
  cursor: default;
}
.doc-article__share-menu {
  position: absolute;
  top: calc(100% + 0.35rem);
  right: 0;
  z-index: 20;
  width: 13.5rem;
  padding: 0.3rem;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  background: var(--iwiki-card);
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  box-shadow: var(--iwiki-shadow-md);
}
.doc-article__share-item {
  display: block;
  width: 100%;
  padding: 0.4rem 0.5rem;
  border: none;
  border-radius: var(--iwiki-radius);
  background: transparent;
  font: inherit;
  text-align: left;
  color: var(--iwiki-fg);
  cursor: pointer;
}
.doc-article__share-item:hover:not(:disabled) {
  background: var(--iwiki-muted);
}
.doc-article__share-item:disabled {
  opacity: 0.6;
  cursor: default;
}
.doc-article__share-item--on {
  background: var(--iwiki-primary-soft);
}
.doc-article__share-item-label {
  display: block;
  font-size: 0.8125rem;
  color: var(--iwiki-fg);
}
.doc-article__share-item--on .doc-article__share-item-label {
  color: var(--iwiki-primary);
  font-weight: 600;
}
.doc-article__share-item-hint {
  display: block;
  margin-top: 0.05rem;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
}
.doc-article__title {
  font-family: var(--iwiki-font-display);
  font-size: 1.75rem;
  font-weight: 700;
  font-style: italic;
  font-synthesis: style;
  letter-spacing: -0.022em;
  line-height: 1.35;
  margin: 0 0 0.75rem;
  color: var(--iwiki-fg);
}
.doc-article__meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.doc-article__editors {
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  color: inherit;
}
.doc-article__editors--link {
  color: var(--iwiki-primary);
  cursor: pointer;
}
.doc-article__editors--link:hover {
  text-decoration: underline;
}
.doc-article__readers {
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  color: var(--iwiki-primary);
  cursor: pointer;
  font-size: 0.75rem;
}
.doc-article__readers:hover {
  text-decoration: underline;
}
.doc-article__dot {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.4;
}
.doc-article__type-placeholder {
  display: grid;
  place-content: center;
  min-height: 20rem;
  gap: .5rem;
  text-align: center;
  color: var(--iwiki-muted-fg);
}
.doc-article__type-placeholder strong { color: var(--iwiki-fg); }
.doc-article__type-placeholder p { margin: 0; font-size: .8125rem; }
/* 大纲是有两列的栅格。没有大纲时（结构化类型、或没有标题的文档）必须收成单列，
   否则正文只占左半边，画布 / 简历 / 表格这类宽内容会被挤到溢出。 */
.doc-article__body-wrap { display: grid; grid-template-columns: minmax(0, 1fr) 12rem; gap: 2rem; align-items: start; }
.doc-article__body-wrap--single { grid-template-columns: minmax(0, 1fr); }
.doc-article__toc { position: sticky; top: 1rem; order: 2; align-self: start; max-height: calc(100vh - 2rem); overflow: auto; padding: .35rem 0; border-left: 1px solid var(--iwiki-border-subtle); }
.doc-article__toc-head {
  display: flex; align-items: center; justify-content: space-between; gap: .5rem;
  width: 100%; padding: .25rem .65rem .25rem .75rem;
  border: 0; background: none; cursor: pointer;
  font: inherit; font-size: .72rem; font-weight: 600; color: var(--iwiki-fg-secondary);
}
.doc-article__toc-head:hover { color: var(--iwiki-primary); }
.doc-article__toc-item {
  display: block; width: 100%; padding: .18rem .65rem;
  border: 0; background: none; cursor: pointer; text-align: left;
  font: inherit; font-size: .72rem; line-height: 1.45;
  color: var(--iwiki-muted-fg);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.doc-article__toc-item:hover { color: var(--iwiki-primary); background: var(--iwiki-primary-soft); }
.doc-article__toc-item--l2 { padding-left: 1.1rem; }
.doc-article__toc-item--l3 { padding-left: 1.55rem; }
.doc-article__body { min-width: 0; padding: 0; }

/* ---- 公共词库：正文术语高亮 + 悬停提示 ----
 * 颜色全部走主题变量：换肤/暗色（若后续接入）时只需覆盖变量，无需改这里。 */
.doc-article__body :deep(.iwiki-glossary) {
  color: var(--iwiki-primary);
  background: var(--iwiki-primary-soft);
  border-bottom: 1px dashed var(--iwiki-primary-border);
  border-radius: 2px;
  padding: 0 1px;
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease);
}
.doc-article__body :deep(.iwiki-glossary:hover) {
  background: var(--iwiki-primary-soft-hover);
}
.doc-glossary-tip {
  position: fixed;
  z-index: 80;
  width: 18rem;
  max-width: calc(100vw - 2rem);
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-card);
  box-shadow: var(--iwiki-shadow-sm);
  font-size: 0.8125rem;
  line-height: 1.6;
}
.doc-glossary-tip__term {
  margin: 0 0 0.25rem;
  font-weight: 600;
  color: var(--iwiki-primary);
}
.doc-glossary-tip__def {
  margin: 0;
  color: var(--iwiki-fg-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 12rem;
  overflow-y: auto;
}
.doc-glossary-tip__link {
  margin-top: 0.5rem;
  padding: 0;
  border: none;
  background: none;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-primary);
  text-align: left;
  text-decoration: underline;
  cursor: pointer;
}
.doc-glossary-tip__link:hover { color: var(--iwiki-primary-hover); }
.doc-glossary-tip__muted {
  margin: 0.5rem 0 0;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
/* 打印 / 导出 PDF：悬停提示不参与输出（高亮本身保留，术语仍是主题色） */
@media print {
  .doc-glossary-tip { display: none !important; }
}
.doc-article__loading {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 2rem 0;
  font-size: 0.875rem;
  color: var(--iwiki-muted-fg);
}
.doc-article__loading::before {
  content: '';
  width: 1rem;
  height: 1rem;
  flex-shrink: 0;
  border: 2px solid var(--iwiki-border-subtle);
  border-top-color: var(--iwiki-primary);
  border-radius: 50%;
  animation: doc-spin 0.8s linear infinite;
}
@keyframes doc-spin {
  to { transform: rotate(360deg); }
}
/* 子文档区块（飞书式「本页目录」，默认只渲染已加载的一层） */
.doc-children {
  margin-top: 3rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--iwiki-border-subtle);
}
.doc-children__head {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
}
.doc-children__title {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--iwiki-fg);
}
.doc-children__count {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.doc-children__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.doc-children__item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem 0.625rem;
  border: none;
  border-radius: var(--iwiki-radius);
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
  color: var(--iwiki-fg-secondary);
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease);
}
.doc-children__item:hover {
  background: var(--iwiki-muted);
  color: var(--iwiki-fg);
}
.doc-children__icon {
  display: inline-flex;
  flex-shrink: 0;
  color: var(--iwiki-muted-fg);
}
.doc-children__label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.875rem;
}
.doc-children__time {
  flex-shrink: 0;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.doc-children__more {
  margin-top: 0.5rem;
  padding: 0.375rem 0.625rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  background: transparent;
  font: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              border-color var(--iwiki-duration) var(--iwiki-ease);
}
.doc-children__more:hover:not(:disabled) {
  background: var(--iwiki-muted);
  border-color: var(--iwiki-border);
}
.doc-children__more:disabled { opacity: 0.6; cursor: default; }

.doc-history__heading {
  margin: 0.85rem 0 0.5rem;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
}
.doc-history__more {
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  font-size: 0.75rem;
  color: var(--iwiki-primary);
  cursor: pointer;
}
.doc-history__more:hover {
  text-decoration: underline;
}
.doc-history__list {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 220px;
  overflow-y: auto;
}
.doc-history__item {
  display: flex;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.45rem 0;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  font-size: 0.8125rem;
}
.doc-history__item time {
  flex-shrink: 0;
  color: var(--iwiki-muted-fg);
}

.doc-editors-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  /* 编辑人过多时不再把弹窗撑爆，列表自身滚动 */
  max-height: min(52vh, 420px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.doc-editors-list__item {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.doc-editors-list__name {
  font-size: 0.9375rem;
  color: var(--iwiki-fg);
}
.doc-editors-list__tag {
  font-size: 0.6875rem;
  color: var(--iwiki-primary);
  background: var(--iwiki-primary-soft);
  padding: 0.125rem 0.375rem;
  border-radius: 999px;
}
.doc-readers-loading {
  padding: 2rem 0;
  text-align: center;
  color: var(--iwiki-muted-fg);
}
.doc-readers-empty {
  padding: 2rem 0;
  text-align: center;
  color: var(--iwiki-muted-fg);
}
.doc-readers-list {
  padding: 0.5rem 0;
}
.doc-readers-list__header {
  margin-bottom: 1rem;
  padding-bottom: 0.5rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.doc-readers-list__count {
  font-size: 1rem;
  font-weight: 500;
  color: var(--iwiki-fg);
}
.doc-readers-list__count .doc-readers-list__note {
  font-size: 0.75rem;
  font-weight: 400;
  color: var(--iwiki-muted-fg);
  margin-left: 0.25rem;
}
.doc-readers-list__subtitle {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
  margin-top: 0.25rem;
}
.doc-readers-list__items {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  /* 读者过多时限制显示高度，改为内部滚动（头部计数保持可见） */
  max-height: min(52vh, 420px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 0.25rem;
}
.doc-readers-list__item {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.5rem;
  border-radius: var(--iwiki-radius);
  transition: background-color var(--iwiki-duration) var(--iwiki-ease);
}
.doc-readers-list__item:hover {
  background: var(--iwiki-muted);
}
.doc-readers-list__avatar {
  flex-shrink: 0;
  width: 2rem;
  height: 2rem;
  border-radius: 50%;
  overflow: hidden;
  background: var(--iwiki-primary-soft);
  display: flex;
  align-items: center;
  justify-content: center;
}
.doc-readers-list__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.doc-readers-list__avatar-placeholder {
  color: var(--iwiki-primary);
  font-size: 0.75rem;
  font-weight: 500;
}
.doc-readers-list__info {
  flex: 1;
  min-width: 0;
}
.doc-readers-list__name {
  font-size: 0.875rem;
  color: var(--iwiki-fg);
  margin-bottom: 0.125rem;
}
.doc-readers-list__time {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
@media (max-width: 900px) {
  .doc-page__scroll { padding: 1.5rem 1.125rem 5rem; }
  .doc-article__title { font-size: 1.5rem; }
  .doc-article { min-width: 0; }
  /* 不要把整篇正文变成横向滚动容器：否则手机上一横向滑动，
     整篇文档跟着位移（表格/代码块已在各自容器内横滚）。
     之前这里是 overflow-x: auto，是"滑动不了/滑错方向"的直接原因。 */
  .doc-article__body-wrap { display: block; }
  .doc-article__toc { position: static; margin: 0 0 1rem; border-left: 0; border-bottom: 1px solid var(--iwiki-border-subtle); }
  /*
   * 小屏大纲改成「chip 横条」：原先这条写的是 `.doc-article__toc a`，
   * 但大纲项其实是 button（doc-article__toc-item），这条规则从来没有命中过——
   * 于是小屏上大纲是一整列竖向按钮（width:100%），把正文顶出第一屏。
   * 顺带把 toc-list 从纵向改成可换行的横向排列。
   */
  .doc-article__toc-list { display: flex; flex-wrap: wrap; gap: 0.3rem; }
  .doc-article__toc-item {
    width: auto;
    padding: 0.25rem 0.55rem;
    border: 1px solid var(--iwiki-border-subtle);
    border-radius: 999px;
  }
  .doc-article__toc-item--l2,
  .doc-article__toc-item--l3 { padding-left: 0.55rem; }
  .doc-article__body { overflow-x: visible; }
  /* 六个操作按钮（分享/可见性/收藏/置顶/网格/导出）放不下时换行，
     而不是把整页拖出横向滚动条 */
  .doc-article__fav { flex-wrap: wrap; }
}
@media (max-width: 640px) {
  .doc-page__scroll { padding: 1.25rem 0.875rem 4rem; }
  .doc-article__title { font-size: 1.375rem; }
  .doc-article__header { margin-bottom: 1.25rem; padding-bottom: 1rem; }
  /* 元信息在窄屏过长时换行更自然 */
  .doc-article__meta { gap: 0.375rem 0.5rem; }
}
</style>

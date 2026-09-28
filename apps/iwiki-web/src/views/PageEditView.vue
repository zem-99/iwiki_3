<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router';
import { useWikiUiStore } from '@/stores/wiki-ui';
import { usePageEditor } from '@/composables/wiki/usePageEditor';
import type { PageType } from '@/stores/wiki';
import CanvasEditor from '@/components/CanvasEditor.vue';
import DiagramEditor from '@/components/DiagramEditor.vue';
import TableEditor from '@/components/TableEditor.vue';
import SlidesEditor from '@/components/SlidesEditor.vue';
import ResumeEditor from '@/components/ResumeEditor.vue';
import PageTypeBadge from '@/components/PageTypeBadge.vue';
import { api } from '@/services/api';
import { removeLocalDraft } from '@/services/local-draft';
import { FONT_PREFS } from '@/services/font-pref';
import { SlButton, SlModal, SlMarkdownSplitEditor, SlMarkdownEditor, SlBlockEditor, SlSpinner } from '@sse/ui';
import UserMultiSelect from '@/components/UserMultiSelect.vue';
import TeamAccessSelect from '@/components/TeamAccessSelect.vue';
import CollabPresence from '@/components/CollabPresence.vue';
import CollabCursors from '@/components/CollabCursors.vue';
import CollabCursorsContentEditable from '@/components/CollabCursorsContentEditable.vue';

const router = useRouter();
const route = useRoute();
const ui = useWikiUiStore();

const {
  page,
  space,
  spaceId,
  pageId,
  isNew,
  isDraftNew,
  ready,
  hasDraft,
  hasLocalDraft,
  localDraftSavedAt,
  formatLocalDraftTime,
  draftSavedAt,
  formatDraftTime,
  published,
  canEdit,
  creatorId,
  wiki,
  editorMode,
  collabMode,
  pageType,
  pageConfig,
  baseRevNo,
  title,
  content,
  visibility,
  viewerMembers,
  editorMembers,
  pageTeams,
  savingMembers,
  saveMembers,
  savePermissions,
  refreshMembers,
  visibilityOptions,
  saveDraftNow,
  publish,
  discardNewDraft,
  goBack,
  goToReader,
  collabConnected,
  collabSynced,
  collabPeers,
  collabTick,
  setLocalCursor
} = usePageEditor();

/**
 * 文档级字体：只有文字型文档（富文档 / Markdown）选它有实际意义，
 * 表格、流程图、简历这些有自己的版式，不掺和。
 * 存进 pageConfig.font，随文档一起保存；为空表示「默认」（跟随个人主页的字体偏好）。
 */
const DOC_FONT_TYPES = ['doc', 'md'];
const supportsDocFont = computed(() => DOC_FONT_TYPES.includes(pageType.value));
/** 下拉里不含「默认」档——空字符串就是默认，避免出现两个「默认」 */
const docFontOptions = FONT_PREFS.filter((pref) => pref.value !== 'system');
const docFont = computed(() => (typeof pageConfig.value.font === 'string' ? pageConfig.value.font : ''));

function setDocFont(value: string) {
  const next = { ...pageConfig.value };
  if (value) next.font = value;
  else delete next.font;
  pageConfig.value = next;
}

/** 简历：直接导出排版好的 A4 矢量 PDF（与阅读端的导出是同一个入口） */
const resumePdfBusy = ref(false);
async function exportResume() {
  resumePdfBusy.value = true;
  try {
    const { exportResumePdf } = await import('@/services/resume-pdf');
    await exportResumePdf(pageConfig.value, title.value || '简历');
  } catch (e) {
    window.alert(e instanceof Error ? e.message : 'PDF 导出失败，请重试');
  } finally {
    resumePdfBusy.value = false;
  }
}

/** Markdown 分栏编辑器实例：用于把远端光标定位到源码 textarea */
const splitEditorRef = ref<{ getTextarea?: () => HTMLTextAreaElement | null } | null>(null);

/** 富文本编辑器暴露的协同光标 API（见 SlMarkdownEditor.vue defineExpose） */
interface RichEditorApi {
  getEditorElement: () => HTMLElement | null;
  isFocused: () => boolean;
  getMarkdownCaretRect: (mdOffset: number) => DOMRect | null;
  getSelectionMarkdownOffsets: () => { anchor: number; head: number } | null;
}
const richEditorRef = ref<RichEditorApi | null>(null);

/** 块级编辑器实例：暴露与 SlMarkdownEditor 相同的光标 API，供协同光标复用 */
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

/** 本地选择变化 → 广播自己的光标位置（Markdown 源码 / 富文本各自换算为 markdown 偏移） */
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

onMounted(() => document.addEventListener('selectionchange', onSelectionChange));
onBeforeUnmount(() => document.removeEventListener('selectionchange', onSelectionChange));

const showPermModal = ref(false);
const deleting = ref(false);
const savingDraft = ref(false);

async function openPermModal() {
  // 新建草稿尚未入库：权限仅编辑本地状态，发布时随创建一并落地
  if (!isDraftNew.value) await refreshMembers();
  showPermModal.value = true;
}

async function confirmPermModal() {
  // 弹窗里的可见性 / 可查看成员 / 可编辑成员 / 用户组四项一次落库，
  // 不用等下一次保存或发布（以前点「完成」只提交可编辑成员，其余三项刷新就丢）
  if (!isDraftNew.value) await savePermissions();
  showPermModal.value = false;
}

/**
 * 需求7：从阅读页「分享 → 指定成员」跳转而来（?perm=1）。
 * 文档载入后自动打开既有权限弹窗，并立即清掉 URL 参数（replace，不留历史记录，刷新不再重复弹出）。
 */
const permAutoOpened = ref(false);
watch(
  [() => route.query.perm, ready, () => Boolean(page.value)],
  async ([perm, editorReady, hasPage]) => {
    if (perm !== '1' || permAutoOpened.value || !editorReady || !hasPage) return;
    permAutoOpened.value = true;
    // undefined 的 query 值不会被序列化（vue-router stringifyQuery 直接跳过），等价于移除 perm
    void router.replace({ query: { ...route.query, perm: undefined } });
    await openPermModal();
  },
  { immediate: true }
);

async function onDiscardNewDraft() {
  if (!window.confirm('确认删除这篇未发布的草稿？删除后不可恢复。')) return;
  await discardNewDraft();
}

async function saveDraft() {
  // 新建草稿尚未入库：暂存只写本浏览器（自动保存），不请求服务端
  if (isDraftNew.value) {
    await saveDraftNow();
    draftSavedAt.value = localDraftSavedAt.value;
    return;
  }
  savingDraft.value = true;
  try {
    // 「暂存」= 云草稿：写服务端，跨设备可恢复（自动保存走的是本地草稿）
    await wiki.saveDraft(
      page.value?.id || pageId.value,
      title.value,
      content.value,
      visibility.value,
      viewerMembers.value.map((u) => u.id),
      pageTeams.value.map((t) => ({ teamId: t.teamId, role: t.role })),
      { pageType: pageType.value, pageConfig: pageConfig.value, baseRevNo: baseRevNo.value }
    );
    draftSavedAt.value = new Date().toISOString();
    hasDraft.value = true;
    // 已暂存到云端，本地草稿使命完成
    hasLocalDraft.value = false;
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '暂存失败');
  } finally {
    savingDraft.value = false;
  }
}

async function deletePage() {
  if (!page.value) return;
  const name = page.value.title || '未命名文档';
  if (!window.confirm(`确认将「${name}」及其子文档移入回收站？可在个人主页的「回收站」中恢复。`)) return;
  deleting.value = true;
  try {
    const spId = spaceId.value || page.value.spaceId;
    await wiki.deletePage(page.value.id);
    router.push({ name: 'space', params: { spaceId: spId } });
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '删除失败');
  } finally {
    deleting.value = false;
  }
}

/** 新建文档但未输入实质内容就离开时，自动清理；有内容则保留草稿 */
async function discardEmptyPage() {
  if (!isNew.value) return false;
  const hasContent = (content.value || '').trim() !== '' ||
    !['doc', 'md'].includes(pageType.value) || Object.keys(pageConfig.value).length > 0;
  const titleChanged = (title.value || '').trim() !== '' &&
    title.value.trim() !== '未命名文档' &&
    title.value.trim() !== '未命名页面';

  // 全新本地草稿（pageId='new'）：不涉及数据库，仅在「确实空白」时清理本浏览器草稿
  if (isDraftNew.value) {
    if (!hasContent && !titleChanged) {
      removeLocalDraft('new', wiki.currentUser.id);
    }
    return true;
  }

  if (!page.value) return false;
  // 本地草稿也算「有内容」：有本地草稿说明用户真的输入过，不能静默删除
  if (!hasContent && !titleChanged && !hasDraft.value && !hasLocalDraft.value && !published.value) {
    try {
      await wiki.deletePage(page.value.id);
      return true;
    } catch { /* ignore */ }
  }
  return false;
}

async function goBackOrDeleteEmpty() {
  await discardEmptyPage();
  goBack();
}

// 浏览器回退/路由离开时也自动清理空文档
onBeforeRouteLeave(async (_to, _from, next) => {
  await discardEmptyPage();
  next();
});

async function uploadImage(file: File, onProgress?: (percent: number) => void) {
  return api.uploadImage(file, onProgress);
}

async function uploadFile(file: File, onProgress?: (percent: number) => void) {
  return api.uploadFile(file, onProgress);
}
</script>

<template>
  <div v-if="(page || isDraftNew) && canEdit" class="doc-edit iwiki-animate-in">
    <header class="doc-edit__top">
      <div class="doc-edit__top-left">
        <button type="button" class="doc-edit__back" @click="goBackOrDeleteEmpty">← 返回</button>
        <span v-if="space" class="doc-edit__space">{{ space.name }}</span>
        <span v-if="published" class="doc-edit__tag doc-edit__tag--ok">已发布</span>
        <span v-else-if="hasDraft" class="doc-edit__tag">已暂存 {{ formatDraftTime(draftSavedAt) }}</span>
        <span v-else-if="hasLocalDraft" class="doc-edit__tag" title="自动保存在本浏览器，点「暂存」可同步到云端">
          本地草稿 {{ formatLocalDraftTime(localDraftSavedAt ?? '') }}
        </span>
        <span v-else-if="isNew" class="doc-edit__tag doc-edit__tag--new">未发布</span>
        <CollabPresence
          v-if="canEdit && collabMode !== 'normal' && !isDraftNew"
          :connected="collabConnected"
          :synced="collabSynced"
          :peers="collabPeers"
        />
      </div>
      <div class="doc-edit__actions">
        <!-- 类型与协作方式在创建时已确定，不再占用顶栏；需要时看标题区徽标 -->
        <PageTypeBadge v-if="pageType !== 'doc'" :type="pageType" />
        <SlButton variant="secondary" size="sm" @click="openPermModal">
          权限 · {{ wiki.visibilityLabel(visibility) }}
        </SlButton>
        <SlButton variant="secondary" size="sm" :loading="savingDraft" @click="saveDraft">暂存</SlButton>
        <SlButton size="sm" @click="publish">发布</SlButton>
        <details class="doc-edit__more">
          <summary>⋯ 更多</summary>
          <div class="doc-edit__more-menu">
            <button v-if="pageType === 'resume'" type="button" :disabled="resumePdfBusy" @click="exportResume">
              {{ resumePdfBusy ? '正在生成 PDF…' : '导出 A4 PDF' }}
            </button>
            <button v-if="isDraftNew" type="button" @click="onDiscardNewDraft">删除草稿</button>
            <button v-else-if="!isNew" type="button" class="doc-edit__more-danger" :disabled="deleting" @click="deletePage">
              {{ deleting ? '删除中…' : '删除文档' }}
            </button>
          </div>
        </details>
      </div>
    </header>

    <div class="doc-edit__paper" :data-doc-font="supportsDocFont ? docFont || undefined : undefined">
      <div class="doc-edit__paper-head">
        <input
          v-model="title"
          class="doc-edit__title"
          placeholder="无标题文档"
          autofocus
        />
        <label v-if="supportsDocFont" class="doc-edit__font">
          <span class="doc-edit__font-label">字体</span>
          <select :value="docFont" aria-label="文档字体" @change="setDocFont(($event.target as HTMLSelectElement).value)">
            <option value="">默认</option>
            <option v-for="pref in docFontOptions" :key="pref.value" :value="pref.value">{{ pref.label }}</option>
          </select>
        </label>
      </div>

      <div class="doc-edit__editor">
        <template v-if="ready">
          <SlMarkdownSplitEditor
            v-if="pageType === 'md' || (pageType === 'doc' && editorMode === 'markdown')"
            ref="splitEditorRef"
            v-model="content"
            :upload-image="uploadImage"
            :upload-file="uploadFile"
            placeholder="输入 Markdown… 支持 # 标题、表格、```mermaid 流程图"
          />
          <!-- 灰度：新建富文档与 editorMode=block 的文档使用块级编辑器 -->
          <SlBlockEditor
            v-else-if="pageType === 'doc' && (editorMode === 'block' || isNew)"
            ref="blockEditorRef"
            v-model="content"
            :doc-json="(pageConfig.doc as Record<string, unknown> | undefined) ?? null"
            placeholder="开始输入，或粘贴 Markdown…"
            :upload-image="uploadImage"
            @update:doc-json="pageConfig = { ...pageConfig, doc: $event }"
          />
          <!-- 存量富文档 fallback：继续使用旧编辑器，避免一次性切换 -->
          <SlMarkdownEditor
            v-else-if="pageType === 'doc'"
            ref="richEditorRef"
            v-model="content"
            :upload-image="uploadImage"
            :upload-file="uploadFile"
            placeholder="开始输入，或粘贴 Markdown…"
          />
          <CanvasEditor v-else-if="pageType === 'canvas'" v-model="pageConfig" />
          <DiagramEditor v-else-if="pageType === 'diagram'" v-model="pageConfig" v-model:content="content" />
          <TableEditor v-else-if="pageType === 'table'" v-model="pageConfig" v-model:content="content" />
          <SlidesEditor v-else-if="pageType === 'slides'" v-model="pageConfig" v-model:content="content" />
          <ResumeEditor v-else-if="pageType === 'resume'" v-model="pageConfig" />
          <SlMarkdownEditor
            v-else
            ref="richEditorRef"
            v-model="content"
            :upload-image="uploadImage"
            :upload-file="uploadFile"
            placeholder="开始输入，或粘贴 Markdown…"
          />
          <CollabCursors
            v-if="collabConnected && editorMode === 'markdown'"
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
        <div v-else class="doc-edit__editor-loading" aria-live="polite">
          <SlSpinner size="sm" />
          <span>正在载入正文…</span>
        </div>
      </div>
    </div>

    <SlModal v-model="showPermModal" title="文档权限" width="480px">
      <div class="doc-edit__perm-body">
        <div class="doc-edit__perm-group">
          <h3 class="doc-edit__perm-label">可见性</h3>
          <div class="doc-edit__perm-row">
            <label v-for="opt in visibilityOptions" :key="opt" class="doc-edit__radio">
              <input v-model="visibility" type="radio" :value="opt" />
              {{ wiki.visibilityLabel(opt) }}
            </label>
          </div>
          <UserMultiSelect
            v-if="visibility !== 'public'"
            v-model="viewerMembers"
            label="可查看成员"
            placeholder="搜索用户名，添加可查看的成员…"
          />
        </div>
        <div class="doc-edit__perm-group">
          <h3 class="doc-edit__perm-label">可编辑成员</h3>
          <p class="doc-edit__perm-hint">当前 {{ editorMembers.length }} 人可编辑</p>
          <UserMultiSelect
            v-model="editorMembers"
            :locked-ids="[creatorId]"
            placeholder="搜索用户名，添加可编辑的成员…"
          />
        </div>
        <div class="doc-edit__perm-group">
          <h3 class="doc-edit__perm-label">用户组批量授权</h3>
          <p class="doc-edit__perm-hint">
            整组授权：组成员动态生效，后续新入组成员也会自动获得对应权限
          </p>
          <TeamAccessSelect v-model="pageTeams" />
        </div>
      </div>
      <template #footer>
        <SlButton size="sm" :loading="savingMembers" @click="confirmPermModal">完成</SlButton>
      </template>
    </SlModal>
  </div>
  <div v-else-if="page" class="doc-edit__denied">
    <div class="doc-edit__denied-inner">
      <h2>无编辑权限</h2>
      <p>您没有权限编辑此文档，请联系文档所有者或管理员获取权限。</p>
      <SlButton size="sm" @click="goToReader">查看文档</SlButton>
    </div>
  </div>
  <div v-else class="doc-edit__not-found">
    <div class="doc-edit__not-found-inner">
      <h2>文档不存在</h2>
      <p>您访问的文档不存在，请检查文档ID或返回首页。</p>
      <SlButton size="sm" @click="router.push('/')">返回首页</SlButton>
    </div>
  </div>
</template>

<style scoped>
.doc-edit {
  display: flex;
  flex-direction: column;
  /* 顶栏与编辑器同处一列，需扣掉顶栏高度，否则页面比视口高一个 header，
     手机上会出现「外层页面滚动 + 内层编辑区滚动」的双滚动 */
  height: calc(100vh - var(--iwiki-header-h, 3.25rem));
  height: calc(100dvh - var(--iwiki-header-h, 3.25rem));
}

.doc-edit__top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 16px;
  border-bottom: 1px solid var(--sl-color-gray-200);
  background: var(--sl-color-bg);
}

.doc-edit__top-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.doc-edit__back {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px 8px;
  border: none;
  background: none;
  color: var(--sl-color-text);
  font-size: 14px;
  cursor: pointer;
  border-radius: 4px;
}

.doc-edit__back:hover {
  background: var(--sl-color-gray-100);
}

.doc-edit__space {
  color: var(--sl-color-text-secondary);
  font-size: 14px;
}

.doc-edit__tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 500;
  background: var(--sl-color-gray-100);
  color: var(--sl-color-text-secondary);
}

.doc-edit__tag--ok {
  background: var(--sl-color-green-100);
  color: var(--sl-color-green-700);
}

.doc-edit__tag--new {
  background: var(--sl-color-blue-100);
  color: var(--sl-color-blue-700);
}

.doc-edit__mode {
  display: inline-flex;
  align-items: center;
  padding: 4px 8px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 500;
  background: var(--sl-color-gray-100);
  color: var(--sl-color-text-secondary);
}

.doc-edit__mode--md {
  background: var(--sl-color-purple-100);
  color: var(--sl-color-purple-700);
}

.doc-edit__paper {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--sl-color-bg);
}

.doc-edit__paper-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px;
  border-bottom: 1px solid var(--sl-color-gray-200);
}

/* 文档字体：标题右侧的小下拉，只对文字型文档出现 */
.doc-edit__font {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
  white-space: nowrap;
}
.doc-edit__font select {
  padding: 6px 8px;
  border: 1px solid var(--sl-color-gray-300);
  border-radius: 6px;
  background: #fff;
  color: var(--iwiki-fg);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}

.doc-edit__title {
  width: 100%;
  padding: 8px 12px;
  border: 1px solid var(--sl-color-gray-300);
  border-radius: 4px;
  font-family: var(--iwiki-font-display);
  font-style: italic;
  font-synthesis: style;
  font-size: 18px;
  font-weight: 700;
  background: var(--sl-color-bg);
  color: var(--sl-color-text);
}

.doc-edit__title:focus {
  outline: none;
  border-color: var(--sl-color-primary);
  box-shadow: 0 0 0 2px var(--sl-color-primary-20);
}

.doc-edit__more {
  position: relative;
}

.doc-edit__more summary {
  list-style: none;
  cursor: pointer;
  padding: 0.4rem 0.55rem;
  border: 1px solid var(--sl-color-gray-300);
  border-radius: 4px;
  color: var(--sl-color-text-secondary);
  font-size: 0.8125rem;
}

.doc-edit__more summary::-webkit-details-marker { display: none; }
.doc-edit__more-menu {
  position: absolute;
  z-index: 10;
  right: 0;
  top: calc(100% + 0.35rem);
  min-width: 8rem;
  padding: 0.25rem;
  border: 1px solid var(--sl-color-gray-200);
  border-radius: 6px;
  background: var(--sl-color-bg);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
}
.doc-edit__more-menu button {
  display: block;
  width: 100%;
  border: 0;
  background: transparent;
  padding: 0.45rem 0.55rem;
  text-align: left;
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}
.doc-edit__more-menu button:hover { background: var(--sl-color-gray-100); }
.doc-edit__more-danger { color: var(--sl-color-red-700); }

.doc-edit__templates {
  margin-top: 16px;
}

.doc-edit__templates-label {
  font-size: 12px;
  color: var(--sl-color-text-secondary);
  margin-bottom: 8px;
}

.doc-edit__templates-team-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 16px;
}

.doc-edit__templates-label--team {
  margin: 0 0 8px;
}

.doc-edit__templates-manage {
  border: 0;
  background: transparent;
  color: var(--sl-color-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.doc-edit__templates-hint {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--sl-color-text-secondary);
}

.doc-edit__templates-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 12px;
}

.doc-edit__templates-item {
  display: flex;
  align-items: center;
  padding: 12px;
  border: 1px solid var(--sl-color-gray-300);
  border-radius: 8px;
  background: var(--sl-color-bg);
  cursor: pointer;
  transition: all 0.2s;
}

.doc-edit__templates-item:hover {
  border-color: var(--sl-color-primary);
  box-shadow: 0 2px 8px var(--sl-color-primary-10);
}

.doc-edit__templates-item--team {
  border-style: dashed;
}

.doc-edit__templates-info {
  flex: 1;
}

.doc-edit__templates-name {
  font-weight: 500;
  color: var(--sl-color-text);
  margin-bottom: 4px;
}

.doc-edit__templates-desc {
  font-size: 12px;
  color: var(--sl-color-text-secondary);
}

/* 编辑器区域：自身即 flex 列容器，子组件（富文本 / Markdown 分栏）撑满可用空间。
   注意：Markdown 的左右分栏由 SlMarkdownSplitEditor 内部实现，
   这里不要再加 grid 分列，否则单个子组件只会占左半栏。 */
.doc-edit__editor {
  flex: 1;
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.doc-edit__editor > * {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
}

.doc-edit__type-placeholder {
  display: grid;
  place-content: center;
  gap: .5rem;
  flex: 1;
  min-height: 18rem;
  padding: 2rem;
  text-align: center;
  color: var(--sl-color-text-secondary);
}
.doc-edit__type-placeholder strong { color: var(--sl-color-text); }
.doc-edit__type-placeholder p { max-width: 32rem; margin: 0; font-size: .8125rem; line-height: 1.6; }

.doc-edit__editor-loading {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  font-size: 0.875rem;
  color: var(--sl-color-text-secondary);
}

.doc-edit__denied,
.doc-edit__not-found {
  display: flex;
  align-items: center;
  justify-content: center;
  /* 顶栏与编辑器同处一列，需扣掉顶栏高度，否则页面比视口高一个 header，
     手机上会出现「外层页面滚动 + 内层编辑区滚动」的双滚动 */
  height: calc(100vh - var(--iwiki-header-h, 3.25rem));
  height: calc(100dvh - var(--iwiki-header-h, 3.25rem));
  background: var(--sl-color-bg);
}

.doc-edit__denied-inner,
.doc-edit__not-found-inner {
  text-align: center;
  max-width: 400px;
  padding: 32px;
}

.doc-edit__denied h2,
.doc-edit__not-found h2 {
  font-size: 24px;
  font-weight: 500;
  color: var(--sl-color-text);
  margin-bottom: 16px;
}

.doc-edit__denied p,
.doc-edit__not-found p {
  font-size: 14px;
  color: var(--sl-color-text-secondary);
  margin-bottom: 24px;
}

.doc-edit__perm-body {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.doc-edit__perm-group {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.doc-edit__perm-label {
  font-size: 14px;
  font-weight: 500;
  color: var(--sl-color-text);
}

.doc-edit__perm-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.doc-edit__radio {
  display: flex;
  align-items: center;
  padding: 8px 12px;
  border: 1px solid var(--sl-color-gray-300);
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.2s;
}

.doc-edit__radio:hover {
  background: var(--sl-color-gray-100);
}

.doc-edit__radio input {
  margin-right: 8px;
}

.doc-edit__perm-hint {
  font-size: 12px;
  color: var(--sl-color-text-secondary);
}

/* 操作区：允许换行收缩，窄屏下按钮不再被挤出视口（否则「AI 问答」等入口点不到） */
.doc-edit__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 0.5rem;
  min-width: 0;
}

@media (max-width: 640px) {
  .doc-edit__top {
    flex-wrap: wrap;
    gap: 0.5rem;
    padding: 10px 12px;
  }
  .doc-edit__space {
    display: none;
  }
  .doc-edit__mode {
    display: none;
  }
  .doc-edit__paper-head {
    padding: 12px;
  }
  .doc-edit__title {
    font-size: 16px;
  }
}
</style>
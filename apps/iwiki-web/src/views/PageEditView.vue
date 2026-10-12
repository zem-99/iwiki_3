<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router';
import { usePageEditor } from '@/composables/wiki/usePageEditor';
import PageEditorSurface from '@/components/PageEditorSurface.vue';
import PageTypeBadge from '@/components/PageTypeBadge.vue';
import DocMembersPanel from '@/components/DocMembersPanel.vue';
import UserMultiSelect from '@/components/UserMultiSelect.vue';
import TeamAccessSelect from '@/components/TeamAccessSelect.vue';
import { SlButton, SlModal } from '@sse/ui';
import { removeLocalDraft } from '@/services/local-draft';
import { isPersonalSpace } from '@/composables/wiki/permission';
import { useWikiUiStore } from '@/stores/wiki-ui';
import { loadCourseContext } from '@/composables/course-resources/course-context-cache';

const router = useRouter();
const route = useRoute();
const courseContextReady = ref(false), courseContextFailed = ref(false), managedCourse = ref(false);
let courseContextGeneration = 0;
watch([() => route.params.spaceId, () => route.params.pageId], async ([spaceId, pageId]) => {
  const generation = ++courseContextGeneration;
  courseContextReady.value = false; courseContextFailed.value = false; managedCourse.value = false;
  if (pageId === 'new') { courseContextReady.value = true; return; }
  try {
    const context = await loadCourseContext(String(spaceId), String(pageId));
    if (generation !== courseContextGeneration) return;
    managedCourse.value = context.kind === 'course';
    if (managedCourse.value) await router.replace({ name: 'page', params: { spaceId, pageId }, query: context.canMaintain ? { courseMaintain: '1' } : {} });
  } catch { if (generation === courseContextGeneration) courseContextFailed.value = true; }
  finally { if (generation === courseContextGeneration) courseContextReady.value = true; }
}, { immediate: true });
onBeforeUnmount(() => { courseContextGeneration++; });

const editor = usePageEditor();
const {
  wiki,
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
  draftBaseStale,
  formatLocalDraftTime,
  draftSavedAt,
  formatDraftTime,
  published,
  canEdit,
  title,
  content,
  pageType,
  pageConfig,
  visibility,
  allowAllEdit,
  visibilityOptions,
  viewerMembers,
  editorMembers,
  pageTeams,
  savingMembers,
  saveMembers,
  savePermissions,
  refreshMembers,
  creatorId,
  baseRevNo,
  saveDraftNow,
  publish,
  discardNewDraft,
  goBack,
  goToReader,
} = editor;

/** 个人空间文档：只有我可编辑查看，不显示协作类入口 */
const isPersonalDoc = computed(() => (space.value ? isPersonalSpace(space.value) : false));

/* ---- 权限四档（团队空间文档可见） ---- */
const PERM_TIERS: { key: string; label: string }[] = [
  { key: 'private', label: '私密' },
  { key: 'public-view', label: '所有人可查看' },
  { key: 'public-edit', label: '所有人可编辑' },
  { key: 'restricted', label: '指定人可编辑' },
];
const permTier = computed(() => {
  if (visibility.value === 'public') return allowAllEdit.value ? 'public-edit' : 'public-view';
  return visibility.value;
});
/**
 * 发布前清洗：剔除「上传未完成」的半成品块
 * （嵌入块缺 fileId/srcFileId、图片缺 src）—— 这类节点进正文后表现为刷新空白。
 */
function stripIncompleteEmbeds(doc: Record<string, unknown> | null | undefined) {
  let removed = 0;
  const isIncomplete = (node: Record<string, unknown> | null | undefined) => {
    if (!node || typeof node !== 'object') return false;
    const attrs = (node.attrs ?? {}) as Record<string, unknown>;
    if (node.type === 'richEmbed') return !attrs.fileId && !attrs.srcFileId;
    if (node.type === 'image') return !attrs.src;
    return false;
  };
  const walk = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return node;
    const copy = { ...(node as Record<string, unknown>) };
    const children = copy.content;
    if (Array.isArray(children)) {
      const kept: unknown[] = [];
      for (const child of children) {
        if (isIncomplete(child as Record<string, unknown>)) {
          removed += 1;
          continue;
        }
        kept.push(walk(child));
      }
      copy.content = kept;
    }
    return copy;
  };
  return { doc: walk(doc) as Record<string, unknown> | null | undefined, removed };
}

/** 发布：先清洗半成品块，再走原有发布流程 */
function onPublish() {
  const cleaned = stripIncompleteEmbeds(pageConfig.value.doc as Record<string, unknown> | null | undefined);
  if (cleaned.removed > 0) {
    const ok = window.confirm(
      `检测到 ${cleaned.removed} 个未完成的上传（内容不完整，会导致查看页空白），发布前会自动移除它们。是否继续？`
    );
    if (!ok) return;
    pageConfig.value = { ...pageConfig.value, doc: cleaned.doc ?? undefined };
  }
  void publish();
}

function applyPermTier(key: string) {
  if (key === 'public-view') {
    visibility.value = 'public';
    allowAllEdit.value = false;
  } else if (key === 'public-edit') {
    visibility.value = 'public';
    allowAllEdit.value = true;
  } else {
    visibility.value = key as 'private' | 'restricted';
    allowAllEdit.value = false;
  }
}

const showPermModal = ref(false);
const membersPanelOpen = ref(false);
const savingDraft = ref(false);
const deleting = ref(false);

async function openPermModal() {
  // 新建草稿尚未入库：权限仅编辑本地状态，发布时随创建一并落地
  if (!isDraftNew.value) await refreshMembers();
  showPermModal.value = true;
}

async function confirmPermModal() {
  // 弹窗里的可见性 / 可查看成员 / 可编辑成员 / 用户组 / 所有人可编辑一次落库，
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
    void router.replace({ query: { ...route.query, perm: undefined } });
    await openPermModal();
  },
  { immediate: true }
);

const ui = useWikiUiStore();
/* 演示文稿需要整幅宽度：进入编辑页自动收起左侧目录栏，离开时还原 */
watch(
  pageType,
  (type) => {
    if (type === 'slides') ui.collapseTreeForWideView();
    else ui.restoreTreeAfterWideView();
  },
  { immediate: true }
);

/* ---- 简历：导出排版好的 A4 矢量 PDF ---- */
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

/** 暂存：新建草稿只写本浏览器；已入库文档写云端草稿 */
async function saveDraft() {
  if (isDraftNew.value) {
    await saveDraftNow();
    draftSavedAt.value = localDraftSavedAt.value;
    return;
  }
  savingDraft.value = true;
  try {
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
    hasLocalDraft.value = false;
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '暂存失败');
  } finally {
    savingDraft.value = false;
  }
}

async function onDiscardNewDraft() {
  if (!window.confirm('确认删除这篇未发布的草稿？删除后不可恢复。')) return;
  await discardNewDraft();
}

async function deletePage() {
  if (!page.value) return;
  const name = page.value.title || '未命名文档';
  if (!window.confirm(`确认将「${name}」及其子文档移入回收站？可在个人主页的「回收站」中恢复。`)) return;
  deleting.value = true;
  try {
    const spId = spaceId.value || page.value.spaceId;
    await wiki.deletePage(page.value.id);
    await router.push({ name: 'space', params: { spaceId: spId } });
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '删除失败');
  } finally {
    deleting.value = false;
  }
}

/** 新建文档但未输入实质内容就离开时，自动清理；有内容则保留草稿 */
async function discardEmptyPage() {
  if (!isNew.value) return false;
  const hasContent =
    (content.value || '').trim() !== '' ||
    !['doc', 'md'].includes(pageType.value) ||
    Object.keys(pageConfig.value).length > 0;
  const titleChanged =
    (title.value || '').trim() !== '' &&
    title.value.trim() !== '未命名文档' &&
    title.value.trim() !== '未命名页面';

  if (isDraftNew.value) {
    if (!hasContent && !titleChanged) removeLocalDraft('new', wiki.currentUser.id);
    return true;
  }
  if (!page.value) return false;
  if (!hasContent && !titleChanged && !hasDraft.value && !hasLocalDraft.value && !published.value) {
    try {
      await wiki.deletePage(page.value.id);
      return true;
    } catch {
      /* ignore */
    }
  }
  return false;
}

// 离开编辑页时把目录栏还原回进入前的状态
onBeforeUnmount(() => ui.restoreTreeAfterWideView());

async function goBackOrDeleteEmpty() {
  await discardEmptyPage();
  goBack();
}

// 浏览器回退/路由离开时也自动清理空文档
onBeforeRouteLeave(async (_to, _from, next) => {
  await discardEmptyPage();
  next();
});
</script>

<template>
  <div v-if="!courseContextReady" class="doc-edit__not-found" role="status">正在确认文档编辑方式…</div>
  <div v-else-if="courseContextFailed" class="doc-edit__not-found" role="alert">文档编辑方式加载失败，请刷新重试。</div>
  <div v-else-if="managedCourse" class="doc-edit__not-found" role="status">课程索引由登记生成，请使用课程维护入口。</div>
  <div
    v-else-if="(page || isDraftNew) && canEdit"
    class="doc-edit iwiki-animate-in"
    :class="{ 'doc-edit--slides': pageType === 'slides' }"
  >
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
        <span
          v-if="draftBaseStale"
          class="doc-edit__tag doc-edit__tag--warn"
          title="这份草稿来自旧版本（或没记录基线）。发布时会与线上最新内容逐处核对差异，确认后再提交；也可以先返回阅读页看看线上版本。"
        >
          草稿基线待核对
        </span>
      </div>
      <div class="doc-edit__actions">
        <PageTypeBadge v-if="pageType !== 'doc'" :type="pageType" />
        <SlButton v-if="!isPersonalDoc" variant="secondary" size="sm" class="doc-edit__desktop-action" @click="openPermModal">
          权限 · {{ wiki.visibilityLabel(visibility) }}
        </SlButton>
        <SlButton v-if="!isPersonalDoc" variant="secondary" size="sm" class="doc-edit__desktop-action" @click="membersPanelOpen = true">成员</SlButton>
        <SlButton variant="secondary" size="sm" :loading="savingDraft" @click="saveDraft">暂存</SlButton>
        <SlButton size="sm" :disabled="!ready" @click="onPublish">发布</SlButton>
        <details class="doc-edit__more">
          <summary>⋯ 更多</summary>
          <div class="doc-edit__more-menu">
            <button v-if="!isPersonalDoc" type="button" class="doc-edit__more-mobile-only" @click="openPermModal">
              权限 · {{ wiki.visibilityLabel(visibility) }}
            </button>
            <button v-if="!isPersonalDoc && !isDraftNew" type="button" class="doc-edit__more-mobile-only" @click="membersPanelOpen = true">
              成员
            </button>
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

    <div class="doc-edit__paper">
      <!-- 编辑器初始化（Tiptap 扩展注册等）需要一点时间，先给骨架，避免"白屏顿一下" -->
      <div v-if="!editor.ready.value" class="doc-edit__skeleton" aria-busy="true" aria-label="编辑器加载中">
        <span class="doc-edit__skeleton-line" style="width: 46%" />
        <span class="doc-edit__skeleton-line" style="width: 92%" />
        <span class="doc-edit__skeleton-line" style="width: 78%" />
        <span class="doc-edit__skeleton-line" style="width: 86%" />
        <span class="doc-edit__skeleton-line" style="width: 34%" />
      </div>
      <PageEditorSurface v-else :editor="editor" />
    </div>

    <SlModal v-model="showPermModal" title="文档权限" width="480px">
      <div class="doc-edit__perm-body">
        <div class="doc-edit__perm-group">
          <h3 class="doc-edit__perm-label">可见性</h3>
          <div class="doc-edit__perm-row">
            <label v-for="opt in PERM_TIERS" :key="opt.key" class="doc-edit__radio">
              <input type="radio" name="edit-perm" :checked="permTier === opt.key" @change="applyPermTier(opt.key)" />
              <span>{{ opt.label }}</span>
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

    <DocMembersPanel
      v-if="!isDraftNew"
      :page-id="pageId"
      :open="membersPanelOpen"
      @update:open="membersPanelOpen = $event"
      @close="membersPanelOpen = false"
    />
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
      <SlButton size="sm" @click="goBack">返回</SlButton>
    </div>
  </div>
</template>

<style scoped>
.doc-edit {
  display: flex;
  flex-direction: column;
  min-height: calc(100vh - var(--iwiki-header-h, 3.25rem));
  min-height: calc(100dvh - var(--iwiki-header-h, 3.25rem));
  background: var(--iwiki-card, #fff);
}
.doc-edit__top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.5rem;
  padding: 10px 16px;
  border-bottom: 1px solid var(--iwiki-border-subtle, #eef0f3);
  background: var(--iwiki-card, #fff);
  flex-wrap: wrap;
}
.doc-edit__top-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.doc-edit__back {
  display: inline-flex;
  align-items: center;
  padding: 4px 8px;
  border: none;
  background: none;
  color: var(--iwiki-fg, #111827);
  font: inherit;
  font-size: 14px;
  cursor: pointer;
  border-radius: 4px;
}
.doc-edit__back:hover { background: var(--iwiki-muted, #f3f4f6); }
.doc-edit__space { color: var(--iwiki-muted-fg, #6b7280); font-size: 14px; }
.doc-edit__tag {
  padding: 0 0.4rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 999px;
  font-size: 0.6875rem;
  line-height: 1.6;
  color: var(--iwiki-muted-fg, #6b7280);
}
.doc-edit__tag--ok { color: #16a34a; border-color: #86efac; }
.doc-edit__tag--new { color: #b45309; border-color: #fcd34d; }
/* 草稿基线可疑（未知/落后）：提醒发布前核对，避免静默覆盖线上版本 */
.doc-edit__tag--warn { color: #b45309; border-color: #fcd34d; background: #fffbeb; }
.doc-edit__actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
  min-width: 0;
}
.doc-edit__more { position: relative; }
.doc-edit__more > summary {
  list-style: none;
  cursor: pointer;
  padding: 0.25rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 8px;
  font-size: 0.8125rem;
}
.doc-edit__more > summary::-webkit-details-marker { display: none; }
.doc-edit__more-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 4px);
  z-index: 20;
  min-width: 140px;
  padding: 0.25rem;
  background: var(--iwiki-card, #fff);
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgb(15 23 42 / 12%);
}
.doc-edit__more-menu button {
  display: block;
  width: 100%;
  padding: 0.4rem 0.5rem;
  border: none;
  background: none;
  text-align: left;
  font: inherit;
  font-size: 0.8125rem;
  border-radius: 6px;
  cursor: pointer;
}
.doc-edit__more-menu button:hover { background: var(--iwiki-muted, #f3f4f6); }
.doc-edit__more-danger { color: var(--iwiki-danger, #f54a45); }
/* 演示文稿需要整幅舞台：窄栏会把画布压得过小 */
.doc-edit--slides /* 编辑器就绪前的骨架屏 */
.doc-edit__skeleton {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  padding: 1.5rem 0.25rem;
}
.doc-edit__skeleton-line {
  display: block;
  height: 0.85rem;
  border-radius: 6px;
  background: linear-gradient(90deg, var(--iwiki-muted, #f1f3f5) 25%, var(--iwiki-border-subtle, #e9ecef) 37%, var(--iwiki-muted, #f1f3f5) 63%);
  background-size: 400% 100%;
  animation: doc-edit-skeleton 1.2s ease-in-out infinite;
}
@keyframes doc-edit-skeleton {
  0% { background-position: 100% 50%; }
  100% { background-position: 0 50%; }
}

.doc-edit__paper {
  max-width: none;
  padding: 0;
}
.doc-edit--slides .doc-edit__paper > :deep(.page-editor) {
  min-height: max(520px, calc(100dvh - 8rem));
}
.doc-edit__paper {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: var(--iwiki-prose-width, 820px);
  margin: 0 auto;
  padding: 0.5rem 0 2rem;
  box-sizing: border-box;
}
.doc-edit__perm-body { display: flex; flex-direction: column; gap: 24px; }
.doc-edit__perm-group { display: flex; flex-direction: column; gap: 12px; }
.doc-edit__perm-label { font-size: 14px; font-weight: 500; color: var(--sl-color-text, #111827); }
.doc-edit__perm-row { display: flex; flex-direction: column; gap: 8px; }
.doc-edit__radio {
  display: flex;
  align-items: center;
  padding: 8px 12px;
  border: 1px solid var(--sl-color-gray-300, #d1d5db);
  border-radius: 4px;
  cursor: pointer;
}
.doc-edit__radio:hover { background: var(--sl-color-gray-100, #f3f4f6); }
.doc-edit__radio input { margin-right: 8px; }
.doc-edit__perm-hint { font-size: 12px; color: var(--iwiki-muted-fg, #6b7280); }
.doc-edit__denied,
.doc-edit__not-found {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: calc(100vh - var(--iwiki-header-h, 3.25rem));
  min-height: calc(100dvh - var(--iwiki-header-h, 3.25rem));
}
.doc-edit__denied-inner,
.doc-edit__not-found-inner { text-align: center; }

@media(max-width:900px){
 .doc-edit__top{flex-wrap:nowrap;padding:6px 10px;gap:6px;min-height:56px}
 .doc-edit__top-left{flex:1;gap:6px;overflow:hidden}.doc-edit__space{display:none}
 .doc-edit__tag{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100px}.doc-edit__tag--warn{max-width:54px;flex-shrink:1}
 .doc-edit__actions{flex:none;flex-wrap:nowrap;gap:5px}.doc-edit__actions :deep(.page-type-badge){display:none}
 .doc-edit__back{min-height:44px;padding:0 4px;white-space:nowrap;font-size:13px}
 .doc-edit__actions :deep(.sl-btn){min-height:44px;padding-left:10px;padding-right:10px}
 .doc-edit__more > summary{min-height:44px;display:flex;align-items:center;box-sizing:border-box;white-space:nowrap;padding:0 8px;font-size:12px}
 .doc-edit__more-menu{min-width:200px;max-width:calc(100vw - 24px);max-height:65dvh;overflow:auto}
 .doc-edit__more-menu button{min-height:44px;font-size:14px}.doc-edit__paper{padding:0 0 20px}
}
@media(max-width:380px){.doc-edit__tag{max-width:62px}.doc-edit__top{padding-inline:6px}.doc-edit__actions{gap:4px}}
/* ---- 移动端顶栏收纳：主操作只留 暂存+发布+⋯，权限/成员收进 ⋯ 菜单 ---- */
.doc-edit__more-mobile-only { display: none; }
/* 权限/成员按钮：≤900px 从顶栏隐藏（SlButton 的 class 落在根 button 元素上） */
.doc-edit__desktop-action { display: inline-flex; }
@media (max-width: 900px) {
  .doc-edit__desktop-action { display: none; }
  .doc-edit__top { padding: 8px 10px; }
  .doc-edit__space { display: none; }
}
@media (max-width: 640px) {
  .doc-edit__more-mobile-only { display: block; }
  .doc-edit__top-left { gap: 8px; }
}

</style>

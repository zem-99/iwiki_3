<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import ResourceNotFound from '@/components/ResourceNotFound.vue';
import WikiTreeContextMenu from '@/components/WikiTreeContextMenu.vue';
import { useStartNewDocument } from '@/composables/wiki/useStartNewDocument';
import SpaceDocumentList from '@/components/SpaceDocumentList.vue';
import SpaceQuotaDialog from '@/components/SpaceQuotaDialog.vue';
import { onCatalogChange } from '@/services/websocket-client';
import type { TreeContextMenuItem } from '@/composables/wiki/tree-context-types';
import type { CourseContext } from '@/types/course-resources';
import { loadCourseContext, peekCourseContext } from '@/composables/course-resources/course-context-cache';
import { isGrowthExperienceSpace } from '@/constants/growth-experience';

const route = useRoute();
const router = useRouter();
const wiki = useWikiStore();
const { startNewDocument } = useStartNewDocument();

const spaceId = computed(() => route.params.spaceId as string);
const space = computed(() => wiki.getSpace(spaceId.value));
const loading = ref(false);
const notFound = ref(false);
const courseContext = shallowRef<CourseContext | null>(null);
const contextLoading = ref(true);
const contextError = ref(false);
let contextGeneration = 0;
/**
 * 同一资料库的根空间 / 年级空间之间切换时，上一份上下文依然成立。
 *
 * 只按 `peekCourseContext(id)` 判断的话，没悬停过（触屏、键盘直达、或悬停时请求还在飞）
 * 就会瞬时把 courseContext 置空 → 下游 `courseLibraryId` 变 '' → 课程库状态被清空并重新
 * 发 3 个请求 → 年级页闪一次「正在加载课程资源…」。这里把「新空间仍属于当前资料库」
 * 也算命中，年级之间来回切不再触发任何重载。
 */
function contextCovers(context: CourseContext | null, id: string): boolean {
  const library = context?.library;
  return Boolean(library && (library.rootSpaceId === id || Object.values(library.gradeSpaceIds).includes(id)));
}
watch(spaceId, async id => {
  const generation = ++contextGeneration;
  // 命中缓存（含与左侧导航共享的结果）时同步上屏，不再显示“正在确认空间内容”
  const cached = peekCourseContext(id) ?? (contextCovers(courseContext.value, id) ? courseContext.value : null);
  courseContext.value = cached;
  contextLoading.value = !cached;
  contextError.value = false;
  try { const context = await loadCourseContext(id); if (generation === contextGeneration) courseContext.value = context; }
  catch { if (generation === contextGeneration) contextError.value = true; }
  finally { if (generation === contextGeneration) contextLoading.value = false; }
}, { immediate: true });
const isCourseLibrary = computed(() => courseContext.value?.kind === 'library' && Boolean(courseContext.value.library));

watch(
  space,
  (current) => {
    if (isGrowthExperienceSpace(current)) {
      void router.replace({ name: 'growth-experience', params: { spaceId: current!.id } });
    }
  },
  { immediate: true }
);

/** 空间配额弹窗（知识库页显式入口，权限足够时才显示按钮） */
const showQuotaDialog = ref(false);
function openQuotaDialog() {
  if (space.value && wiki.canManageSpace(space.value)) showQuotaDialog.value = true;
}

const childSpacesAll = computed(() =>
  wiki.getChildSpaces(spaceId.value).sort((a, b) => a.name.localeCompare(b.name, 'zh'))
);

const rootPagesAll = computed(() =>
  wiki
    .getChildPages(spaceId.value, null)
    .slice()
    .sort((a, b) => a.title.localeCompare(b.title, 'zh'))
);

const childSpaces = computed(() => childSpacesAll.value);

const hasEntries = computed(() => childSpacesAll.value.length > 0 || rootPagesAll.value.length > 0);

async function loadSpace() {
  loading.value = true;
  notFound.value = false;
  try {
    await wiki.ensureCatalog(spaceId.value, null);
    if (!wiki.getSpace(spaceId.value)) {
      notFound.value = true;
    }
  } finally {
    loading.value = false;
  }
}

watch(spaceId, loadSpace, { immediate: true });

/* ---- 自动刷新：其他人增删文档时实时刷新；列表含子空间文档，故不按 spaceId 过滤
   （广播全平台低频、服务端按权限过滤，收到即防抖强刷）；tab 切回时兜底刷新 ---- */
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
function refreshCatalog() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    if (spaceId.value) void wiki.ensureCatalog(spaceId.value, null, { force: true });
  }, 400);
}
function onVisibilityChange() {
  if (document.visibilityState === 'visible') refreshCatalog();
}
let unsubCatalog: (() => void) | null = null;
onMounted(() => {
  unsubCatalog = onCatalogChange(() => refreshCatalog());
  document.addEventListener('visibilitychange', onVisibilityChange);
});
onBeforeUnmount(() => {
  contextGeneration++;
  unsubCatalog?.();
  document.removeEventListener('visibilitychange', onVisibilityChange);
  if (refreshTimer) clearTimeout(refreshTimer);
});

function goSpaces() {
  router.push({ name: 'spaces' });
}

function openSpace(id: string) {
  const target = wiki.getSpace(id);
  router.push({
    name: isGrowthExperienceSpace(target) ? 'growth-experience' : 'space',
    params: { spaceId: id },
  });
}

function openPage(pageSpaceId: string, pageId: string) {
  router.push({ name: 'page', params: { spaceId: pageSpaceId, pageId } });
}

function openTemplateLibrary() {
  const current = space.value;
  if (!current?.teamId || current.isPersonal) return;
  router.push({
    name: 'team-templates',
    params: { teamId: current.teamId },
    query: { spaceId: current.id },
  });
}

async function createPage() {
  // 统一走「新建即落库」流程：选中类型与权限后立即创建页面并进入编辑
  await startNewDocument(spaceId.value, null, 'rich');
}

/* ---- 内容区右键：对标资源管理器主窗格的「新建」 ---- */
const ctxOpen = ref(false);
const ctxX = ref(0);
const ctxY = ref(0);
const ctxItems = ref<TreeContextMenuItem[]>([]);
/** 右键命中的文档（条目专属菜单用）；空间级菜单时为 null */
const ctxTargetPage = ref<{ id: string; spaceId: string; title: string } | null>(null);

function buildCtxItems(): TreeContextMenuItem[] {
  const s = space.value;
  if (!s) return [];
  const items: TreeContextMenuItem[] = [];
  if (wiki.canCreatePageInSpace(s)) {
    items.push({ id: 'create-page', label: '新建文档' });
  }
  if (wiki.canCreateSubSpace(s)) {
    items.push({ id: 'create-sub-space', label: '新建子空间', dividerBefore: items.length > 0 });
  }
  if (!s.isPersonal && s.visibility === 'team' && s.teamId) {
    items.push({ id: 'open-templates', label: '打开模板库', dividerBefore: items.length > 0 });
  }
  return items;
}

function onContentContextMenu(e: MouseEvent) {
  // 文档条目有自己的右键菜单，走 onPageItemContextMenu
  if ((e.target as HTMLElement).closest('.space-view__item')) return;
  const items = buildCtxItems();
  if (!items.length) return;
  e.preventDefault();
  ctxTargetPage.value = null;
  ctxItems.value = items;
  ctxX.value = e.clientX;
  ctxY.value = e.clientY;
  ctxOpen.value = true;
}

/** 文档条目右键：打开 / 删除（无需先点进文档） */
function onPageItemContextMenu(e: MouseEvent, p: { id: string; spaceId: string; title: string }) {
  const page = wiki.getPage(p.id);
  if (!page) return;
  e.preventDefault();
  e.stopPropagation();
  const items: TreeContextMenuItem[] = [{ id: 'open-page', label: '打开' }];
  if (wiki.canDeletePage(page)) {
    items.push({ id: 'delete-page', label: '删除', danger: true, dividerBefore: true });
  }
  ctxTargetPage.value = { id: page.id, spaceId: page.spaceId, title: page.title };
  ctxItems.value = items;
  ctxX.value = e.clientX;
  ctxY.value = e.clientY;
  ctxOpen.value = true;
}

function closeCtx() {
  ctxOpen.value = false;
}

const showSubSpace = ref(false);
const subSpaceName = ref('');

async function handleCtxSelect(id: string) {
  closeCtx();
  const target = ctxTargetPage.value;
  if (id === 'open-page' && target) {
    openPage(target.spaceId, target.id);
    return;
  }
  if (id === 'delete-page' && target) {
    const page = wiki.getPage(target.id);
    if (!page || !wiki.canDeletePage(page)) return;
    const hasChildren = wiki.getPagesBySpace(page.spaceId).some((p) => p.parentId === page.id);
    const suffix = hasChildren ? '（含子文档）' : '';
    if (!confirm(`确定删除「${page.title}」${suffix}？`)) return;
    try {
      await wiki.deletePage(target.id);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '删除失败');
    }
    return;
  }
  if (id === 'create-page') {
    await createPageOfMode('rich');
    return;
  }
  if (id === 'create-sub-space') {
    subSpaceName.value = '';
    showSubSpace.value = true;
    return;
  }
  if (id === 'open-templates') {
    openTemplateLibrary();
  }
}

async function createPageOfMode(mode: 'rich' | 'markdown') {
  await startNewDocument(spaceId.value, null, mode);
}

async function submitSubSpace() {
  const name = subSpaceName.value.trim();
  const s = space.value;
  if (!name || !s || !wiki.canCreateSubSpace(s)) return;
  try {
    await wiki.createSpace(name, '', spaceId.value);
    showSubSpace.value = false;
    subSpaceName.value = '';
    // 与资源管理器一致：留在当前空间，新子空间即刻出现在列表中
    await wiki.ensureCatalog(spaceId.value, null);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '创建子空间失败');
  }
}
</script>

<template>
  <div v-if="notFound" class="space-view space-view--missing">
    <ResourceNotFound
      title="空间不存在"
      description="该空间不存在、已被删除，或您无权访问。"
    >
      <SlButton @click="goSpaces">返回知识库</SlButton>
    </ResourceNotFound>
  </div>
  <div v-else-if="space" class="space-view" :class="{ 'space-view--course': isCourseLibrary }" v-long-press
      @contextmenu="!isCourseLibrary && onContentContextMenu($event)">
    <p v-if="contextLoading" class="space-view__hint" role="status">正在确认空间内容…</p>
    <p v-else-if="contextError" class="space-view__hint" role="alert">空间内容加载失败，请刷新重试。</p>
    <div v-else class="space-view__inner">
      <header v-if="!isCourseLibrary" class="space-view__header">
        <div class="space-view__heading">
          <p class="iwiki-eyebrow">知识库</p>
          <h1 class="iwiki-page-title">{{ space.name }}</h1>
          <p class="space-view__desc">{{ space.description || '从左侧目录选择文档开始阅读。' }}</p>
        </div>
        <div class="space-view__actions">
          <SlButton
            v-if="wiki.canManageSpace(space)"
            size="sm"
            variant="secondary"
            @click="openQuotaDialog"
          >
            空间配额
          </SlButton>
          <SlButton
            v-if="!space.isPersonal && space.visibility === 'team' && space.teamId"
            size="sm"
            variant="secondary"
            @click="openTemplateLibrary"
          >
            模板库
          </SlButton>
        </div>
      </header>

      <p v-if="loading" class="space-view__hint">目录加载中…</p>

      <section v-if="!isCourseLibrary && childSpaces.length" class="space-view__section">
        <h2 class="space-view__section-title">子空间</h2>
        <ul class="space-view__list">
          <li v-for="child in childSpaces" :key="child.id">
            <button
              type="button"
              class="space-view__item"
              :title="child.name"
              @click="openSpace(child.id)"
            >
              <span class="space-view__item-icon" aria-hidden="true">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
                  <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                </svg>
              </span>
              <span class="space-view__item-copy">
                <span class="space-view__item-label">{{ child.name }}</span>
                <span class="space-view__item-desc">{{ child.description || '浏览该子空间的文档' }}</span>
              </span>
              <span class="space-view__item-arrow" aria-hidden="true">→</span>
            </button>
          </li>
        </ul>
      </section>

      <section v-if="!loading" class="space-view__section">
        <div v-if="!isCourseLibrary" class="space-view__section-head">
          <h2 class="space-view__section-title">文档</h2>
          <span class="space-view__section-count">含子空间文档</span>
        </div>
        <SpaceDocumentList :space-id="spaceId" :course-context="courseContext" />
      </section>

      <div v-if="!isCourseLibrary && !loading && !hasEntries" class="space-view__empty">
        <p>此空间下暂无子空间或文档</p>
        <SlButton size="sm" @click="createPage">创建第一篇文档</SlButton>
      </div>
    </div>
  </div>
  <div v-else-if="loading" class="space-view space-view--missing">
    <p>目录加载中…</p>
  </div>
  <div v-else class="space-view space-view--missing">
    <ResourceNotFound title="空间不存在">
      <SlButton @click="goSpaces">返回知识库</SlButton>
    </ResourceNotFound>
  </div>

  <WikiTreeContextMenu
    v-if="ctxOpen"
    :x="ctxX"
    :y="ctxY"
    :items="ctxItems"
    @select="handleCtxSelect"
    @close="closeCtx"
  />

  <SlModal v-model="showSubSpace" title="新建子空间" width="400px">
    <p class="space-view__modal-hint">将在「{{ space?.name }}」下创建子空间。</p>
    <SlInput v-model="subSpaceName" label="子空间名称" placeholder="例如：需求文档" />
    <template #footer>
      <SlButton variant="secondary" @click="showSubSpace = false">取消</SlButton>
      <SlButton :disabled="!subSpaceName.trim()" @click="submitSubSpace">创建</SlButton>
    </template>
  </SlModal>

  <SpaceQuotaDialog
    v-model="showQuotaDialog"
    :space-id="spaceId"
    :space-name="space?.name ?? ''"
  />
</template>

<style scoped>
.space-view {
  min-height: calc(100vh - var(--iwiki-header-h));
  background: var(--iwiki-card);
}
.space-view__inner {
  width: 100%;
  max-width: var(--iwiki-content-wide);
  margin: 0 auto;
  padding: 1.5rem 1.75rem 3rem;
}
.space-view--course .space-view__inner { max-width: none; padding: 0; }
.space-view--course .space-view__section { margin: 0; }
.space-view__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1.75rem;
}
.space-view__heading { min-width: 0; }
.space-view__desc {
  color: var(--iwiki-muted-fg);
  font-size: 0.875rem;
  margin: 0.5rem 0 0;
  line-height: 1.6;
}
.space-view__actions { display: flex; gap: 0.5rem; flex-shrink: 0; }
.space-view__hint { color: var(--iwiki-muted-fg); font-size: 0.8125rem; }

.space-view__section { margin-bottom: 1.75rem; }
.space-view__section-title {
  margin: 0 0 0.625rem;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--iwiki-muted-fg);
}
.space-view__section-head {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
}
.space-view__section-count {
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
}
.space-view__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.space-view__item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.625rem;
  padding: 0.625rem 0.75rem;
  border: none;
  border-radius: var(--iwiki-radius);
  background: transparent;
  text-align: left;
  cursor: pointer;
  color: var(--iwiki-fg-secondary);
  font-family: inherit;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease);
}
.space-view__item:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }
.space-view__item-icon { display: flex; flex-shrink: 0; color: var(--iwiki-primary); }
.space-view__item-icon--doc { color: var(--iwiki-muted-fg); }
.space-view__item-copy { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 0.15rem; }
.space-view__item-label {
  min-width: 0;
  flex: 1;
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--iwiki-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.space-view__item-desc {
  overflow: hidden;
  color: var(--iwiki-muted-fg);
  font-size: 0.75rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.space-view__item-arrow { flex-shrink: 0; color: var(--iwiki-muted-fg); opacity: 0; transition: opacity var(--iwiki-duration) var(--iwiki-ease); }
.space-view__item:hover .space-view__item-arrow { opacity: 1; }
.space-view__item-badge {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  color: var(--iwiki-primary);
  opacity: 0.7;
}

.space-view__pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 0.75rem;
}
.space-view__more {
  margin-top: 0.75rem;
  padding: 0.4375rem 0.75rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  background: transparent;
  font: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
}
.space-view__more:hover:not(:disabled) { background: var(--iwiki-muted); }
.space-view__more:disabled { opacity: 0.6; cursor: default; }
.space-view__empty {
  padding: 2.5rem 0;
  text-align: center;
  color: var(--iwiki-muted-fg);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.875rem;
}
.space-view--missing {
  display: grid;
  place-items: center;
  color: var(--iwiki-muted-fg);
}
.space-view__modal-hint {
  margin: 0 0 0.875rem;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
  line-height: 1.5;
}
@media (max-width: 900px) {
  /* 大屏手机 / 平板竖屏：header 收成两行，不再与操作按钮挤同一行 */
  .space-view__inner { padding: 1.5rem 1.25rem 2rem; }
  .space-view__header { flex-wrap: wrap; gap: 0.75rem; }
  .space-view__item-arrow { opacity: 1; } /* 触屏无 hover，箭头常显当「可进入」提示 */
}
@media (max-width: 560px) {
  .space-view__inner { padding: 1.5rem 1rem 2rem; }
  .space-view__header { flex-direction: column; }
  .space-view__item-desc { display: none; }
}

@media(max-width:900px){.space-view{padding:20px 16px}.space-view__header{flex-wrap:wrap;gap:12px}.space-view__item{min-width:0}.space-view__item-title{overflow-wrap:anywhere}.space-view__item-arrow{opacity:1}.space-view__more{min-height:44px}}
</style>

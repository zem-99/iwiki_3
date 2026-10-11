<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import { onCatalogChange } from '@/services/websocket-client';
import SpaceDocumentList from '@/components/SpaceDocumentList.vue';
import SpaceQuotaDialog from '@/components/SpaceQuotaDialog.vue';

const route = useRoute();
const router = useRouter();
const wiki = useWikiStore();

const spaceId = computed(() => route.params.spaceId as string);
const space = computed(() => wiki.getSpace(spaceId.value));
const loading = ref(true);
const error = ref<string | null>(null);

/** 空间配额弹窗（聚焦模式页也给一个显式入口） */
const showQuotaDialog = ref(false);

const childSpaces = computed(() =>
  wiki.getChildSpaces(spaceId.value).sort((a, b) => a.name.localeCompare(b.name, 'zh'))
);

/** 文档列表由 SpaceDocumentList 走 /spaces/:id/documents（含子空间、可排序筛选搜索） */
const rootPages = computed(() => wiki.getChildPages(spaceId.value, null));

async function loadCatalog() {
  loading.value = true;
  error.value = null;
  try {
    await wiki.ensureCatalog(spaceId.value, null);
    if (!wiki.getSpace(spaceId.value)) error.value = '空间不存在或无权访问';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载目录失败';
  } finally {
    loading.value = false;
  }
}

watch(spaceId, loadCatalog, { immediate: true });

/* 实时刷新：其他端增删文档/空间时刷新目录（子空间计数等）；切回标签页兜底 */
let unsubCatalog: (() => void) | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
function refreshCatalogSoon() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    if (spaceId.value) void wiki.ensureCatalog(spaceId.value, null, { force: true });
  }, 400);
}
function onVisibilityChange() {
  if (document.visibilityState === 'visible') refreshCatalogSoon();
}
onMounted(() => {
  unsubCatalog = onCatalogChange(() => refreshCatalogSoon());
  document.addEventListener('visibilitychange', onVisibilityChange);
});
onBeforeUnmount(() => {
  unsubCatalog?.();
  document.removeEventListener('visibilitychange', onVisibilityChange);
  if (refreshTimer) clearTimeout(refreshTimer);
});

function openSpace(id: string) {
  router.push({ name: 'space-catalog', params: { spaceId: id } });
}

function leaveFocusMode() {
  router.push({ name: 'space', params: { spaceId: spaceId.value } });
}

</script>

<template>
  <div v-if="space" class="space-catalog">
    <div class="space-catalog__inner">
      <header class="space-catalog__header">
        <div class="space-catalog__heading">
          <div>
            <p class="iwiki-eyebrow">知识库</p>
            <h1 class="iwiki-page-title">{{ space.name }}</h1>
            <p class="space-catalog__desc">
              当前仅展示本空间及其下级内容，左侧目录也已同步聚焦。
            </p>
          </div>
          <div class="space-catalog__actions">
            <SlButton size="sm" variant="secondary" @click="router.push({ name: 'space-assignments', params: { spaceId } })">
              作业收集
            </SlButton>
            <SlButton
              v-if="space && wiki.canManageSpace(space)"
              size="sm"
              variant="secondary"
              @click="showQuotaDialog = true"
            >
              空间配额
            </SlButton>
            <SlButton size="sm" variant="secondary" @click="leaveFocusMode">返回完整目录</SlButton>
          </div>
        </div>
      </header>

      <p v-if="error" class="space-catalog__error">{{ error }}</p>
      <p v-else-if="loading" class="space-catalog__empty">目录加载中…</p>

      <template v-else>
        <section v-if="childSpaces.length" class="space-catalog__section">
          <h2 class="space-catalog__section-title">子空间</h2>
          <ul class="space-catalog__list">
            <li v-for="child in childSpaces" :key="child.id">
              <button type="button" class="space-catalog__item space-catalog__item--space" @click="openSpace(child.id)">
                <span class="space-catalog__item-icon" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                  </svg>
                </span>
                <span class="space-catalog__item-copy">
                  <span class="space-catalog__item-label">{{ child.name }}</span>
                  <span class="space-catalog__item-desc">{{ child.description || '以此子空间继续浏览' }}</span>
                </span>
                <span class="space-catalog__item-action">进入 <span aria-hidden="true">→</span></span>
              </button>
            </li>
          </ul>
        </section>

        <section class="space-catalog__section">
          <div class="space-catalog__section-head">
            <h2 class="space-catalog__section-title">文档</h2>
            <span class="space-catalog__section-count">含子空间文档</span>
          </div>
          <SpaceDocumentList :space-id="spaceId" />
        </section>

        <p v-if="!childSpaces.length && !rootPages.length" class="space-catalog__empty">
          此空间下暂无子项
        </p>
      </template>
    </div>

    <SpaceQuotaDialog
      v-model="showQuotaDialog"
      :space-id="spaceId"
      :space-name="space?.name ?? ''"
    />
  </div>
  <div v-else class="space-catalog space-catalog--missing">
    <p>空间不存在或无权访问</p>
  </div>
</template>

<style scoped>
.space-catalog {
  min-height: calc(100vh - var(--iwiki-header-h));
  background: var(--iwiki-card);
}
.space-catalog__inner {
  width: 100%;
  max-width: var(--iwiki-content-wide);
  margin: 0 auto;
  padding: 1.5rem 1.75rem 3rem;
}
.space-catalog__header {
  margin-bottom: 1.75rem;
}
.space-catalog__heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1.25rem;
}
.space-catalog__actions {
  display: flex;
  gap: 0.5rem;
  flex-shrink: 0;
}
.space-catalog__title {
  font-size: 1.5rem;
  font-weight: 700;
  margin: 0 0 0.5rem;
}
.space-catalog__desc {
  margin: 0;
  color: var(--iwiki-muted-fg);
  font-size: 0.875rem;
}
.space-catalog__section {
  margin-bottom: 1.5rem;
}
.space-catalog__section-title {
  margin: 0 0 0.65rem;
  font-size: 0.75rem;
  font-weight: 650;
  color: var(--iwiki-muted-fg);
}
.space-catalog__section-head {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
}
.space-catalog__section-count {
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
}
.space-catalog__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}
.space-catalog__item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.65rem;
  padding: 0.7rem 0.85rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 12px;
  background: #fff;
  text-align: left;
  cursor: pointer;
  color: inherit;
  transition: border-color var(--iwiki-duration) var(--iwiki-ease),
              background var(--iwiki-duration) var(--iwiki-ease),
              transform var(--iwiki-duration) var(--iwiki-ease);
}
.space-catalog__item:hover {
  border-color: var(--iwiki-primary-border);
  background: var(--iwiki-primary-soft);
  transform: translateY(-1px);
}
.space-catalog__item--space {
  padding: 0.85rem 1rem;
}
.space-catalog__item-icon {
  flex-shrink: 0;
  color: var(--iwiki-primary);
}
.space-catalog__item-copy {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}
.space-catalog__item-desc {
  overflow: hidden;
  color: var(--iwiki-muted-fg);
  font-size: 0.75rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.space-catalog__item-action {
  flex-shrink: 0;
  color: var(--iwiki-primary);
  font-size: 0.75rem;
  font-weight: 650;
}
.space-catalog__item-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.9rem;
  font-weight: 560;
}
.space-catalog__empty,
.space-catalog__error {
  color: var(--iwiki-muted-fg);
}
.space-catalog__more {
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
.space-catalog__more:hover:not(:disabled) { background: var(--iwiki-muted); }
.space-catalog__more:disabled { opacity: 0.6; cursor: default; }
.space-catalog--missing {
  display: grid;
  place-items: center;
  color: var(--iwiki-muted-fg);
}
@media (max-width: 900px) {
  /* 大屏手机 / 平板竖屏：标题区收成两行 */
  .space-catalog__heading { flex-wrap: wrap; gap: 0.75rem; }
}
@media (max-width: 560px) {
  .space-catalog__heading {
    flex-direction: column;
  }
  .space-catalog__item-desc {
    display: none;
  }
}

@media(max-width:900px){.space-catalog{padding:20px 16px;min-width:0}.space-catalog__header{flex-wrap:wrap;gap:12px}.space-catalog__title{overflow-wrap:anywhere}.space-catalog__item{min-height:44px;min-width:0}.space-catalog__item-label{white-space:normal;overflow-wrap:anywhere}}
</style>

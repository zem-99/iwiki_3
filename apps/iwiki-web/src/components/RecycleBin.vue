<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api, type TrashedPage } from '@/services/api';
import { useWikiStore } from '@/stores/wiki';

const wiki = useWikiStore();
const pages = ref<TrashedPage[]>([]);
const loading = ref(false);
const loadError = ref('');
const restoringId = ref<string | null>(null);
const restoreError = ref<{ id: string; message: string } | null>(null);
const successMessage = ref('');
const refreshError = ref('');

function formatDeletedAt(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

async function loadPages() {
  if (loading.value) return;
  loading.value = true;
  loadError.value = '';
  try {
    pages.value = (await api.getTrashedPages()).pages;
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : '回收站加载失败，请重试';
  } finally {
    loading.value = false;
  }
}

async function restorePage(page: TrashedPage) {
  if (!page.canRestore || restoringId.value || loading.value) return;
  restoringId.value = page.id;
  restoreError.value = null;
  successMessage.value = '';
  refreshError.value = '';
  try {
    const result = await api.restorePage(page.id);
    const restoredIds = new Set([page.id, ...result.restoredIds]);
    pages.value = pages.value.filter((item) => !restoredIds.has(item.id));
    successMessage.value = restoredIds.size > 1
      ? `已恢复「${page.title}」及其子文档，共 ${restoredIds.size} 篇`
      : `已恢复「${page.title}」`;
    wiki.upsertPage(result.page);

    // 恢复可能改变其他条目的可恢复状态，同时刷新目录与个人文档列表。
    const results = await Promise.allSettled([
      loadPages(),
      wiki.loadSpaceTree(result.page.spaceId, { force: true }),
      wiki.loadMyDocuments(),
    ]);
    if (results.some((result) => result.status === 'rejected')) {
      refreshError.value = '文档已恢复，但文档列表刷新失败，请刷新页面查看。';
    }
  } catch (error) {
    restoreError.value = {
      id: page.id,
      message: error instanceof Error ? error.message : '恢复失败，请重试',
    };
  } finally {
    restoringId.value = null;
  }
}

onMounted(loadPages);
</script>

<template>
  <section class="recycle-bin" aria-labelledby="recycle-bin-title" :aria-busy="loading || !!restoringId">
    <div class="recycle-bin__head">
      <h2 id="recycle-bin-title" class="iwiki-section-label">回收站</h2>
      <SlButton size="sm" variant="secondary" :disabled="loading || !!restoringId" @click="loadPages">
        {{ loading ? '加载中…' : '刷新' }}
      </SlButton>
    </div>
    <p class="recycle-bin__description">已删除的文档可在此恢复。</p>
    <p v-if="successMessage" class="recycle-bin__notice" role="status">{{ successMessage }}</p>
    <p v-if="refreshError" class="recycle-bin__error" role="alert">{{ refreshError }}</p>
    <div v-if="loadError" class="recycle-bin__load-error" role="alert">
      <p class="recycle-bin__error">{{ loadError }}</p>
      <SlButton size="sm" variant="secondary" :disabled="loading || !!restoringId" @click="loadPages">重试</SlButton>
    </div>
    <p v-if="loading && !pages.length" class="iwiki-empty" role="status">正在加载回收站…</p>
    <ul v-else-if="pages.length" class="recycle-bin__list">
      <li v-for="page in pages" :key="page.id" class="recycle-bin__item iwiki-surface">
        <div class="recycle-bin__body">
          <h3 class="recycle-bin__title">{{ page.title || '无标题文档' }}</h3>
          <p class="recycle-bin__meta">所属空间：{{ page.spaceName || page.spaceId }}</p>
          <p class="recycle-bin__meta">
            删除时间：<time :datetime="page.deletedAt">{{ formatDeletedAt(page.deletedAt) }}</time>
          </p>
          <p v-if="!page.canRestore" class="recycle-bin__meta">请先恢复父文档，并确认有权访问原目录。</p>
          <p v-if="restoreError?.id === page.id" class="recycle-bin__error" role="alert">
            {{ restoreError.message }}
          </p>
        </div>
        <SlButton
          size="sm"
          :disabled="!page.canRestore || !!restoringId || loading"
          :aria-label="`恢复文档：${page.title || '无标题文档'}`"
          @click="restorePage(page)"
        >
          {{ restoringId === page.id ? '恢复中…' : '恢复' }}
        </SlButton>
      </li>
    </ul>
    <p v-else-if="!loadError" class="iwiki-empty">回收站为空</p>
  </section>
</template>

<style scoped>
.recycle-bin { margin-bottom: 2rem; }
.recycle-bin__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.625rem;
}
.recycle-bin__head .iwiki-section-label { margin: 0; }
.recycle-bin__description,
.recycle-bin__meta {
  margin: 0 0 0.375rem;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.recycle-bin__description { margin-bottom: 1rem; }
.recycle-bin__list {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  list-style: none;
  margin: 0;
  padding: 0;
}
.recycle-bin__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 1rem 1.125rem;
}
.recycle-bin__body { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.recycle-bin__item > :last-child { flex-shrink: 0; }
.recycle-bin__title {
  margin: 0 0 0.375rem;
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--iwiki-fg);
}
.recycle-bin__notice {
  padding: 0.625rem 0.875rem;
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}
.recycle-bin__error {
  margin: 0.375rem 0;
  color: var(--iwiki-danger, #dc2626);
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}
.recycle-bin__load-error { margin-bottom: 1rem; }
</style>

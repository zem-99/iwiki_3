<script setup lang="ts">
/**
 * 我的作业（主页侧边栏「作业」入口的落地页）：
 * 跨空间列出与我相关的作业收集——我提交的 / 我要交的 / 我管理（老师）的。
 * 点击进入对应空间的作业收集详情页。
 */
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '@/services/api';
import { appPath } from '@/utils/app-path';

type Item = {
  id: string;
  spaceId: string;
  spaceName: string;
  title: string;
  description: string;
  dueAt: string | null;
  pastDue: boolean;
  creatorName: string;
  createdAt: string;
  submissionCount: number;
  myPageId: string | null;
  mySubmittedAt: string | null;
  myRole?: 'teacher' | 'reviewer';
  canManage: boolean;
};

const router = useRouter();
const loading = ref(true);
const error = ref('');
const items = ref<Item[]>([]);

/** 按空间分组展示 */
const groups = computed(() => {
  const bySpace = new Map<string, Item[]>();
  for (const item of items.value) {
    const list = bySpace.get(item.spaceName) ?? [];
    list.push(item);
    bySpace.set(item.spaceName, list);
  }
  return [...bySpace.entries()].map(([spaceName, list]) => ({ spaceName, list }));
});

const statusOf = (item: Item) => {
  if (item.myRole === 'teacher') return { label: '我发起的', cls: 'tag--teacher' };
  if (item.myRole === 'reviewer') return { label: '我批改的', cls: 'tag--teacher' };
  if (item.canManage) return { label: '我管理的', cls: 'tag--teacher' };
  if (item.myPageId) return { label: '已提交', cls: 'tag--ok' };
  if (item.pastDue) return { label: '已截止', cls: 'tag--warn' };
  return { label: '待提交', cls: 'tag--todo' };
};

function open(item: Item) {
  router.push({
    name: 'space-assignments',
    params: { spaceId: item.spaceId },
    query: item.id ? { collection: item.id } : {},
  });
}

function formatDue(value: string | null): string {
  if (!value) return '不限时';
  const d = new Date(value);
  return `截止 ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const { items: list } = await api.getMyAssignments();
    items.value = list;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="my-assignments">
    <header class="my-assignments__head">
      <div>
        <p class="iwiki-eyebrow">作业收集</p>
        <h1 class="iwiki-page-title">我的作业</h1>
        <p class="my-assignments__desc">你所在空间的全部作业收集：待提交、已提交、我发起与管理的都在这里。</p>
      </div>
    </header>

    <p v-if="error" class="my-assignments__error">{{ error }}</p>
    <p v-else-if="loading" class="my-assignments__empty">加载中…</p>
    <p v-else-if="!groups.length" class="my-assignments__empty">
      你所在的空间还没有作业收集。老师发起后，这里会自动出现。
    </p>

    <section
      v-for="group in groups"
      :key="group.spaceName"
      class="my-assignments__group iwiki-surface"
    >
      <h2 class="my-assignments__space">{{ group.spaceName }}</h2>
      <ul class="my-assignments__list">
        <li v-for="item in group.list" :key="item.id">
          <button type="button" class="my-assignments__item" @click="open(item)">
            <div class="my-assignments__item-main">
              <span class="my-assignments__item-title">
                {{ item.title }}
                <span class="my-assignments__tag" :class="statusOf(item).cls">{{ statusOf(item).label }}</span>
                <span v-if="item.pastDue" class="my-assignments__tag my-assignments__tag--past">已过截止</span>
              </span>
              <span class="my-assignments__item-meta">
                {{ formatDue(item.dueAt) }}
                <template v-if="item.myRole || item.canManage"> · 已交 {{ item.submissionCount }} 份</template>
              </span>
            </div>
            <span class="my-assignments__item-arrow" aria-hidden="true">›</span>
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.my-assignments { max-width: 60rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
.my-assignments__head { margin-bottom: 1.25rem; }
.my-assignments__head h1 { margin: 0 0 0.35rem; }
.my-assignments__desc { margin: 0; color: var(--iwiki-muted-fg); font-size: 0.875rem; }
.my-assignments__error { color: #b42318; }
.my-assignments__empty { color: var(--iwiki-muted-fg); }
.my-assignments__group { padding: 1rem 1.1rem; border-radius: 12px; margin-bottom: 1rem; }
.my-assignments__space { margin: 0 0 0.6rem; font-size: 0.95rem; color: var(--iwiki-primary); }
.my-assignments__list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
.my-assignments__item {
  display: flex; align-items: center; justify-content: space-between; gap: 0.75rem;
  width: 100%; text-align: left; cursor: pointer;
  padding: 0.7rem 0.85rem; border: 1px solid var(--iwiki-border-subtle); border-radius: 10px;
  background: var(--iwiki-card); font: inherit;
}
.my-assignments__item:hover { border-color: var(--iwiki-primary); }
.my-assignments__item-title { display: block; font-weight: 600; margin-bottom: 0.2rem; }
.my-assignments__item-meta { display: block; color: var(--iwiki-muted-fg); font-size: 0.78rem; }
.my-assignments__item-arrow { color: var(--iwiki-muted-fg); font-size: 1.2rem; }
.my-assignments__tag {
  display: inline-block; margin-left: 0.4rem; padding: 0.05rem 0.45rem;
  border-radius: 999px; font-size: 0.7rem; font-weight: 500; vertical-align: middle;
}
.my-assignments__tag--ok { background: #e1f5ee; color: #085041; }
.my-assignments__tag--todo { background: #fdf3d8; color: #8a6116; }
.my-assignments__tag--warn { background: #fcebeb; color: #a32d2d; }
.my-assignments__tag--teacher { background: #e6f1fb; color: #185fa5; }
.my-assignments__tag--past { background: #f1f2f4; color: #6b7280; }
</style>

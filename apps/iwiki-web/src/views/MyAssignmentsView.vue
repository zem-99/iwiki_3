<script setup lang="ts">
/**
 * 文档收集（侧栏「收集」入口的落地页）：跨空间列出与我相关的收集。
 *
 * 管理角色可在此发起收集：选好用户组空间后，系统会自动建一个收集空间
 * （【收集】<标题>，作为该空间的子空间），提交的文档都落在那里面。
 */
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type AssignmentCollection } from '@/services/api';
import AssignmentCard from '@/components/AssignmentCard.vue';

type Item = AssignmentCollection & {
  spaceName: string;
  myPageId: string | null;
  mySubmittedAt: string | null;
  myRole?: 'teacher' | 'reviewer';
  canManage: boolean;
};

type Target = { teamId: string; teamName: string; spaceId: string; spaceName: string };
type FilterKey = 'all' | 'todo' | 'done' | 'past' | 'owner';
type SortKey = 'recent' | 'due';

const router = useRouter();
const loading = ref(true);
const error = ref('');
const items = ref<Item[]>([]);

// 工具条
const filter = ref<FilterKey>('all');
const query = ref('');
const sort = ref<SortKey>('recent');

// 发起收集
const showCreate = ref(false);
const targets = ref<Target[]>([]);
const targetSpaceId = ref('');
const newTitle = ref('');
const newDesc = ref('');
const newDue = ref('');
const creating = ref(false);

const target = computed(() => targets.value.find((t) => t.spaceId === targetSpaceId.value) ?? null);

const isOwner = (item: Item) => !!item.myRole || item.canManage;

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  const list = items.value.filter((item) => {
    if (q && !`${item.title} ${item.description} ${item.spaceName} ${item.creatorName}`.toLowerCase().includes(q)) {
      return false;
    }
    if (filter.value === 'owner') return isOwner(item);
    if (filter.value === 'done') return !isOwner(item) && !!item.myPageId;
    if (filter.value === 'todo') return !isOwner(item) && !item.myPageId && !item.pastDue;
    if (filter.value === 'past') return !isOwner(item) && !item.myPageId && item.pastDue;
    return true;
  });
  return [...list].sort((a, b) => {
    if (sort.value === 'due') {
      const at = a.dueAt ? new Date(a.dueAt).getTime() : Number.POSITIVE_INFINITY;
      const bt = b.dueAt ? new Date(b.dueAt).getTime() : Number.POSITIVE_INFINITY;
      if (at !== bt) return at - bt;
    }
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
});

const counts = computed(() => ({
  all: items.value.length,
  owner: items.value.filter(isOwner).length,
  done: items.value.filter((i) => !isOwner(i) && i.myPageId).length,
  todo: items.value.filter((i) => !isOwner(i) && !i.myPageId && !i.pastDue).length,
  past: items.value.filter((i) => !isOwner(i) && !i.myPageId && i.pastDue).length,
}));

const filterList = computed(() => [
  { key: 'all' as const, label: '全部', count: counts.value.all },
  { key: 'todo' as const, label: '待我提交', count: counts.value.todo },
  { key: 'done' as const, label: '已提交', count: counts.value.done },
  { key: 'past' as const, label: '已截止', count: counts.value.past },
  { key: 'owner' as const, label: '我发起的', count: counts.value.owner },
]);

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

function open(item: Item) {
  router.push({
    name: 'space-assignments',
    params: { spaceId: item.spaceId },
    query: item.id ? { collection: item.id } : {},
  });
}

function openSpace(id: string) {
  router.push({ name: 'space', params: { spaceId: id } });
}

/** 打开发起弹窗：拉取我可管理的目标空间（用户组团队空间 / 我是老师的空间） */
async function openCreate() {
  showCreate.value = true;
  error.value = '';
  try {
    const { targets: list } = await api.getAssignmentManagedTargets();
    targets.value = list;
    if (list.length && !targetSpaceId.value) targetSpaceId.value = list[0]!.spaceId;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载目标失败';
  }
}

async function createCollection() {
  if (!newTitle.value.trim() || !targetSpaceId.value || creating.value) return;
  creating.value = true;
  try {
    const { collection } = await api.createAssignmentCollection(targetSpaceId.value, {
      title: newTitle.value,
      description: newDesc.value,
      dueAt: newDue.value ? new Date(newDue.value).toISOString() : null,
    });
    showCreate.value = false;
    newTitle.value = '';
    newDesc.value = '';
    newDue.value = '';
    await load();
    if (collection?.id) {
      await router.push({
        name: 'space-assignments',
        params: { spaceId: collection.spaceId },
        query: { collection: collection.id },
      });
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '创建失败';
  } finally {
    creating.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="mya">
    <header class="mya__head">
      <div>
        <p class="iwiki-eyebrow">文档收集</p>
        <h1 class="iwiki-page-title">文档收集</h1>
        <p class="mya__desc">
          {{ counts.all }} 个收集 · 待我提交 {{ counts.todo }} 个 · 我发起的 {{ counts.owner }} 个
        </p>
      </div>
      <div class="mya__actions">
        <SlButton size="sm" @click="openCreate">发起收集</SlButton>
      </div>
    </header>

    <p v-if="error" class="mya__error">{{ error }}</p>

    <div v-if="items.length" class="mya__toolbar">
      <div class="mya__filters">
        <button
          v-for="f in filterList"
          :key="f.key"
          type="button"
          class="mya__filter"
          :class="{ 'mya__filter--on': filter === f.key }"
          @click="filter = f.key"
        >
          {{ f.label }}<span class="mya__filter-count">{{ f.count }}</span>
        </button>
      </div>
      <div class="mya__tools">
        <input v-model="query" class="mya__search" type="search" placeholder="搜索标题 / 空间 / 发起人" />
        <select v-model="sort" class="mya__sort">
          <option value="recent">最近创建</option>
          <option value="due">截止临近</option>
        </select>
      </div>
    </div>

    <p v-if="loading" class="mya__empty">加载中…</p>
    <SlEmpty
      v-else-if="!items.length"
      title="还没有收集"
      description="别人发起收集后这里会自动出现；你也可以自己发起一次。"
    >
      <SlButton size="sm" @click="openCreate">发起收集</SlButton>
    </SlEmpty>
    <SlEmpty v-else-if="!filtered.length" title="没有符合条件的收集" description="换个筛选条件或清空搜索词试试。" />

    <div v-else class="mya__grid">
      <AssignmentCard
        v-for="item in filtered"
        :key="item.id"
        :item="item"
        @open="open(item)"
        @open-space="openSpace"
      />
    </div>

    <!-- 发起收集 -->
    <SlModal :model-value="showCreate" title="发起收集" width="460px" @update:model-value="showCreate = false">
      <div class="mya__form">
        <label>目标（用户组 · 空间）</label>
        <select v-model="targetSpaceId" class="mya__input">
          <option v-for="t in targets" :key="t.spaceId" :value="t.spaceId">
            {{ t.teamName }} · {{ t.spaceName }}
          </option>
        </select>
        <p v-if="!targets.length" class="mya__hint">
          你还没有可发起收集的目标：需要是用户组的管理角色，或被设为某空间的指定老师。
        </p>

        <label>标题</label>
        <input v-model="newTitle" class="mya__input" placeholder="如：架构设计文档收集" />

        <label>要求说明（可选）</label>
        <textarea v-model="newDesc" class="mya__textarea" rows="3" placeholder="填写要求、格式建议等" />

        <label>截止时间（可选，过后不能再提交 / 修改）</label>
        <input v-model="newDue" type="datetime-local" class="mya__input" />

        <p v-if="target" class="mya__preview">
          <span class="mya__preview-icon" aria-hidden="true">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
              <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l1.6 2H19a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            </svg>
          </span>
          会在「{{ target.teamName }} · {{ target.spaceName }}」下自动新建收集空间
          <strong>【收集】{{ newTitle.trim() || '（标题）' }}</strong>
          ，提交的文档都放在里面（删除收集时会一并删除）。
        </p>
      </div>
      <template #footer>
        <SlButton size="sm" variant="secondary" @click="showCreate = false">取消</SlButton>
        <SlButton size="sm" :disabled="creating || !newTitle.trim() || !targetSpaceId" @click="createCollection">
          {{ creating ? '创建中…' : '创建' }}
        </SlButton>
      </template>
    </SlModal>
  </div>
</template>

<style scoped>
/* 同空间收集页：必须显式 width:100%，否则 flex 容器里会被 auto 外边距挤成内容宽 */
.mya {
  width: 100%;
  box-sizing: border-box;
  max-width: var(--iwiki-content-wide, 84rem);
  margin: 0 auto;
  padding: 1.5rem 1.5rem 3rem;
}
.mya__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1.1rem;
}
.mya__head h1 { margin: 0 0 0.25rem; }
.mya__desc { margin: 0; color: var(--iwiki-muted-fg); font-size: 0.8125rem; }
.mya__actions { flex-shrink: 0; }
.mya__error { color: #b42318; }
.mya__empty { color: var(--iwiki-muted-fg); }

.mya__toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-bottom: 0.9rem;
}
.mya__filters { display: flex; gap: 0.375rem; flex-wrap: wrap; }
.mya__filter {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.3rem 0.6rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: var(--iwiki-card);
  color: var(--iwiki-fg-secondary);
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}
.mya__filter:hover { border-color: color-mix(in srgb, var(--iwiki-primary) 35%, transparent); color: var(--iwiki-primary); }
.mya__filter--on {
  border-color: color-mix(in srgb, var(--iwiki-primary) 45%, transparent);
  background: color-mix(in srgb, var(--iwiki-primary) 9%, var(--iwiki-card));
  color: var(--iwiki-primary);
  font-weight: 600;
}
.mya__filter-count { font-size: 0.6875rem; color: var(--iwiki-muted-fg); font-variant-numeric: tabular-nums; }
.mya__filter--on .mya__filter-count { color: inherit; }
.mya__tools { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.mya__search, .mya__sort {
  padding: 0.35rem 0.6rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  background: var(--iwiki-card);
  font: inherit;
  font-size: 0.75rem;
  color: var(--iwiki-fg);
}
.mya__search { width: 15rem; max-width: 100%; }

.mya__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(19rem, 1fr));
  gap: 0.85rem;
}

.mya__form { display: grid; gap: 0.25rem; }
.mya__form label { font-size: 0.8125rem; color: var(--iwiki-fg-secondary); margin-top: 0.35rem; }
.mya__input, .mya__textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 0.45rem 0.6rem;
  margin: 0.15rem 0 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  font: inherit;
  font-size: 0.8125rem;
}
.mya__hint { color: var(--iwiki-muted-fg); font-size: 0.78rem; margin: 0 0 0.35rem; }
.mya__preview {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
  margin: 0.4rem 0 0;
  padding: 0.5rem 0.6rem;
  border-radius: 8px;
  background: color-mix(in srgb, var(--iwiki-primary) 7%, var(--iwiki-card));
  color: var(--iwiki-fg-secondary);
  font-size: 0.75rem;
  line-height: 1.6;
}
.mya__preview strong { color: var(--iwiki-primary); }
.mya__preview-icon { display: inline-flex; color: var(--iwiki-primary); }
</style>

<script setup lang="ts">
/**
 * 文档收集（主页侧边栏「收集」入口的落地页）：
 * 跨空间列出与我相关的收集——我提交的 / 我要提交的 / 我发起与管理的。
 * 管理角色可在此直接发起收集：选择用户组（团队空间）、填写要求、
 * 可选一篇文档作为模板（提交者的文档会以模板内容为初始正文）。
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

type Target = { teamId: string; teamName: string; spaceId: string; spaceName: string };
type SpaceDoc = { id: string; title: string };

const router = useRouter();
const loading = ref(true);
const error = ref('');
const items = ref<Item[]>([]);

// 发起收集
const showCreate = ref(false);
const targets = ref<Target[]>([]);
const targetSpaceId = ref('');
const newTitle = ref('');
const newDesc = ref('');
const newDue = ref('');
const templateDocs = ref<SpaceDoc[]>([]);
const templatePageId = ref('');
const creating = ref(false);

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
  if (item.myRole === 'reviewer') return { label: '可查看的', cls: 'tag--teacher' };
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

/** 打开发起弹窗：拉取我可管理的目标空间 */
async function openCreate() {
  showCreate.value = true;
  error.value = '';
  try {
    const { targets: list } = await api.getAssignmentManagedTargets();
    targets.value = list;
    if (list.length && !targetSpaceId.value) targetSpaceId.value = list[0]!.spaceId;
    if (targetSpaceId.value) await loadTemplateDocs();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载目标失败';
  }
}

/** 目标空间的文档作为可选模板 */
async function loadTemplateDocs() {
  templatePageId.value = '';
  templateDocs.value = [];
  if (!targetSpaceId.value) return;
  try {
    const catalog = await api.getSpaceCatalog(targetSpaceId.value, { limit: 100 });
    templateDocs.value = catalog.pages.map((p) => ({ id: p.id, title: p.title }));
  } catch {
    templateDocs.value = [];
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
      templatePageId: templatePageId.value || null,
    });
    showCreate.value = false;
    newTitle.value = '';
    newDesc.value = '';
    newDue.value = '';
    templatePageId.value = '';
    await load();
    await router.push({
      name: 'space-assignments',
      params: { spaceId: collection.spaceId },
      query: { collection: collection.id },
    });
  } catch (e) {
    error.value = e instanceof Error ? e.message : '创建失败';
  } finally {
    creating.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="my-assignments">
    <header class="my-assignments__head">
      <div>
        <p class="iwiki-eyebrow">文档收集</p>
        <h1 class="iwiki-page-title">文档收集</h1>
        <p class="my-assignments__desc">
          你所在空间的全部收集：待提交、已提交、我发起与管理的都在这里。
        </p>
      </div>
      <div class="my-assignments__actions">
        <SlButton size="sm" @click="openCreate">发起收集</SlButton>
      </div>
    </header>

    <p v-if="error" class="my-assignments__error">{{ error }}</p>
    <p v-else-if="loading" class="my-assignments__empty">加载中…</p>
    <p v-else-if="!groups.length" class="my-assignments__empty">
      还没有任何收集。点击右上角「发起收集」创建，或等待管理员发起后这里会自动出现。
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

    <!-- 发起收集：选择用户组（团队空间）、填写要求、可选模板 -->
    <SlModal :model-value="showCreate" title="发起收集" width="480px" @update:model-value="showCreate = false">
      <div class="my-assignments__form">
        <label>目标（用户组团队空间）</label>
        <select v-model="targetSpaceId" class="my-assignments__input" @change="loadTemplateDocs">
          <option v-for="t in targets" :key="t.spaceId" :value="t.spaceId">
            {{ t.teamName }} · {{ t.spaceName }}
          </option>
        </select>
        <p v-if="!targets.length" class="my-assignments__hint">
          你还没有可发起收集的目标：需要是用户组的管理角色，或被设为某空间的指定老师。
        </p>

        <label>标题</label>
        <input v-model="newTitle" class="my-assignments__input" placeholder="如：架构设计文档收集" />

        <label>要求说明（可选）</label>
        <textarea v-model="newDesc" class="my-assignments__textarea" rows="3" placeholder="填写要求、格式建议等" />

        <label>截止时间（可选，过后不能再提交 / 修改）</label>
        <input v-model="newDue" type="datetime-local" class="my-assignments__input" />

        <label>模板文档（可选：提交者会以该文档内容为初始正文）</label>
        <select v-model="templatePageId" class="my-assignments__input">
          <option value="">不使用模板</option>
          <option v-for="d in templateDocs" :key="d.id" :value="d.id">{{ d.title }}</option>
        </select>
        <p class="my-assignments__hint">
          想自定义模板？先在目标空间新建一篇文档并编辑好内容，再回到这里选择它。
          模板建议对该空间成员可见。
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
.my-assignments { max-width: 60rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
.my-assignments__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; margin-bottom: 1.25rem; }
.my-assignments__head h1 { margin: 0 0 0.35rem; }
.my-assignments__desc { margin: 0; color: var(--iwiki-muted-fg); font-size: 0.875rem; }
.my-assignments__actions { flex-shrink: 0; }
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
.my-assignments__form { display: grid; gap: 0.25rem; }
.my-assignments__form label { font-size: 0.8125rem; color: var(--iwiki-fg-secondary); margin-top: 0.35rem; }
.my-assignments__input, .my-assignments__textarea {
  width: 100%; box-sizing: border-box; padding: 0.45rem 0.6rem; margin: 0.15rem 0 0.5rem;
  border: 1px solid var(--iwiki-border-subtle); border-radius: 8px; font: inherit;
}
.my-assignments__hint { color: var(--iwiki-muted-fg); font-size: 0.78rem; margin: 0 0 0.35rem; }
</style>

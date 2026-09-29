<script setup lang="ts">
/**
 * 空间作业收集：老师发起收集、学生提交作业、老师/批改同学查看全部提交。
 *
 * 可见性模型（与后端一致）：
 * - 作业文档 private + 白名单仅本人，普通同学互相看不到；
 * - 指定老师与批改同学（空间级作业角色）在判权层动态放行查看全部提交；
 * - 截止修改时间过后学生不能再提交 / 修改（老师不受限）。
 */
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '@/services/api';
import { appPath } from '@/utils/app-path';

const route = useRoute();
const spaceId = computed(() => String(route.params.spaceId ?? ''));

type Collection = {
  id: string;
  spaceId: string;
  title: string;
  description: string;
  dueAt: string | null;
  pastDue: boolean;
  creatorName: string;
  createdAt: string;
  submissionCount?: number;
};

type Submission = {
  pageId: string;
  studentId: string;
  studentName: string;
  title: string;
  submittedAt: string;
  updatedAt: string;
};

type Detail = {
  collection: Collection;
  mySubmission: { pageId: string; submittedAt: string; updatedAt: string } | null;
  locked: boolean;
  submissions?: Submission[];
};

type RoleEntry = { id: string; name: string };

const loading = ref(true);
const error = ref('');
const collections = ref<Collection[]>([]);
const detail = ref<Detail | null>(null);
const canManage = ref(false);
const myRole = ref<'teacher' | 'reviewer' | undefined>(undefined);

// 创建收集
const showCreate = ref(false);
const newTitle = ref('');
const newDesc = ref('');
const newDue = ref('');
const creating = ref(false);

// 批改设置
const showRoles = ref(false);
const teachersText = ref('');
const reviewersText = ref('');
const savingRoles = ref(false);

// 提交作业
const submitTitle = ref('');
const submitContent = ref('');
const submitting = ref(false);

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const { collections: list } = await api.listAssignmentCollections(spaceId.value);
    collections.value = list;
    const roles = await api.getAssignmentRoles(spaceId.value);
    myRole.value = roles.myRole;
    canManage.value = roles.canManage;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function openDetail(id: string) {
  loading.value = true;
  try {
    detail.value = await api.getAssignmentCollection(id);
    submitTitle.value = '';
    submitContent.value = '';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function createCollection() {
  if (!newTitle.value.trim() || creating.value) return;
  creating.value = true;
  try {
    const { collection } = await api.createAssignmentCollection(spaceId.value, {
      title: newTitle.value,
      description: newDesc.value,
      dueAt: newDue.value ? new Date(newDue.value).toISOString() : null,
    });
    collections.value.unshift({ ...collection, submissionCount: 0 });
    showCreate.value = false;
    newTitle.value = '';
    newDesc.value = '';
    newDue.value = '';
    await openDetail(collection.id);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '创建失败';
  } finally {
    creating.value = false;
  }
}

async function loadRoles() {
  const roles = await api.getAssignmentRoles(spaceId.value);
  teachersText.value = roles.teachers.map((t) => t.name).join('、');
  reviewersText.value = roles.reviewers.map((t) => t.name).join('、');
}

async function openRoles() {
  showRoles.value = true;
  await loadRoles();
}

async function saveRoles() {
  if (savingRoles.value) return;
  savingRoles.value = true;
  try {
    await api.updateAssignmentRoles(spaceId.value, {
      teachers: teachersText.value.split(/[、,，\s]+/).filter(Boolean),
      reviewers: reviewersText.value.split(/[、,，\s]+/).filter(Boolean),
    });
    showRoles.value = false;
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败';
  } finally {
    savingRoles.value = false;
  }
}

async function submitWork() {
  if (!detail.value || submitting.value) return;
  submitting.value = true;
  try {
    const { pageId } = await api.submitAssignment(detail.value.collection.id, {
      title: submitTitle.value,
      content: submitContent.value,
    });
    // 直接进入作业文档编辑
    window.location.href = appPath(`space/${spaceId.value}/page/${pageId}/edit`);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '提交失败';
    submitting.value = false;
  }
}

function formatDue(value: string | null): string {
  if (!value) return '不限时';
  const d = new Date(value);
  return `截止 ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

onMounted(async () => {
  await load();
  // 从「我的作业」入口直达某个收集的详情
  const focus = typeof route.query.collection === 'string' ? route.query.collection : '';
  if (focus && collections.value.some((c) => c.id === focus)) {
    await openDetail(focus);
  }
});
</script>

<template>
  <div class="assignments">
    <header class="assignments__head">
      <div>
        <p class="iwiki-eyebrow">作业收集</p>
        <h1 class="iwiki-page-title">空间作业</h1>
        <p v-if="myRole" class="assignments__role">
          你在该空间的身份：{{ myRole === 'teacher' ? '指定老师' : '批改同学' }}
        </p>
      </div>
      <div class="assignments__actions">
        <SlButton v-if="canManage" size="sm" variant="secondary" @click="openRoles">批改设置</SlButton>
        <SlButton v-if="canManage" size="sm" @click="showCreate = true">发起收集</SlButton>
      </div>
    </header>

    <p v-if="error" class="assignments__error">{{ error }}</p>
    <p v-if="loading" class="assignments__empty">加载中…</p>

    <!-- 收集列表 -->
    <div v-else-if="!detail" class="assignments__list">
      <p v-if="!collections.length" class="assignments__empty">
        还没有作业收集{{ canManage ? '，点击右上角「发起收集」创建' : '' }}。
      </p>
      <button
        v-for="item in collections"
        :key="item.id"
        type="button"
        class="assignments__card"
        @click="openDetail(item.id)"
      >
        <div class="assignments__card-main">
          <h2>{{ item.title }}</h2>
          <p v-if="item.description" class="assignments__card-desc">{{ item.description }}</p>
          <p class="assignments__card-meta">
            <span :class="{ 'assignments__due-past': item.pastDue }">{{ formatDue(item.dueAt) }}</span>
            · 已提交 {{ item.submissionCount ?? 0 }} 份 · 发起人 {{ item.creatorName }}
          </p>
        </div>
        <span class="assignments__card-arrow">›</span>
      </button>
    </div>

    <!-- 收集详情 -->
    <div v-else class="assignments__detail">
      <button type="button" class="assignments__back" @click="detail = null; load()">‹ 返回列表</button>
      <div class="assignments__detail-card iwiki-surface">
        <h2>{{ detail.collection.title }}</h2>
        <p v-if="detail.collection.description" class="assignments__card-desc">{{ detail.collection.description }}</p>
        <p class="assignments__card-meta">
          <span :class="{ 'assignments__due-past': detail.collection.pastDue }">{{ formatDue(detail.collection.dueAt) }}</span>
        </p>

        <!-- 我的提交 -->
        <section class="assignments__section">
          <h3>我的作业</h3>
          <p v-if="detail.mySubmission" class="assignments__mine">
            已提交 ·
            <router-link
              :to="appPath(`space/${spaceId}/page/${detail.mySubmission.pageId}`)"
              class="assignments__link"
            >
              打开我的作业文档
            </router-link>
            <span v-if="detail.locked" class="assignments__locked">（已过截止时间，不能修改）</span>
          </p>
          <template v-else>
            <p v-if="detail.locked" class="assignments__locked">已过截止时间，不能再提交。</p>
            <template v-else>
              <p class="assignments__hint">填写标题（默认「你的名字 + 的作业」），可直接提交后进入文档编辑。</p>
              <input v-model="submitTitle" class="assignments__input" placeholder="作业标题（可留空）" />
              <textarea
                v-model="submitContent"
                class="assignments__textarea"
                rows="4"
                placeholder="初始内容（可留空，提交后在文档里继续写）"
              />
              <SlButton size="sm" :disabled="submitting" @click="submitWork">
                {{ submitting ? '提交中…' : '提交作业' }}
              </SlButton>
            </template>
          </template>
        </section>

        <!-- 老师视图：全部提交 -->
        <section v-if="detail.submissions" class="assignments__section">
          <h3>全部提交（{{ detail.submissions.length }} 份）</h3>
          <p v-if="!detail.submissions.length" class="assignments__empty">还没有学生提交。</p>
          <table v-else class="assignments__table">
            <thead>
              <tr><th>学生</th><th>标题</th><th>提交时间</th><th>最近修改</th><th /></tr>
            </thead>
            <tbody>
              <tr v-for="item in detail.submissions" :key="item.pageId">
                <td>{{ item.studentName }}</td>
                <td>{{ item.title }}</td>
                <td>{{ item.submittedAt.slice(0, 16).replace('T', ' ') }}</td>
                <td>{{ item.updatedAt.slice(0, 16).replace('T', ' ') }}</td>
                <td>
                  <router-link :to="appPath(`space/${spaceId}/page/${item.pageId}`)" class="assignments__link">
                    打开
                  </router-link>
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>
    </div>

    <!-- 发起收集 -->
    <SlModal :model-value="showCreate" title="发起作业收集" width="440px" @update:model-value="showCreate = false">
      <div class="assignments__form">
        <label>标题</label>
        <input v-model="newTitle" class="assignments__input" placeholder="如：第三次作业" />
        <label>说明（可选）</label>
        <textarea v-model="newDesc" class="assignments__textarea" rows="3" placeholder="作业要求" />
        <label>截止修改时间（可选，过后学生不能提交 / 修改）</label>
        <input v-model="newDue" type="datetime-local" class="assignments__input" />
      </div>
      <template #footer>
        <SlButton size="sm" variant="secondary" @click="showCreate = false">取消</SlButton>
        <SlButton size="sm" :disabled="creating || !newTitle.trim()" @click="createCollection">
          {{ creating ? '创建中…' : '创建' }}
        </SlButton>
      </template>
    </SlModal>

    <!-- 批改设置：指定老师 / 批改同学（按用户名，逗号或顿号分隔） -->
    <SlModal :model-value="showRoles" title="批改设置" width="440px" @update:model-value="showRoles = false">
      <div class="assignments__form">
        <p class="assignments__hint">
          指定老师可发起收集、查看并修改截止时间；批改同学只能查看全部作业。
          两者按用户名填写（用顿号或逗号分隔）。
        </p>
        <label>指定老师</label>
        <input v-model="teachersText" class="assignments__input" placeholder="如：张老师、李老师" />
        <label>批改同学</label>
        <input v-model="reviewersText" class="assignments__input" placeholder="如：课代表王同学" />
      </div>
      <template #footer>
        <SlButton size="sm" variant="secondary" @click="showRoles = false">取消</SlButton>
        <SlButton size="sm" :disabled="savingRoles" @click="saveRoles">
          {{ savingRoles ? '保存中…' : '保存' }}
        </SlButton>
      </template>
    </SlModal>
  </div>
</template>

<style scoped>
.assignments { max-width: 60rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
.assignments__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; margin-bottom: 1.25rem; }
.assignments__head h1 { margin: 0 0 0.25rem; }
.assignments__role { margin: 0; color: var(--iwiki-primary); font-size: 0.8125rem; }
.assignments__actions { display: flex; gap: 0.5rem; flex-shrink: 0; }
.assignments__error { color: #b42318; }
.assignments__empty { color: var(--iwiki-muted-fg); }
.assignments__list { display: grid; gap: 0.6rem; }
.assignments__card {
  display: flex; align-items: center; justify-content: space-between; gap: 0.75rem;
  width: 100%; text-align: left; cursor: pointer;
  padding: 0.85rem 1rem; border: 1px solid var(--iwiki-border-subtle); border-radius: 10px;
  background: var(--iwiki-card);
}
.assignments__card:hover { border-color: var(--iwiki-primary); }
.assignments__card h2 { margin: 0 0 0.2rem; font-size: 1rem; }
.assignments__card-desc { margin: 0 0 0.2rem; color: var(--iwiki-fg-secondary); font-size: 0.8125rem; }
.assignments__card-meta { margin: 0; color: var(--iwiki-muted-fg); font-size: 0.78rem; }
.assignments__due-past { color: #b42318; }
.assignments__card-arrow { color: var(--iwiki-muted-fg); font-size: 1.2rem; }
.assignments__back { border: 0; background: none; cursor: pointer; color: var(--iwiki-primary); margin-bottom: 0.75rem; font: inherit; }
.assignments__detail-card { padding: 1.25rem 1.4rem; border-radius: 12px; }
.assignments__detail-card h2 { margin: 0 0 0.35rem; }
.assignments__section { margin-top: 1.4rem; padding-top: 1rem; border-top: 1px solid var(--iwiki-border-subtle); }
.assignments__section h3 { margin: 0 0 0.6rem; font-size: 0.95rem; }
.assignments__hint { color: var(--iwiki-muted-fg); font-size: 0.8125rem; }
.assignments__locked { color: #b42318; font-size: 0.8125rem; }
.assignments__input, .assignments__textarea {
  width: 100%; box-sizing: border-box; padding: 0.45rem 0.6rem; margin: 0.25rem 0 0.6rem;
  border: 1px solid var(--iwiki-border-subtle); border-radius: 8px; font: inherit;
}
.assignments__table { width: 100%; border-collapse: collapse; font-size: 0.8125rem; }
.assignments__table th, .assignments__table td { text-align: left; padding: 0.4rem 0.5rem; border-bottom: 1px solid var(--iwiki-border-subtle); }
.assignments__link { color: var(--iwiki-primary); }
.assignments__form { display: grid; gap: 0.25rem; }
.assignments__form label { font-size: 0.8125rem; color: var(--iwiki-fg-secondary); }
</style>

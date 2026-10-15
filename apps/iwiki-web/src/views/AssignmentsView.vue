<script setup lang="ts">
/**
 * 空间收集：老师发起收集、学生提交、老师/批改同学查看全部提交。
 *
 * 可见性模型（与后端一致）：
 * - 每个收集在发起时**自动创建一个收集空间**（【收集】<标题>，作为本空间的子空间），
 *   提交的文档都落在那个空间里 —— 谁都能一眼看到文档建在哪；
 * - 收集文档 private + 白名单仅本人，普通同学互相看不到；
 * - 指定老师与批改同学在判权层动态放行查看全部提交；
 * - 删除收集会连同收集空间与其中全部文档、检索索引一起删掉。
 */
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, type AssignmentCollection } from '@/services/api';
import { appPath } from '@/utils/app-path';
import AssignmentCard from '@/components/AssignmentCard.vue';

const route = useRoute();
const router = useRouter();
const spaceId = computed(() => String(route.params.spaceId ?? ''));
const spaceName = ref('');

type Collection = AssignmentCollection;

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
  /** 还没交的人数 + 提醒记录（老师/管理视角） */
  pendingCount?: number;
  lastReminderAt?: number | null;
  reminders?: {
    id: string;
    remindAt: number;
    channels: { inApp: boolean; email: boolean };
    status: 'pending' | 'sent' | 'canceled';
    sentAt: number | null;
    sentCount: number;
    lastError: string | null;
  }[];
};

/** 提醒方式选择（站内信默认开，邮件需显式勾选） */
type ReminderChannels = { inApp: boolean; email: boolean };

type RoleEntry = { id: string; name: string };

type FilterKey = 'all' | 'todo' | 'done' | 'past' | 'owner';
type SortKey = 'recent' | 'due';

const loading = ref(true);
const error = ref('');
const collections = ref<Collection[]>([]);
const detail = ref<Detail | null>(null);
const canManage = ref(false);
const myRole = ref<'teacher' | 'reviewer' | undefined>(undefined);

// 列表工具条
const filter = ref<FilterKey>('all');
const query = ref('');
const sort = ref<SortKey>('recent');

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

// 提交收集
const submitTitle = ref('');
const submitContent = ref('');
const submitting = ref(false);

// 删除收集
const showDelete = ref(false);
/* ---- 催交提醒 ---- */
const showRemind = ref(false);
const showSchedule = ref(false);
const reminding = ref(false);
const scheduling = ref(false);
const remindChannels = ref<ReminderChannels>({ inApp: true, email: false });
const scheduleChannels = ref<ReminderChannels>({ inApp: true, email: false });
const remindAt = ref('');
/** 提醒结果提示（发完显示「已提醒 N 人」这类回执） */
const remindNote = ref('');
const deleting = ref(false);

const spaceKey = computed(() => spaceId.value);

/** 列表过滤 + 排序：状态筛选、关键词、按最近创建或截止临近 */
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  const items = collections.value.filter((item) => {
    if (q) {
      const hay = `${item.title} ${item.description} ${item.creatorName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    const owner = !!item.myRole || !!item.canManage;
    if (filter.value === 'owner') return owner;
    if (filter.value === 'done') return !owner && !!item.myPageId;
    if (filter.value === 'todo') return !owner && !item.myPageId && !item.pastDue;
    if (filter.value === 'past') return !owner && !item.myPageId && item.pastDue;
    return true;
  });
  return [...items].sort((a, b) => {
    if (sort.value === 'due') {
      const at = a.dueAt ? new Date(a.dueAt).getTime() : Number.POSITIVE_INFINITY;
      const bt = b.dueAt ? new Date(b.dueAt).getTime() : Number.POSITIVE_INFINITY;
      if (at !== bt) return at - bt;
    }
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
});

const counts = computed(() => {
  const owner = collections.value.filter((c) => !!c.myRole || !!c.canManage).length;
  const done = collections.value.filter((c) => !c.myRole && !c.canManage && c.myPageId).length;
  const todo = collections.value.filter((c) => !c.myRole && !c.canManage && !c.myPageId && !c.pastDue).length;
  const past = collections.value.filter((c) => !c.myRole && !c.canManage && !c.myPageId && c.pastDue).length;
  return { all: collections.value.length, owner, done, todo, past };
});

const totalSubmissions = computed(() =>
  collections.value.reduce((n, c) => n + (c.submissionCount ?? 0), 0)
);

/** 详情里的进度：已交 / 应交 */
const detailProgress = computed(() => {
  const c = detail.value?.collection;
  const done = c?.submissionCount ?? 0;
  const total = c?.audience ?? 0;
  return { done, total, percent: total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0 };
});

/** 当前收集的待发定时提醒（同一收集最多一条） */
const pendingReminder = computed(() => detail.value?.reminders?.find((r) => r.status === 'pending') ?? null);
/** 未交人数：老师视角直接用后端的未交名单人数，其他人用「应交 − 已交」估算 */
const pendingCount = computed(
  () => detail.value?.pendingCount ?? Math.max(0, detailProgress.value.total - detailProgress.value.done)
);

function formatReminderTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const filters: { key: FilterKey; label: string; count: number }[] = [
  { key: 'all', label: '全部', count: 0 },
  { key: 'todo', label: '待我提交', count: 0 },
  { key: 'done', label: '已提交', count: 0 },
  { key: 'past', label: '已截止', count: 0 },
  { key: 'owner', label: '我发起的', count: 0 },
];
const filterList = computed(() => filters.map((f) => ({ ...f, count: counts.value[f.key] })));

function formatDue(value: string | null): string {
  if (!value) return '不限时';
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const { collections: list } = await api.listAssignmentCollections(spaceId.value);
    collections.value = list;
    const roles = await api.getAssignmentRoles(spaceId.value);
    myRole.value = roles.myRole;
    canManage.value = roles.canManage;
    // 空间名（页头标题）：目录接口顺带返回空间本身
    const catalog = await api.getSpaceCatalog(spaceId.value, { limit: 1 }).catch(() => null);
    if (catalog?.space?.name) spaceName.value = catalog.space.name;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function openDetail(id: string) {
  loading.value = true;
  error.value = '';
  try {
    detail.value = await api.getAssignmentCollection(id);
    submitTitle.value = '';
    submitContent.value = '';
    router.replace({ name: 'space-assignments', params: { spaceId: spaceId.value }, query: { collection: id } });
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

function backToList() {
  detail.value = null;
  router.replace({ name: 'space-assignments', params: { spaceId: spaceId.value } });
  void load();
}

function openCollectionSpace(id: string) {
  void router.push({ name: 'space', params: { spaceId: id } });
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
    showCreate.value = false;
    newTitle.value = '';
    newDesc.value = '';
    newDue.value = '';
    await load();
    if (collection?.id) await openDetail(collection.id);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '创建失败';
  } finally {
    creating.value = false;
  }
}

/** 立刻提醒未交成员（站内信 / 邮件），返回回执文案 */
async function sendRemind() {
  const id = detail.value?.collection.id;
  if (!id || reminding.value) return;
  if (!remindChannels.value.inApp && !remindChannels.value.email) return;
  reminding.value = true;
  remindNote.value = '';
  try {
    const result = await api.remindAssignmentCollection(id, remindChannels.value);
    const parts: string[] = [];
    if (result.pending === 0) {
      parts.push('所有人都已经提交，不用提醒');
    } else {
      if (remindChannels.value.inApp) parts.push(`站内信 ${result.inApp} 人`);
      if (remindChannels.value.email) parts.push(`邮件 ${result.email} 人`);
      parts.push(`（未交 ${result.pending} 人`);
      if (result.noEmail) parts.push(`，其中 ${result.noEmail} 人没填邮箱只发了站内信`);
      parts.push('）');
      if (result.note) parts.push(`· ${result.note}`);
    }
    remindNote.value = parts.join('');
    showRemind.value = false;
    await refreshDetail();
  } catch (e) {
    remindNote.value = e instanceof Error ? e.message : '提醒失败';
  } finally {
    reminding.value = false;
  }
}

/** 设置定时提醒：到点自动催未交成员 */
async function scheduleRemind() {
  const id = detail.value?.collection.id;
  if (!id || scheduling.value) return;
  if (!remindAt.value || (!scheduleChannels.value.inApp && !scheduleChannels.value.email)) return;
  scheduling.value = true;
  remindNote.value = '';
  try {
    await api.scheduleAssignmentReminder(id, {
      remindAt: new Date(remindAt.value).toISOString(),
      channels: scheduleChannels.value,
    });
    remindNote.value = `已设置提醒：${formatReminderTime(new Date(remindAt.value).getTime())} 自动提醒未交成员`;
    showSchedule.value = false;
    remindAt.value = '';
    await refreshDetail();
  } catch (e) {
    remindNote.value = e instanceof Error ? e.message : '设置失败';
  } finally {
    scheduling.value = false;
  }
}

async function cancelReminder() {
  const id = detail.value?.collection.id;
  const reminder = pendingReminder.value;
  if (!id || !reminder) return;
  try {
    await api.cancelAssignmentReminder(id, reminder.id);
    remindNote.value = '已取消定时提醒';
    await refreshDetail();
  } catch (e) {
    remindNote.value = e instanceof Error ? e.message : '取消失败';
  }
}

/** 只刷新详情（提醒/定时设置后同步状态），不重拉列表 */
async function refreshDetail() {
  const id = detail.value?.collection.id;
  if (!id) return;
  try {
    detail.value = await api.getAssignmentCollection(id);
  } catch {
    /* 详情刷新失败不打断当前操作 */
  }
}

async function confirmDelete() {
  const id = detail.value?.collection.id;
  if (!id || deleting.value) return;
  deleting.value = true;
  try {
    await api.deleteAssignmentCollection(id);
    showDelete.value = false;
    detail.value = null;
    router.replace({ name: 'space-assignments', params: { spaceId: spaceId.value } });
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除失败';
  } finally {
    deleting.value = false;
  }
}

async function loadRoles() {
  const roles = await api.getAssignmentRoles(spaceId.value);
  teachersText.value = roles.teachers.map((t) => t.name).join('、');
  reviewersText.value = roles.reviewers.map((r) => r.name).join('、');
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
    const target = detail.value.collection.collectionSpaceId ?? spaceId.value;
    window.location.href = appPath(`space/${target}/page/${pageId}/edit`);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '提交失败';
    submitting.value = false;
  }
}

onMounted(async () => {
  await load();
  const focus = typeof route.query.collection === 'string' ? route.query.collection : '';
  if (focus && collections.value.some((c) => c.id === focus)) {
    await openDetail(focus);
  }
});
</script>

<template>
  <div class="asg">
    <header class="asg__head">
      <div class="asg__head-main">
        <p class="iwiki-eyebrow">文档收集</p>
        <h1 class="iwiki-page-title">{{ spaceName || '空间收集' }}</h1>
        <p class="asg__desc">
          {{ counts.all }} 个收集 · 已收到 {{ totalSubmissions }} 份文档
          <template v-if="myRole"> · 你是本空间的{{ myRole === 'teacher' ? '指定老师' : '批改同学' }}</template>
        </p>
      </div>
      <div class="asg__actions">
        <SlButton v-if="canManage" size="sm" variant="secondary" @click="openRoles">批改设置</SlButton>
        <SlButton v-if="canManage" size="sm" @click="showCreate = true">发起收集</SlButton>
      </div>
    </header>

    <p v-if="error" class="asg__error">{{ error }}</p>

    <!-- ============ 列表 ============ -->
    <template v-if="!detail">
      <div v-if="collections.length" class="asg__toolbar">
        <div class="asg__filters">
          <button
            v-for="f in filterList"
            :key="f.key"
            type="button"
            class="asg__filter"
            :class="{ 'asg__filter--on': filter === f.key }"
            @click="filter = f.key"
          >
            {{ f.label }}
            <span class="asg__filter-count">{{ f.count }}</span>
          </button>
        </div>
        <div class="asg__tools">
          <input v-model="query" class="asg__search" type="search" placeholder="搜索标题 / 说明 / 发起人" />
          <select v-model="sort" class="asg__sort">
            <option value="recent">最近创建</option>
            <option value="due">截止临近</option>
          </select>
        </div>
      </div>

      <p v-if="loading" class="asg__empty">加载中…</p>
      <SlEmpty
        v-else-if="!collections.length"
        title="还没有收集"
        :description="canManage ? '发起一次收集，系统会自动建好收集空间，提交的文档都落在里面。' : '等老师发起收集后，这里会自动出现。'"
      >
        <SlButton v-if="canManage" size="sm" @click="showCreate = true">发起收集</SlButton>
      </SlEmpty>
      <SlEmpty v-else-if="!filtered.length" title="没有符合条件的收集" description="换个筛选条件或清空搜索词试试。" />

      <div v-else class="asg__grid">
        <AssignmentCard
          v-for="item in filtered"
          :key="item.id"
          :item="item"
          @open="openDetail(item.id)"
          @open-space="openCollectionSpace"
        />
      </div>
    </template>

    <!-- ============ 详情 ============ -->
    <template v-else>
      <button type="button" class="asg__back" @click="backToList">‹ 返回收集列表</button>

      <div class="asg__detail">
        <section class="asg__panel asg__panel--info">
          <div class="asg__panel-head">
            <h2 class="asg__title">{{ detail.collection.title }}</h2>
            <span v-if="detail.collection.pastDue" class="asg__past">已过截止</span>
          </div>
          <p v-if="detail.collection.description" class="asg__panel-desc">{{ detail.collection.description }}</p>

          <dl class="asg__facts">
            <div>
              <dt>截止修改</dt>
              <dd :class="{ 'asg__facts-past': detail.collection.pastDue }">{{ formatDue(detail.collection.dueAt) }}</dd>
            </div>
            <div>
              <dt>发起人</dt>
              <dd>{{ detail.collection.creatorName }}</dd>
            </div>
            <div>
              <dt>提交文档落点</dt>
              <dd>
                <button
                  v-if="detail.collection.collectionSpaceId"
                  type="button"
                  class="asg__space-link"
                  @click="openCollectionSpace(detail.collection.collectionSpaceId)"
                >
                  {{ detail.collection.collectionSpaceName }}
                  <span aria-hidden="true">↗</span>
                </button>
                <span v-else>本空间（历史收集）</span>
              </dd>
            </div>
            <div v-if="detail.collection.templateTitle">
              <dt>模板文档</dt>
              <dd>{{ detail.collection.templateTitle }}</dd>
            </div>
          </dl>

          <!-- 我的提交 -->
          <div class="asg__mine">
            <h3>我的提交</h3>
            <template v-if="detail.mySubmission">
              <p class="asg__mine-line">
                已提交
                <span v-if="detail.locked" class="asg__locked">（已过截止，不能再修改）</span>
              </p>
              <RouterLink
                :to="appPath(`space/${detail.collection.collectionSpaceId ?? spaceId}/page/${detail.mySubmission.pageId}`)"
                class="asg__primary-link"
              >
                打开我的文档
              </RouterLink>
            </template>
            <template v-else-if="detail.locked">
              <p class="asg__locked">已过截止时间，不能再提交。</p>
            </template>
            <template v-else>
              <p class="asg__hint">提交后会在收集空间里生成你自己的文档，只有你和老师能看。</p>
              <input v-model="submitTitle" class="asg__input" placeholder="标题（留空则用「你的名字 的提交」）" />
              <textarea v-model="submitContent" class="asg__textarea" rows="3" placeholder="初始内容（可留空，提交后在文档里继续写）" />
              <SlButton size="sm" :disabled="submitting" @click="submitWork">
                {{ submitting ? '提交中…' : '提交' }}
              </SlButton>
            </template>
          </div>

          <div v-if="canManage" class="asg__danger">
            <button type="button" class="asg__danger-btn" @click="showDelete = true">删除收集</button>
            <span class="asg__danger-hint">连同收集空间与其中的全部文档一起删除</span>
          </div>
        </section>

        <!-- 老师 / 批改同学：提交列表 -->
        <section v-if="detail.submissions" class="asg__panel asg__panel--subs">
          <div class="asg__subs-head">
            <h3>全部提交</h3>
            <span class="asg__subs-count">已交 {{ detailProgress.done }} / {{ detailProgress.total }}</span>
          </div>
          <div class="asg__bar"><span class="asg__bar-fill" :style="{ width: `${detailProgress.percent}%` }" /></div>

          <!-- 催交提醒：立刻提醒未交的人，或设一个到点自动提醒的时间 -->
          <div class="asg__remind">
            <span class="asg__remind-status">
              未交 <strong>{{ pendingCount }}</strong> 人
              <template v-if="pendingReminder">
                · 已设定时提醒 {{ formatReminderTime(pendingReminder.remindAt) }}
              </template>
              <template v-else-if="detail.lastReminderAt">
                · 上次提醒 {{ formatReminderTime(detail.lastReminderAt) }}
              </template>
            </span>
            <div class="asg__remind-actions">
              <SlButton size="sm" variant="secondary" :disabled="pendingCount === 0" @click="showRemind = true">
                提醒未交
              </SlButton>
              <SlButton size="sm" variant="secondary" @click="showSchedule = true">设置提醒时间</SlButton>
              <button v-if="pendingReminder" type="button" class="asg__remind-cancel" @click="cancelReminder">
                取消定时
              </button>
            </div>
          </div>
          <p v-if="remindNote" class="asg__remind-note">{{ remindNote }}</p>
          <p v-if="!detail.submissions.length" class="asg__hint">还没有人提交。</p>
          <ul v-else class="asg__subs">
            <li v-for="item in detail.submissions" :key="item.pageId" class="asg__sub">
              <span class="asg__sub-avatar" aria-hidden="true">{{ item.studentName.slice(0, 1) }}</span>
              <div class="asg__sub-main">
                <span class="asg__sub-title">{{ item.title }}</span>
                <span class="asg__sub-meta">
                  {{ item.studentName }} · 交于 {{ item.submittedAt.slice(5, 16).replace('T', ' ') }} · 最近改动
                  {{ item.updatedAt.slice(5, 16).replace('T', ' ') }}
                </span>
              </div>
              <RouterLink
                :to="appPath(`space/${detail.collection.collectionSpaceId ?? spaceId}/page/${item.pageId}`)"
                class="asg__sub-open"
              >
                打开
              </RouterLink>
            </li>
          </ul>
        </section>
      </div>
    </template>

    <!-- 发起收集：说明会自动建收集空间 -->
    <SlModal :model-value="showCreate" title="发起收集" width="460px" @update:model-value="showCreate = false">
      <div class="asg__form">
        <label>标题</label>
        <input v-model="newTitle" class="asg__input" placeholder="如：架构设计文档收集" />
        <label>要求说明（可选）</label>
        <textarea v-model="newDesc" class="asg__textarea" rows="3" placeholder="填写要求、格式建议等" />
        <label>截止修改时间（可选，过后不能提交 / 修改）</label>
        <input v-model="newDue" type="datetime-local" class="asg__input" />
        <p class="asg__preview">
          <span class="asg__preview-icon" aria-hidden="true">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
              <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l1.6 2H19a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            </svg>
          </span>
          会自动新建收集空间
          <strong>【收集】{{ newTitle.trim() || '（标题）' }}</strong>
          ，提交的文档都放在里面。
        </p>
      </div>
      <template #footer>
        <SlButton size="sm" variant="secondary" @click="showCreate = false">取消</SlButton>
        <SlButton size="sm" :disabled="creating || !newTitle.trim()" @click="createCollection">
          {{ creating ? '创建中…' : '创建' }}
        </SlButton>
      </template>
    </SlModal>

    <!-- 批改设置 -->
    <SlModal :model-value="showRoles" title="批改设置" width="440px" @update:model-value="showRoles = false">
      <div class="asg__form">
        <p class="asg__hint">
          指定老师可发起收集、查看并修改截止时间；批改同学只能查看全部提交。按用户名填写，用顿号或逗号分隔。
        </p>
        <label>指定老师</label>
        <input v-model="teachersText" class="asg__input" placeholder="如：张老师、李老师" />
        <label>批改同学</label>
        <input v-model="reviewersText" class="asg__input" placeholder="如：课代表王同学" />
      </div>
      <template #footer>
        <SlButton size="sm" variant="secondary" @click="showRoles = false">取消</SlButton>
        <SlButton size="sm" :disabled="savingRoles" @click="saveRoles">
          {{ savingRoles ? '保存中…' : '保存' }}
        </SlButton>
      </template>
    </SlModal>

    <!-- 提醒未交：选提醒方式，立刻发 -->
    <SlModal :model-value="showRemind" title="提醒未交的成员" width="440px" @update:model-value="showRemind = false">
      <div class="asg__form">
        <p class="asg__hint">
          将提醒「{{ detail?.collection.title }}」里还没提交的 <strong>{{ pendingCount }}</strong> 位成员。
        </p>
        <label>提醒方式</label>
        <div class="asg__chan">
          <label class="asg__chan-item">
            <input v-model="remindChannels.inApp" type="checkbox" />
            站内信（通知中心 + 红点）
          </label>
          <label class="asg__chan-item">
            <input v-model="remindChannels.email" type="checkbox" />
            邮件（没填邮箱的成员会自动跳过）
          </label>
        </div>
      </div>
      <template #footer>
        <SlButton size="sm" variant="secondary" @click="showRemind = false">取消</SlButton>
        <SlButton
          size="sm"
          :disabled="reminding || (!remindChannels.inApp && !remindChannels.email)"
          @click="sendRemind"
        >
          {{ reminding ? '发送中…' : '发送提醒' }}
        </SlButton>
      </template>
    </SlModal>

    <!-- 设置定时提醒：到点自动催未交成员 -->
    <SlModal :model-value="showSchedule" title="设置定时提醒" width="460px" @update:model-value="showSchedule = false">
      <div class="asg__form">
        <p class="asg__hint">
          到点后自动提醒「{{ detail?.collection.title }}」里还没提交的成员；同一收集只保留一条定时提醒，重新设置会覆盖。
        </p>
        <label>提醒时间</label>
        <input v-model="remindAt" type="datetime-local" class="asg__input" />
        <label>提醒方式</label>
        <div class="asg__chan">
          <label class="asg__chan-item">
            <input v-model="scheduleChannels.inApp" type="checkbox" />
            站内信（通知中心 + 红点）
          </label>
          <label class="asg__chan-item">
            <input v-model="scheduleChannels.email" type="checkbox" />
            邮件（没填邮箱的成员会自动跳过）
          </label>
        </div>
      </div>
      <template #footer>
        <SlButton size="sm" variant="secondary" @click="showSchedule = false">取消</SlButton>
        <SlButton
          size="sm"
          :disabled="scheduling || !remindAt || (!scheduleChannels.inApp && !scheduleChannels.email)"
          @click="scheduleRemind"
        >
          {{ scheduling ? '设置中…' : '设置提醒' }}
        </SlButton>
      </template>
    </SlModal>

    <!-- 删除确认：说清会删掉什么 -->
    <SlModal :model-value="showDelete" title="删除收集" width="440px" @update:model-value="showDelete = false">
      <div class="asg__form">
        <p class="asg__hint">将删除收集「{{ detail?.collection.title }}」，并且：</p>
        <ul class="asg__warn-list">
          <li>删除收集空间 <strong>{{ detail?.collection.collectionSpaceName ?? '（无）' }}</strong></li>
          <li>删除其中的全部提交文档（{{ detailProgress.done }} 份）</li>
          <li>删除这些文档的检索索引（RAG）</li>
        </ul>
        <p class="asg__locked">删除后无法恢复。</p>
      </div>
      <template #footer>
        <SlButton size="sm" variant="secondary" @click="showDelete = false">取消</SlButton>
        <SlButton size="sm" :disabled="deleting" @click="confirmDelete">
          {{ deleting ? '删除中…' : '确认删除' }}
        </SlButton>
      </template>
    </SlModal>
  </div>
</template>

<style scoped>
/*
 * width:100% 不能省：容器是 flex 列，margin:0 auto 会让 item 不参与拉伸，
 * 页面会缩成内容宽（就是之前那种「内容挤在中间一条、两边全空」的观感）。
 */
.asg {
  width: 100%;
  box-sizing: border-box;
  max-width: var(--iwiki-content-wide, 84rem);
  margin: 0 auto;
  padding: 1.5rem 1.5rem 3rem;
}
.asg__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1.1rem;
}
.asg__head-main h1 { margin: 0 0 0.25rem; }
.asg__desc { margin: 0; color: var(--iwiki-muted-fg); font-size: 0.8125rem; }
.asg__actions { display: flex; gap: 0.5rem; flex-shrink: 0; }
.asg__error { color: #b42318; }
.asg__empty { color: var(--iwiki-muted-fg); }

/* 工具条：状态筛选 + 搜索 + 排序 */
.asg__toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-bottom: 0.9rem;
}
.asg__filters { display: flex; gap: 0.375rem; flex-wrap: wrap; }
.asg__filter {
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
.asg__filter:hover { border-color: color-mix(in srgb, var(--iwiki-primary) 35%, transparent); color: var(--iwiki-primary); }
.asg__filter--on {
  border-color: color-mix(in srgb, var(--iwiki-primary) 45%, transparent);
  background: color-mix(in srgb, var(--iwiki-primary) 9%, var(--iwiki-card));
  color: var(--iwiki-primary);
  font-weight: 600;
}
.asg__filter-count {
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
  font-variant-numeric: tabular-nums;
}
.asg__filter--on .asg__filter-count { color: inherit; }
.asg__tools { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.asg__search, .asg__sort {
  padding: 0.35rem 0.6rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  background: var(--iwiki-card);
  font: inherit;
  font-size: 0.75rem;
  color: var(--iwiki-fg);
}
.asg__search { width: 15rem; max-width: 100%; }

/* 卡片网格：自适应列数，撑满宽度 */
.asg__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(19rem, 1fr));
  gap: 0.85rem;
}

/* 详情 */
.asg__back {
  border: 0;
  background: none;
  cursor: pointer;
  color: var(--iwiki-primary);
  margin-bottom: 0.75rem;
  padding: 0;
  font: inherit;
  font-size: 0.8125rem;
}
.asg__detail {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
  gap: 1rem;
  align-items: start;
}
@media (max-width: 900px) {
  .asg__detail { grid-template-columns: minmax(0, 1fr); }
}
.asg__panel {
  padding: 1.1rem 1.2rem 1.2rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 14px;
  background: var(--iwiki-card);
}
.asg__panel-head { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
.asg__title { margin: 0; font-size: 1.125rem; }
.asg__past {
  padding: 0.1rem 0.45rem;
  border-radius: 999px;
  background: #fcebeb;
  color: #a32d2d;
  font-size: 0.6875rem;
}
.asg__panel-desc { margin: 0.5rem 0 0; color: var(--iwiki-fg-secondary); font-size: 0.8125rem; line-height: 1.6; }
.asg__facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
  gap: 0.6rem 1rem;
  margin: 0.9rem 0 0;
  padding: 0.75rem 0.85rem;
  border-radius: 10px;
  background: var(--iwiki-muted-soft, #f7f8fa);
}
.asg__facts dt { font-size: 0.6875rem; color: var(--iwiki-muted-fg); margin-bottom: 0.15rem; }
.asg__facts dd { margin: 0; font-size: 0.8125rem; }
.asg__facts-past { color: #b42318; }
.asg__space-link {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  padding: 0;
  border: 0;
  background: none;
  color: var(--iwiki-primary);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}
.asg__space-link:hover { text-decoration: underline; }

.asg__mine { margin-top: 1rem; padding-top: 0.9rem; border-top: 1px solid var(--iwiki-border-subtle); }
.asg__mine h3 { margin: 0 0 0.5rem; font-size: 0.9rem; }
.asg__mine-line { margin: 0 0 0.5rem; font-size: 0.8125rem; color: #0f6b4f; }
.asg__primary-link {
  display: inline-block;
  padding: 0.35rem 0.75rem;
  border-radius: 8px;
  background: var(--iwiki-primary);
  color: #fff;
  font-size: 0.8125rem;
  text-decoration: none;
}
/* 催交提醒区：状态 + 两个动作按钮 */
.asg__remind {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin: 0.75rem 0 0.25rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--iwiki-border-subtle, #ececf1);
  border-radius: 10px;
  background: #fbfbfd;
  font-size: 0.8125rem;
}
.asg__remind-status { color: var(--iwiki-muted-fg, #64748b); }
.asg__remind-actions { display: flex; align-items: center; gap: 0.5rem; }
.asg__remind-cancel {
  border: none;
  background: transparent;
  color: #c62828;
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}
.asg__remind-cancel:hover { text-decoration: underline; }
.asg__remind-note {
  margin: 0.375rem 0 0;
  color: var(--iwiki-primary, #3370ff);
  font-size: 0.75rem;
}
.asg__chan { display: flex; flex-direction: column; gap: 0.375rem; margin-bottom: 0.25rem; }
.asg__chan-item { display: flex; align-items: center; gap: 0.5rem; font-size: 0.8125rem; cursor: pointer; }

.asg__hint { color: var(--iwiki-muted-fg); font-size: 0.78rem; margin: 0 0 0.5rem; }
.asg__locked { color: #b42318; font-size: 0.8125rem; }
.asg__input, .asg__textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 0.45rem 0.6rem;
  margin: 0 0 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  font: inherit;
  font-size: 0.8125rem;
}

.asg__danger {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin-top: 1.1rem;
  padding-top: 0.9rem;
  border-top: 1px solid var(--iwiki-border-subtle);
}
.asg__danger-btn {
  padding: 0.3rem 0.7rem;
  border: 1px solid #f0c2c2;
  border-radius: 8px;
  background: #fff;
  color: #b42318;
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
}
.asg__danger-btn:hover { background: #fcebeb; }
.asg__danger-hint { color: var(--iwiki-muted-fg); font-size: 0.72rem; }

.asg__subs-head { display: flex; align-items: baseline; justify-content: space-between; gap: 0.5rem; }
.asg__subs-head h3 { margin: 0; font-size: 0.9rem; }
.asg__subs-count { font-size: 0.75rem; color: var(--iwiki-muted-fg); font-variant-numeric: tabular-nums; }
.asg__bar {
  height: 6px;
  margin: 0.5rem 0 0.75rem;
  border-radius: 999px;
  background: var(--iwiki-muted, #eef0f3);
  overflow: hidden;
}
.asg__bar-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #5b8cff, var(--iwiki-primary));
  transition: width 0.3s ease;
}
.asg__subs { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.4rem; max-height: 26rem; overflow-y: auto; }
.asg__sub {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.5rem 0.6rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 10px;
}
.asg__sub:hover { border-color: color-mix(in srgb, var(--iwiki-primary) 35%, transparent); }
.asg__sub-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex: none;
  border-radius: 50%;
  background: linear-gradient(145deg, #eef3ff, #dbe6ff);
  color: var(--iwiki-primary);
  font-size: 0.75rem;
  font-weight: 600;
}
.asg__sub-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
.asg__sub-title { font-size: 0.8125rem; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.asg__sub-meta { font-size: 0.6875rem; color: var(--iwiki-muted-fg); }
.asg__sub-open { flex: none; font-size: 0.75rem; color: var(--iwiki-primary); text-decoration: none; }

.asg__form { display: grid; gap: 0.25rem; }
.asg__form label { font-size: 0.8125rem; color: var(--iwiki-fg-secondary); margin-top: 0.35rem; }
.asg__preview {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
  margin: 0.6rem 0 0;
  padding: 0.5rem 0.6rem;
  border-radius: 8px;
  background: color-mix(in srgb, var(--iwiki-primary) 7%, var(--iwiki-card));
  color: var(--iwiki-fg-secondary);
  font-size: 0.75rem;
}
.asg__preview strong { color: var(--iwiki-primary); }
.asg__preview-icon { display: inline-flex; color: var(--iwiki-primary); }
.asg__warn-list { margin: 0 0 0.4rem; padding-left: 1.1rem; color: var(--iwiki-fg-secondary); font-size: 0.8125rem; }
.asg__warn-list li { margin-bottom: 0.15rem; }
</style>

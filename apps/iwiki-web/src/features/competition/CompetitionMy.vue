<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { competitionApi } from './api';
import CompetitionIcon from './CompetitionIcon.vue';
import { useCompetitionStore } from './store';
import { POST_STATUS_LABEL, dateTime, type CompetitionApplication, type CompetitionMessage, type CompetitionPost } from './types';

const router = useRouter();
const store = useCompetitionStore();
const tab = ref<'posts' | 'applications' | 'messages'>('posts');
const loading = ref(true);
const error = ref('');
const notice = ref('');
const busyId = ref('');
const posts = ref<CompetitionPost[]>([]);
const applications = ref<CompetitionApplication[]>([]);
const messages = ref<CompetitionMessage[]>([]);
const unread = ref(0);
const total = ref(0);

const messageLabels: Record<CompetitionMessage['type'], string> = {
  'application.received': '新的入队申请',
  'post.edited': '组队帖被修改',
  'post.deleted': '组队帖被删除',
  'post.completed': '组队已完成',
};

const openCount = computed(() => posts.value.filter((item) => item.status === 'open').length);
const draftCount = computed(() => posts.value.filter((item) => item.status === 'draft').length);

async function loadAll() {
  loading.value = true; error.value = '';
  try {
    const [mine, applied, inbox] = await Promise.all([
      competitionApi.myPosts(), competitionApi.myApplications(), competitionApi.messages(),
    ]);
    posts.value = mine.items;
    applications.value = applied.items;
    messages.value = inbox.items;
    unread.value = inbox.unread;
    total.value = inbox.total;
    store.state.unreadMessages = inbox.unread;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '我的组队信息载入失败'; }
  finally { loading.value = false; }
}

function switchTab(next: typeof tab.value) {
  tab.value = next;
  if (next === 'messages') void loadMessages();
}

async function loadMessages() {
  try {
    const inbox = await competitionApi.messages();
    messages.value = inbox.items; unread.value = inbox.unread; total.value = inbox.total;
    store.state.unreadMessages = inbox.unread;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '消息载入失败'; }
}

async function updateStatus(item: CompetitionPost, target: 'completed' | 'open') {
  if (busyId.value) return;
  if (target === 'completed' && !window.confirm(`标记「${item.title}」为已完成？`)) return;
  busyId.value = item.id; error.value = '';
  try {
    await (target === 'completed' ? competitionApi.completePost(item.id, item.version) : competitionApi.reopenPost(item.id, item.version));
    notice.value = target === 'completed' ? '已标记为完成组队' : '已恢复招募';
    await loadAll();
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '操作失败'; }
  finally { busyId.value = ''; }
}

async function remove(item: CompetitionPost) {
  if (busyId.value) return;
  if (!window.confirm(`确定删除组队帖「${item.title}」吗？删除后无法恢复。`)) return;
  busyId.value = item.id; error.value = '';
  try {
    await competitionApi.deletePost(item.id, item.version);
    notice.value = '组队帖已删除';
    await loadAll();
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '删除失败'; }
  finally { busyId.value = ''; }
}

async function openMessage(message: CompetitionMessage) {
  try {
    if (!message.readAt) {
      await competitionApi.markMessageRead(message.id);
      message.readAt = new Date().toISOString();
      unread.value = Math.max(0, unread.value - 1);
      store.state.unreadMessages = unread.value;
    }
  } catch { /* 已读失败不阻塞跳转 */ }
  if (message.linkType === 'competition-post' && message.linkId) {
    void router.push({ name: 'competition-post', params: { id: message.linkId } });
  }
}

async function markAllRead() {
  try {
    await competitionApi.markAllRead();
    messages.value = messages.value.map((item) => ({ ...item, readAt: item.readAt || new Date().toISOString() }));
    unread.value = 0; store.state.unreadMessages = 0;
    notice.value = '全部消息已标记为已读';
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '操作失败'; }
}

function goBind(item: CompetitionPost) {
  void router.push({ name: 'competition-square', query: { publish: item.id } });
}

onMounted(loadAll);
</script>

<template>
  <section aria-labelledby="ct-my-title">
    <header class="ct-section-head">
      <div>
        <span class="ct-eyebrow">Mine</span>
        <h1 id="ct-my-title" class="ct-heading">我的</h1>
        <p class="ct-lead">管理我发布的组队帖、查看申请记录，以及管理员操作留下的站内消息。</p>
      </div>
    </header>

    <p v-if="notice" class="ct-toast" role="status">{{ notice }}</p>
    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>

    <div class="ct-tabs" role="tablist" aria-label="我的组队">
      <button role="tab" :aria-selected="tab === 'posts'" :class="{ 'is-active': tab === 'posts' }" @click="switchTab('posts')">我发布的（{{ posts.length }}）</button>
      <button role="tab" :aria-selected="tab === 'applications'" :class="{ 'is-active': tab === 'applications' }" @click="switchTab('applications')">我申请的（{{ applications.length }}）</button>
      <button role="tab" :aria-selected="tab === 'messages'" :class="{ 'is-active': tab === 'messages' }" @click="switchTab('messages')">我的消息<template v-if="unread">（{{ unread }}）</template></button>
    </div>

    <p v-if="loading" class="ct-count">正在载入…</p>

    <!-- 我发布的 -->
    <template v-else-if="tab === 'posts'">
      <div class="ct-sub" style="margin-bottom:12px">
        <span class="ct-pill">招募中 {{ openCount }}</span>
        <span class="ct-pill">待绑定问卷 {{ draftCount }}</span>
      </div>
      <div v-if="posts.length" class="ct-mine">
        <article v-for="item in posts" :key="item.id" class="ct-mine-card">
          <div class="ct-mine-card__top">
            <h3>{{ item.title }}</h3>
            <span class="ct-tag" :class="{ 'is-green': item.status === 'open', 'is-grey': item.status === 'completed' }">{{ POST_STATUS_LABEL[item.status] }}</span>
          </div>
          <div class="ct-mine-card__meta">
            <span>{{ item.signupMode === 'form' ? '问卷报名' : '直接联系' }}</span>
            <span v-if="item.signupMode === 'form'">已申请 {{ item.applicationCount }} 人</span>
            <span>{{ dateTime(item.createdAt) }}</span>
          </div>
          <div class="ct-mine-card__actions">
            <button class="ct-button is-small is-soft" @click="router.push({ name: 'competition-post', params: { id: item.id } })">查看详情</button>
            <RouterLink v-if="item.signupMode === 'form'" class="ct-button is-small" :to="{ name: 'competition-signups', params: { postId: item.id } }">报名汇总</RouterLink>
            <button v-if="item.status === 'draft'" class="ct-button is-small is-primary" @click="goBind(item)">继续绑定问卷</button>
            <button v-if="item.status === 'open'" class="ct-button is-small" :disabled="busyId === item.id" @click="updateStatus(item, 'completed')"><CompetitionIcon name="check" :size="13" />标记完成</button>
            <button v-if="item.status === 'completed'" class="ct-button is-small" :disabled="busyId === item.id" @click="updateStatus(item, 'open')">恢复招募</button>
            <button class="ct-button is-small is-danger" :disabled="busyId === item.id" @click="remove(item)"><CompetitionIcon name="trash" :size="13" />删除</button>
          </div>
        </article>
      </div>
      <div v-else class="ct-empty">
        <h2>还没有发布组队帖</h2>
        <p>去组队广场发布信息，寻找一起参赛的队友。</p>
        <RouterLink class="ct-button is-primary" :to="{ name: 'competition-square' }"><CompetitionIcon name="plus" :size="15" />前往组队广场</RouterLink>
      </div>
    </template>

    <!-- 我申请的 -->
    <template v-else-if="tab === 'applications'">
      <div v-if="applications.length" class="ct-mine">
        <article v-for="item in applications" :key="item.id" class="ct-mine-card">
          <div class="ct-mine-card__top">
            <h3>{{ item.postTitle }}</h3>
            <span class="ct-tag" :class="{ 'is-green': item.postStatus === 'open', 'is-grey': item.postStatus === 'completed' }">{{ POST_STATUS_LABEL[item.postStatus] }}</span>
          </div>
          <div class="ct-mine-card__meta">
            <span>申请时间：{{ dateTime(item.createdAt) }}</span>
            <span v-if="item.applicantName">申请人：{{ item.applicantName }}</span>
          </div>
          <div class="ct-mine-card__actions">
            <button class="ct-button is-small is-soft" @click="router.push({ name: 'competition-post', params: { id: item.postId } })">查看组队帖</button>
          </div>
        </article>
      </div>
      <div v-else class="ct-empty">
        <h2>还没有申请记录</h2>
        <p>在组队广场找到合适的队伍，提交报名问卷后记录会显示在这里。</p>
        <RouterLink class="ct-button is-primary" :to="{ name: 'competition-square' }"><CompetitionIcon name="users" :size="15" />去组队广场</RouterLink>
      </div>
    </template>

    <!-- 我的消息 -->
    <template v-else>
      <div class="ct-sub" style="justify-content:space-between;margin-bottom:8px">
        <span class="ct-count">共 {{ total }} 条，未读 {{ unread }} 条</span>
        <button class="ct-button is-small" :disabled="!unread" @click="markAllRead">全部标记已读</button>
      </div>
      <div v-if="messages.length" class="ct-card">
        <article v-for="message in messages" :key="message.id" class="ct-msg" :class="{ 'is-unread': !message.readAt }">
          <div class="ct-msg__body">
            <strong>{{ messageLabels[message.type] || message.title }}</strong>
            <p>{{ message.title }}</p>
            <p v-if="message.body">{{ message.body }}</p>
            <small>{{ dateTime(message.createdAt) }}</small>
          </div>
          <div class="ct-msg__actions">
            <button class="ct-button is-small is-soft" @click="openMessage(message)">{{ message.linkId ? '查看' : '标记已读' }}</button>
          </div>
        </article>
      </div>
      <div v-else class="ct-empty"><h2>暂无消息</h2><p>管理员修改或删除你的组队帖、有人申请入队时，会在这里通知你。</p></div>
    </template>
  </section>
</template>

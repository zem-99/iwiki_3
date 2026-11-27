<script setup lang="ts">
/** 站内消息：审批请求、审批结果与编辑留痕通知；点击即标记已读并跳转。 */
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { formatDateTime, partyApi } from './api';
import { usePartySession } from './store';
import type { PartyMessage } from './types';
import PartyIcon from './PartyIcon.vue';

const session = usePartySession();
const router = useRouter();
const messages = ref<PartyMessage[]>([]);
const total = ref(0);
const unreadOnly = ref(false);
const loading = ref(false);
const error = ref('');

const PAGE_SIZE = 50;
async function load() {
  loading.value = true;
  error.value = '';
  try {
    const result = await partyApi.messages({ unread: unreadOnly.value, limit: PAGE_SIZE });
    messages.value = result.items;
    total.value = result.total;
    session.state.unreadMessages = result.unread;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '消息载入失败。';
  } finally {
    loading.value = false;
  }
}
watch(unreadOnly, () => void load());
watch(() => session.state.loaded, loaded => {
  if (loaded) void load();
}, { immediate: true });

async function openMessage(message: PartyMessage) {
  if (!message.readAt) {
    try {
      await partyApi.markRead(message.id);
      message.readAt = new Date().toISOString();
      session.state.unreadMessages = Math.max(0, session.state.unreadMessages - 1);
    } catch { /* 已读标记失败不影响跳转 */ }
  }
  // 消息落点：member → 成员足迹；record → 该成员足迹；application → 审批中心（老师）；
  // submission → 推优材料（老师看汇总，团支书看材料报送）。
  if (message.linkType === 'member' && message.linkId) {
    void router.push({ name: 'party-member', params: { userId: message.linkId } });
  } else if (message.linkType === 'application') {
    if (session.state.role === 'teacher') void router.push({ name: 'party-review' });
  } else if (message.linkType === 'submission') {
    void router.push({ name: session.state.role === 'teacher' ? 'party-collect' : 'party-report' });
  }
}

/* ---- 推优材料报送消息（PRD 2.2）：按班级卡片展示，可直接进入材料页 ---- */
function isReportMessage(message: PartyMessage) {
  return typeof message.type === 'string' && message.type.startsWith('report.');
}
function reportTag(message: PartyMessage) {
  const map: Record<string, string> = {
    'report.submitted': '已提交',
    'report.archived': '已归档',
    'report.returned': '退回补正',
    'report.remind': '催办',
    'report.confirmed': '已确认',
  };
  return map[message.type] ?? '报送';
}
function reportActionLabel() {
  return session.state.role === 'teacher' ? '查看材料' : '打开材料报送';
}

async function markAllRead() {
  try {
    await partyApi.markAllRead();
    await load();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '操作失败。';
  }
}

const hasMore = computed(() => messages.value.length < total.value);
</script>

<template>
  <div class="messages-page">
    <header class="pa-section-head">
      <div>
        <p class="pa-eyebrow">Messages</p>
        <h1 class="pa-heading">消息</h1>
        <p class="pa-lead">审批请求、审批结果与资料修订通知都在这里。</p>
      </div>
      <div class="messages-tools">
        <label class="messages-unread">
          <input v-model="unreadOnly" type="checkbox">只看未读
        </label>
        <button class="pa-button" :disabled="!session.state.unreadMessages" @click="markAllRead">全部已读</button>
      </div>
    </header>

    <p v-if="loading && !messages.length" class="pa-empty" role="status">正在载入消息…</p>
    <p v-else-if="error" class="pa-error" role="alert">{{ error }} <button class="pa-button is-soft" @click="load">重试</button></p>
    <div v-else-if="!messages.length" class="pa-empty">
      <h2>{{ unreadOnly ? '没有未读消息' : '还没有消息' }}</h2>
      <p>审批流转与资料修订都会通知到这里。</p>
    </div>
    <ol v-else class="message-list">
      <li v-for="message in messages" :key="message.id" :class="{ 'is-report': isReportMessage(message) }">
        <button class="message-row" :class="{ 'is-unread': !message.readAt }" @click="openMessage(message)">
          <span class="message-dot" aria-hidden="true"/>
          <span class="message-main">
            <strong>
              <em v-if="isReportMessage(message)" class="message-tag">{{ reportTag(message) }}</em>
              {{ message.title }}
            </strong>
            <small v-if="message.body">{{ message.body }}</small>
          </span>
          <span v-if="message.linkType === 'submission'" class="message-action">{{ reportActionLabel() }}</span>
          <time>{{ formatDateTime(message.createdAt) }}</time>
        </button>
      </li>
    </ol>
    <p v-if="hasMore" class="messages-more">仅显示最近 {{ PAGE_SIZE }} 条（共 {{ total }} 条）。</p>
  </div>
</template>

<style scoped>
.messages-tools{display:flex;gap:14px;align-items:center}
.messages-unread{display:flex;gap:7px;align-items:center;font-size:13px;color:var(--pa-muted);cursor:pointer}
.message-list{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.message-row{display:flex;gap:12px;align-items:center;width:100%;text-align:left;border:1px solid var(--pa-line);border-radius:10px;padding:13px 16px;background:#fff;transition:border-color .15s,background .15s}
.message-row:hover{border-color:#d3a49e;background:#fdf9f8}
.message-row.is-unread{border-color:#e5cec9;background:var(--pa-soft)}
.message-dot{width:8px;height:8px;border-radius:50%;background:#e0d2cc;flex-shrink:0}
.is-unread .message-dot{background:var(--pa-red)}
.message-main{flex:1;min-width:0;display:grid;gap:3px}
.message-main strong{font-size:13px;font-weight:600;overflow-wrap:anywhere}
.is-unread .message-main strong{font-weight:700}
.message-main small{font-size:11px;color:var(--pa-muted);overflow-wrap:anywhere}
.message-row time{font-size:11px;color:var(--pa-muted);flex-shrink:0}
.message-tag{display:inline-block;margin-right:6px;padding:1px 6px;border-radius:4px;background:#fdf1e6;color:#9a5a1e;font-size:10px;font-style:normal;font-weight:600;vertical-align:1px}
.message-action{flex:none;padding:4px 10px;border:1px solid var(--pa-line);border-radius:6px;font-size:11px;color:var(--pa-red);background:#fff}
.message-row:hover .message-action{border-color:#d3a49e}
.message-list li.is-report .message-row{background:#fff;border-color:#e8dbd6}
.message-list li.is-report .message-row.is-unread{background:var(--pa-soft)}
.messages-more{margin-top:14px;font-size:11px;color:var(--pa-muted);text-align:center}
</style>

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
/** 卡片标签：材料报送一套，其余按业务线归并 */
const TAG_LABELS: Record<string, string> = {
  'report.submitted': '材料报送',
  'report.archived': '已归档',
  'report.returned': '退回补正',
  'report.remind': '催办',
  'report.confirmed': '已确认',
  'application.pending': '审批请求',
  'application.decided': '审批结果',
  'record.pending': '记录待审',
  'record.decided': '记录审批',
  'record.edited': '资料修订',
};
function tagOf(message: PartyMessage) {
  return TAG_LABELS[String(message.type ?? '')] ?? '通知';
}
/** 左侧色条与标签配色：材料报送红、审批紫、其余灰蓝 */
function toneOf(message: PartyMessage) {
  const type = String(message.type ?? '');
  if (type.startsWith('report.')) return 'report';
  if (type.startsWith('application.')) return 'apply';
  return 'record';
}
function reportActionLabel() {
  return session.state.role === 'teacher' ? '查看材料' : '打开材料报送';
}
/** 卡片右侧动作：没有落点的消息不显示按钮 */
function actionLabel(message: PartyMessage) {
  if (message.linkType === 'submission') return reportActionLabel();
  if (message.linkType === 'application') return session.state.role === 'teacher' ? '去审批' : '';
  if (message.linkType === 'member') return '查看足迹';
  return '';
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
  <div class="msg">
    <header class="msg-head">
      <p class="msg-eyebrow">Messages</p>
      <h1 class="msg-title">消息</h1>
      <p class="msg-sub">审批请求、审批结果与材料报送通知都在这里。</p>
    </header>

    <div class="msg-toolbar">
      <label class="msg-unread">
        <input v-model="unreadOnly" type="checkbox">只看未读
      </label>
      <button class="pa-button is-small" :disabled="!session.state.unreadMessages" @click="markAllRead">全部已读</button>
    </div>

    <p v-if="loading && !messages.length" class="pa-empty" role="status">正在加载…</p>
    <p v-else-if="error" class="pa-error" role="alert">{{ error }} <button class="pa-button is-small" @click="load">重试</button></p>
    <div v-else-if="!messages.length" class="pa-empty">
      <h2>{{ unreadOnly ? '没有未读消息' : '还没有消息' }}</h2>
    </div>
    <ol v-else class="msg-list">
      <li v-for="message in messages" :key="message.id" class="msg-card" :class="[`tone-${toneOf(message)}`, { 'is-unread': !message.readAt }]">
        <div class="msg-card-main">
          <div class="msg-row">
            <span class="msg-tag" :class="`tone-${toneOf(message)}`">{{ tagOf(message) }}</span>
            <strong class="msg-title-row">{{ message.title }}</strong>
            <time class="msg-time">{{ formatDateTime(message.createdAt) }}</time>
          </div>
          <p v-if="message.body" class="msg-body">{{ message.body }}</p>
        </div>
        <div v-if="actionLabel(message)" class="msg-actions">
          <button class="pa-button is-small" :class="{ 'is-primary': isReportMessage(message) && message.type === 'report.submitted' }" @click="openMessage(message)">
            {{ actionLabel(message) }}
          </button>
        </div>
      </li>
    </ol>
    <p v-if="hasMore" class="msg-more">仅显示最近 {{ PAGE_SIZE }} 条（共 {{ total }} 条）</p>
  </div>
</template>

<style scoped>
.msg{max-width:900px}
.msg-head{margin-bottom:18px}
.msg-eyebrow{margin:0 0 8px;font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:#9aa0a6;font-weight:600}
.msg-title{margin:0;font-size:28px;font-weight:700;letter-spacing:-.01em}
.msg-sub{margin:6px 0 0;font-size:13px;color:#6b7280;line-height:1.7}
.msg-toolbar{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:14px}
.msg-unread{display:flex;align-items:center;gap:7px;font-size:12px;color:#6b7280;cursor:pointer}

.msg-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.msg-card{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;background:#fff;border:1px solid #ececec;border-left:3px solid #e0e0e0;border-radius:10px;padding:14px 18px;flex-wrap:wrap;box-shadow:0 1px 2px #00000005}
.msg-card.tone-report{border-left-color:var(--pa-red)}
.msg-card.tone-apply{border-left-color:#8e7cc3}
.msg-card.is-unread{background:#fffdfc}
.msg-card-main{min-width:0;flex:1 1 420px}
.msg-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.msg-title-row{font-size:13px;font-weight:600;overflow-wrap:anywhere}
.msg-card.is-unread .msg-title-row{font-weight:700}
.msg-time{margin-left:auto;font-size:11px;color:#a1a5aa;white-space:nowrap}
.msg-tag{padding:1px 7px;border-radius:4px;font-size:10px;font-weight:600;background:#f4f4f5;color:#6b7280;flex:none}
.msg-tag.tone-report{background:#fdecea;color:#b02f37}
.msg-tag.tone-apply{background:#f1edfa;color:#6b5aa8}
.msg-tag.tone-record{background:#eef2f7;color:#4a6580}
.msg-body{margin:6px 0 0;font-size:12px;color:#8b8f95;line-height:1.7;overflow-wrap:anywhere}
.msg-actions{display:flex;gap:8px;flex:none;align-self:center}
.msg-more{margin-top:14px;font-size:11px;color:#a1a5aa;text-align:center}

@media (max-width:720px){
  .msg-time{margin-left:0;width:100%}
  .msg-actions{width:100%}
  .msg-actions .pa-button{flex:1}
}
</style>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import FormNav from '@/components/forms/FormNav.vue';
import FormAttachmentActions from '@/components/forms/FormAttachmentActions.vue';
import { formApi } from '@/services/form-api';
import type { AnswerValue, ApprovalDetail, ApprovalTask } from '@/types/form';

const box = ref<'todo' | 'done'>('todo');
const items = ref<ApprovalTask[]>([]);
const detail = ref<ApprovalDetail>();
const loading = ref(true);
const error = ref('');
const comment = ref('');
const busy = ref(false);
const actionLabels = { submit: '提交申请', approve: '通过', reject: '驳回', return: '退回修改', resubmit: '重新提交' };
const statusLabels = { none: '无需审批', pending: '待处理', approved: '已通过', rejected: '已驳回', returned: '已退回' };
async function load() {
  loading.value = true; error.value = '';
  try { items.value = await formApi.approvals(box.value); }
  catch (e) { error.value = e instanceof Error ? e.message : '加载失败'; }
  finally { loading.value = false; }
}
async function open(id: string) {
  error.value = ''; comment.value = '';
  try { detail.value = await formApi.approval(id); }
  catch (e) { error.value = e instanceof Error ? e.message : '任务加载失败'; }
}
async function process(action: 'approve' | 'reject' | 'return') {
  if (!detail.value || busy.value) return;
  if (action !== 'approve' && !comment.value.trim()) { error.value = '驳回或退回修改时请填写审批意见'; return; }
  if (!window.confirm(action === 'approve' ? '确定通过当前节点吗？' : action === 'reject' ? '确定驳回并结束本次审批吗？' : '确定退回给填写者补充修改吗？')) return;
  busy.value = true; error.value = '';
  try { await formApi.processApproval(detail.value.id, action, comment.value); detail.value = undefined; await load(); }
  catch (e) { error.value = e instanceof Error ? e.message : '审批操作失败'; }
  finally { busy.value = false; }
}
function display(value: AnswerValue | undefined): string {
  if (value === undefined || value === null || value === '') return '—';
  if (Array.isArray(value)) return value.map((item) => typeof item === 'string' ? item : item.name).join('、') || '—';
  return String(value);
}
function formatDate(value: string) { return new Date(value).toLocaleString('zh-CN'); }
onMounted(load);
</script>

<template>
  <div class="approval-page">
    <FormNav active="approvals" />
    <header class="approval-head"><div><p class="iwiki-eyebrow">通用表单</p><h1 class="iwiki-page-title">审批任务</h1></div><div class="approval-tabs"><button :class="{ active: box === 'todo' }" @click="box = 'todo'; load()">待我审批</button><button :class="{ active: box === 'done' }" @click="box = 'done'; load()">我已处理</button></div></header>
    <p v-if="error" class="approval-error">{{ error }}</p><p v-if="loading" class="approval-empty">加载中…</p><SlEmpty v-else-if="!items.length" :title="box === 'todo' ? '暂无待办审批' : '暂无处理记录'" :description="box === 'todo' ? '有新任务分配到你的审批节点时会出现在这里。' : '通过、驳回或退回修改后，可在这里回看记录。'" />
    <div v-else class="task-list"><button v-for="item in items" :key="`${item.id}-${item.handledAt}`" @click="open(item.id)"><div><strong>{{ item.formTitle }}</strong><span>回执 {{ item.id }}</span></div><div><span class="task-status" :class="`task-status--${item.approvalStatus}`">{{ box === 'done' && item.handledAction ? actionLabels[item.handledAction] : statusLabels[item.approvalStatus] }}</span><small>{{ box === 'done' ? '处理' : '提交' }}于 {{ formatDate(item.handledAt ?? item.createdAt) }}</small></div></button></div>
    <SlModal :model-value="Boolean(detail)" :title="detail?.formTitle ?? '审批详情'" width="780px" @update:model-value="detail = undefined"><div v-if="detail" class="approval-detail"><div class="detail-summary"><span>回执：{{ detail.id }}</span><span>当前节点：{{ detail.currentNodeName || '已结束' }}</span><span>提交：{{ formatDate(detail.createdAt) }}</span></div><section v-for="(question,index) in detail.questions" :key="question.id" class="answer"><label>{{ index + 1 }}. {{ question.title }}</label><p>{{ display(detail.answers[question.id]) }}</p></section><section v-if="detail.attachments.length" class="answer"><label>附件材料</label><FormAttachmentActions :files="detail.attachments" mode="manager" /></section><section class="history"><h2>流转记录</h2><div v-for="log in detail.approvalLogs" :key="log.id" class="history-row"><strong>{{ log.nodeName }} · {{ actionLabels[log.action] }}</strong><p v-if="log.comment">{{ log.comment }}</p><small>{{ log.actorName }} · {{ formatDate(log.createdAt) }}</small></div></section><section v-if="detail.canProcess" class="approval-actions"><label>审批意见<textarea v-model="comment" rows="3" maxlength="1000" placeholder="通过时可选；驳回或退回修改时必填" /></label><div><SlButton size="sm" variant="secondary" :disabled="busy" @click="process('return')">退回修改</SlButton><SlButton size="sm" variant="secondary" class="reject" :disabled="busy" @click="process('reject')">驳回</SlButton><SlButton size="sm" :disabled="busy" @click="process('approve')">通过当前节点</SlButton></div></section></div></SlModal>
  </div>
</template>

<style scoped>
.approval-page { width: 100%; max-width: var(--iwiki-content-wide); margin: 0 auto; padding: 1.5rem 1.5rem 3rem; }.approval-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 1rem; margin-bottom: 1rem; }.approval-head h1 { margin: 0 0 .25rem; }.approval-head p:last-child { margin: 0; color: var(--iwiki-fg-secondary); font-size: .8rem; }.approval-tabs { display: flex; padding: .2rem; border-radius: var(--iwiki-radius); background: var(--iwiki-muted); }.approval-tabs button { padding: .4rem .7rem; border: 0; border-radius: var(--iwiki-radius-sm); background: transparent; color: var(--iwiki-fg-secondary); cursor: pointer; }.approval-tabs button.active { background: var(--iwiki-card); color: var(--iwiki-primary); box-shadow: var(--iwiki-shadow-xs); }.approval-error { padding: .65rem .8rem; border-radius: var(--iwiki-radius); background: #fff1f0; color: #b42318; }.approval-empty { color: var(--iwiki-muted-fg); }.task-list { display: grid; gap: .6rem; }.task-list>button { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 1rem 1.1rem; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); color: var(--iwiki-fg); text-align: left; cursor: pointer; }.task-list>button:hover { border-color: var(--iwiki-primary-border); box-shadow: var(--iwiki-shadow-sm); }.task-list>button>div { display: grid; gap: .35rem; }.task-list>button>div:last-child { justify-items: end; }.task-list strong { font-size: .9rem; }.task-list span:not(.task-status),.task-list small { color: var(--iwiki-muted-fg); font-size: .72rem; }.task-status { padding: .2rem .5rem; border-radius: 999px; background: var(--iwiki-muted); font-size: .72rem; }.task-status--pending { background: #fff7e6; color: #ad6800; }.task-status--approved { background: #eaf8e8; color: #237804; }.approval-detail { max-height: 68vh; overflow: auto; }.detail-summary { display: flex; flex-wrap: wrap; gap: 1rem; margin-bottom: 1rem; color: var(--iwiki-muted-fg); font-size: .72rem; }.answer { padding: .7rem 0; border-bottom: 1px solid var(--iwiki-border-subtle); }.answer label { color: var(--iwiki-fg-secondary); font-size: .78rem; font-weight: 600; }.answer p { margin-bottom: 0; line-height: 1.6; white-space: pre-wrap; }.file-link { display: block; margin: .4rem 0; padding: 0; border: 0; background: none; color: var(--iwiki-primary); cursor: pointer; }.history { padding: 1rem 0; }.history h2 { font-size: .9rem; }.history-row { margin: .5rem 0; padding: .6rem .7rem; border-radius: var(--iwiki-radius); background: var(--iwiki-muted); font-size: .78rem; }.history-row p { margin: .35rem 0; white-space: pre-wrap; }.history-row small { color: var(--iwiki-muted-fg); }.approval-actions { display: grid; gap: .75rem; padding-top: 1rem; border-top: 1px solid var(--iwiki-border); }.approval-actions label { display: grid; gap: .35rem; color: var(--iwiki-fg-secondary); font-size: .8rem; }.approval-actions textarea { padding: .6rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); font: inherit; resize: vertical; }.approval-actions>div { display: flex; justify-content: flex-end; gap: .5rem; }
@media (max-width: 640px) { .approval-page { padding: 1rem .75rem 2rem; }.approval-head { align-items: flex-start; flex-direction: column; }.task-list>button { align-items: flex-start; }.approval-actions>div { flex-wrap: wrap; } }
</style>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import FormRenderer from '@/components/forms/FormRenderer.vue';
import { apiUrl } from '@/config/api-base';
import { formApi } from '@/services/form-api';
import type { FormAnswers, Receipt } from '@/types/form';

const route = useRoute();
const router = useRouter();
const responseId = computed(() => String(route.params.responseId));
const token = ref(String(route.query.token ?? ''));
const receipt = ref<Receipt>();
const answers = ref<FormAnswers>({});
const queryId = ref(responseId.value === 'query' ? '' : responseId.value);
const queryCode = ref('');
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const notice = ref('');
const statusLabels = { none: '已提交', pending: '审批中', approved: '已通过', rejected: '已驳回', returned: '待补充修改' };
const actionLabels = { submit: '提交申请', approve: '通过', reject: '驳回', return: '退回修改', resubmit: '重新提交' };

async function load() {
  if (!token.value || responseId.value === 'query') return;
  loading.value = true; error.value = '';
  try {
    receipt.value = await formApi.receipt(responseId.value, token.value);
    answers.value = JSON.parse(JSON.stringify(receipt.value.answers)) as FormAnswers;
    localStorage.setItem(`iwiki-form-receipt-${responseId.value}`, token.value);
  } catch (e) { error.value = e instanceof Error ? e.message : '回执加载失败'; }
  finally { loading.value = false; }
}
async function queryReceipt() {
  if (!queryId.value.trim() || !queryCode.value.trim()) return;
  loading.value = true; error.value = '';
  try {
    const result = await formApi.queryReceipt(queryId.value.trim(), queryCode.value.trim());
    await router.replace({ name: 'form-receipt', params: { responseId: queryId.value.trim() }, query: { token: result.receiptToken } });
  } catch (e) { error.value = e instanceof Error ? e.message : '查询失败'; }
  finally { loading.value = false; }
}
function openQuery() {
  if (responseId.value === 'query') {
    receipt.value = undefined;
    answers.value = {};
    queryId.value = '';
    queryCode.value = '';
    token.value = '';
    error.value = '';
    notice.value = '';
    return;
  }
  void router.push({ name: 'form-receipt', params: { responseId: 'query' } });
}
async function save() {
  if (!receipt.value || saving.value) return;
  saving.value = true; error.value = '';
  try {
    receipt.value = await formApi.updateReceipt(responseId.value, token.value, answers.value);
    answers.value = JSON.parse(JSON.stringify(receipt.value.answers)) as FormAnswers;
    notice.value = '已重新提交，当前审批节点会继续处理';
  } catch (e) { error.value = e instanceof Error ? e.message : '重新提交失败'; }
  finally { saving.value = false; }
}
function attachmentUrl(id: string, preview = false) { return `${apiUrl(`/forms/receipt/${responseId.value}/attachments/${id}?token=${encodeURIComponent(token.value)}${preview ? '&mode=preview' : ''}`)}`; }
function formatDate(value: string) { return new Date(value).toLocaleString('zh-CN'); }
watch(() => route.fullPath, () => {
  receipt.value = undefined;
  answers.value = {};
  notice.value = '';
  error.value = '';
  token.value = String(route.query.token ?? '');
  if (responseId.value === 'query') {
    queryId.value = '';
    queryCode.value = '';
    loading.value = false;
    return;
  }
  queryId.value = responseId.value;
  if (!token.value) token.value = localStorage.getItem(`iwiki-form-receipt-${responseId.value}`) ?? '';
  void load();
}, { immediate: true });
</script>

<template>
  <div class="receipt-page">
    <header class="receipt-brand"><strong>iWiki</strong><span>申请回执</span><RouterLink :to="{ name: 'form-receipt', params: { responseId: 'query' } }" @click.prevent="openQuery">查询回执</RouterLink></header>
    <main class="receipt-main">
      <section v-if="!receipt" class="query-card">
        <h1>查询表单回执</h1><p>输入回执编号和 6 位查询码。</p>
        <label>回执编号<input v-model="queryId" placeholder="请输入回执编号" /></label><label>查询码<input v-model="queryCode" inputmode="numeric" maxlength="6" placeholder="6 位数字" /></label>
        <p v-if="error" class="receipt-error">{{ error }}</p><SlButton size="sm" :disabled="loading || !queryId.trim() || queryCode.length !== 6" @click="queryReceipt">{{ loading ? '查询中…' : '查询回执' }}</SlButton>
      </section>
      <template v-else>
        <header class="receipt-head"><div><p>表单回执</p><h1>{{ receipt.formTitle }}</h1><span>回执编号：{{ receipt.id }}</span></div><span class="status" :class="`status--${receipt.approvalStatus}`">{{ statusLabels[receipt.approvalStatus] }}</span></header>
        <p v-if="notice" class="receipt-notice">{{ notice }}</p><p v-if="error" class="receipt-error">{{ error }}</p>
        <section v-if="receipt.canEdit" class="return-banner"><h2>申请已退回，请补充修改</h2><p>请根据审批意见修改后重新提交，答卷会回到当前审批节点，不会从头重复审批。</p></section>
        <section class="receipt-section"><div class="section-title"><h2>我的回答</h2><span>提交于 {{ formatDate(receipt.createdAt) }}</span></div><FormRenderer v-model="answers" :questions="receipt.questions" :disabled="!receipt.canEdit" :upload-token="receipt.shareToken" :response-id="receipt.id" :receipt-token="token" />
          <div v-if="receipt.attachments.length" class="attachment-list"><h3>附件下载</h3><a v-for="file in receipt.attachments" :key="file.id" :href="attachmentUrl(file.id)">{{ file.name }}</a></div>
          <div v-if="receipt.canEdit" class="resubmit"><SlButton size="sm" :disabled="saving" @click="save">{{ saving ? '提交中…' : '保存并重新提交' }}</SlButton></div>
        </section>
        <section v-if="receipt.mode === 'approval'" class="receipt-section"><h2>处理记录</h2><div class="timeline"><div v-for="log in receipt.approvalLogs" :key="log.id" class="timeline-item"><span></span><div><strong>{{ log.nodeName }} · {{ actionLabels[log.action] }}</strong><p>{{ log.actorName }} · {{ formatDate(log.createdAt) }}</p><blockquote v-if="log.comment">{{ log.comment }}</blockquote></div></div></div></section>
      </template>
    </main>
  </div>
</template>

<style scoped>
.receipt-page { min-height: 100vh; background: var(--iwiki-bg); }.receipt-brand { display: flex; align-items: center; gap: .6rem; height: 3.5rem; padding: 0 max(1rem,calc((100% - 50rem)/2)); border-bottom: 1px solid var(--iwiki-border-subtle); background: var(--iwiki-card); }.receipt-brand strong { color: var(--iwiki-primary); font-size: 1.2rem; }.receipt-brand span { color: var(--iwiki-fg-secondary); }.receipt-brand a { margin-left: auto; color: var(--iwiki-primary); font-size: .8rem; text-decoration: none; }.receipt-main { max-width: 50rem; margin: auto; padding: 1.5rem 1rem 3rem; }.query-card { display: grid; gap: .85rem; max-width: 30rem; margin: 2rem auto; padding: 1.5rem; border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); }.query-card h1 { margin: 0; font-size: 1.25rem; }.query-card>p { margin: 0; color: var(--iwiki-fg-secondary); font-size: .8rem; line-height: 1.6; }.query-card label { display: grid; gap: .35rem; color: var(--iwiki-fg-secondary); font-size: .8rem; }.query-card input { padding: .6rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); font: inherit; }.receipt-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; margin-bottom: 1rem; padding: 1.25rem 1.4rem; border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); }.receipt-head p { margin: 0; color: var(--iwiki-primary); font-size: .75rem; }.receipt-head h1 { margin: .25rem 0; font-size: 1.35rem; }.receipt-head div>span { color: var(--iwiki-muted-fg); font-family: var(--iwiki-mono); font-size: .72rem; }.status { padding: .3rem .65rem; border-radius: 999px; background: var(--iwiki-muted); font-size: .75rem; white-space: nowrap; }.status--approved { background: #eaf8e8; color: #237804; }.status--returned,.status--pending { background: #fff7e6; color: #ad6800; }.status--rejected { background: #fff1f0; color: #b42318; }.receipt-section { margin-bottom: 1rem; padding: 1.25rem; border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); }.receipt-section>h2,.section-title h2 { margin: 0 0 1rem; font-size: 1rem; }.section-title { display: flex; justify-content: space-between; gap: 1rem; }.section-title span { color: var(--iwiki-muted-fg); font-size: .72rem; }.return-banner { margin-bottom: 1rem; padding: 1rem 1.25rem; border: 1px solid #ffd591; border-radius: var(--iwiki-radius-lg); background: #fffbe8; }.return-banner h2 { margin: 0 0 .35rem; color: #ad6800; font-size: .95rem; }.return-banner p { margin: 0; color: #ad6800; font-size: .8rem; line-height: 1.6; }.receipt-error,.receipt-notice { padding: .65rem .8rem; border-radius: var(--iwiki-radius); background: #fff1f0; color: #b42318; }.receipt-notice { background: #eaf8e8; color: #237804; }.attachment-list { margin-top: 1rem; padding: .8rem; border-radius: var(--iwiki-radius); background: var(--iwiki-muted); }.attachment-list h3 { margin: 0 0 .5rem; font-size: .8rem; }.attachment-list a { display: block; margin: .35rem 0; color: var(--iwiki-primary); text-decoration: none; }.resubmit { margin-top: 1rem; text-align: right; }.timeline { display: grid; gap: 0; }.timeline-item { position: relative; display: grid; grid-template-columns: 1rem 1fr; gap: .65rem; padding-bottom: 1rem; }.timeline-item>span { width: .65rem; height: .65rem; margin-top: .3rem; border: 2px solid var(--iwiki-primary); border-radius: 50%; }.timeline-item:not(:last-child):before { position: absolute; top: 1rem; bottom: 0; left: .3rem; width: 1px; background: var(--iwiki-border); content: ''; }.timeline-item strong { font-size: .85rem; }.timeline-item p { margin: .25rem 0; color: var(--iwiki-muted-fg); font-size: .75rem; }.timeline-item blockquote { margin: .4rem 0 0; padding: .5rem .7rem; border-left: 2px solid var(--iwiki-border); background: var(--iwiki-muted); color: var(--iwiki-fg-secondary); font-size: .8rem; white-space: pre-wrap; }
@media (max-width: 640px) { .receipt-main { padding: .75rem .65rem 2rem; }.receipt-section,.receipt-head { padding: 1rem; }.section-title { display: block; } }
</style>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import FormNav from '@/components/forms/FormNav.vue';
import { formApi } from '@/services/form-api';

type Application = { id: string; formId: string; formTitle: string; mode: string; approvalStatus: 'none' | 'pending' | 'approved' | 'rejected' | 'returned'; currentNode: number | null; createdAt: string; updatedAt: string };
const router = useRouter();
const items = ref<Application[]>([]);
const loading = ref(true);
const error = ref('');
const labels = { none: '已提交', pending: '审批中', approved: '已通过', rejected: '已驳回', returned: '待补充修改' };
async function load() {
  loading.value = true;
  try { items.value = await formApi.applications() as Application[]; }
  catch (e) { error.value = e instanceof Error ? e.message : '加载失败'; }
  finally { loading.value = false; }
}
async function open(item: Application) {
  error.value = '';
  try {
    const result = await formApi.applicationReceipt(item.id);
    localStorage.setItem(`iwiki-form-receipt-${item.id}`, result.receiptToken);
    await router.push({ name: 'form-receipt', params: { responseId: item.id }, query: { token: result.receiptToken } });
  } catch (e) { error.value = e instanceof Error ? e.message : '回执打开失败'; }
}
function formatDate(value: string) { return new Date(value).toLocaleString('zh-CN'); }
onMounted(load);
</script>

<template>
  <div class="applications-page"><FormNav active="applications" /><header><p class="iwiki-eyebrow">通用表单</p><h1 class="iwiki-page-title">我的申请</h1></header><p v-if="error" class="applications-error">{{ error }}</p><p v-if="loading" class="applications-empty">加载中…</p><SlEmpty v-else-if="!items.length" title="还没有申请记录" description="登录状态下提交表单后，可从这里随时找回回执。" /><div v-else class="application-list"><button v-for="item in items" :key="item.id" @click="open(item)"><div><strong>{{ item.formTitle }}</strong><span>回执 {{ item.id }}</span></div><div><span class="application-status" :class="`application-status--${item.approvalStatus}`">{{ labels[item.approvalStatus] }}</span><small>更新于 {{ formatDate(item.updatedAt) }}</small></div></button></div></div>
</template>

<style scoped>
.applications-page { width: 100%; max-width: var(--iwiki-content-wide); margin: 0 auto; padding: 1.5rem 1.5rem 3rem; }.applications-page>header { margin-bottom: 1rem; }.applications-page h1 { margin: 0 0 .25rem; }.applications-page>header>p:last-child { color: var(--iwiki-fg-secondary); font-size: .8rem; line-height: 1.6; }.applications-error { padding: .65rem .8rem; border-radius: var(--iwiki-radius); background: #fff1f0; color: #b42318; }.applications-empty { color: var(--iwiki-muted-fg); }.application-list { display: grid; gap: .6rem; }.application-list>button { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 1rem 1.1rem; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); color: var(--iwiki-fg); text-align: left; cursor: pointer; }.application-list>button:hover { border-color: var(--iwiki-primary-border); }.application-list>button>div { display: grid; gap: .35rem; }.application-list>button>div:last-child { justify-items: end; }.application-list span:not(.application-status),.application-list small { color: var(--iwiki-muted-fg); font-size: .72rem; }.application-status { padding: .2rem .5rem; border-radius: 999px; background: var(--iwiki-muted); font-size: .72rem; }.application-status--approved { background: #eaf8e8; color: #237804; }.application-status--returned,.application-status--pending { background: #fff7e6; color: #ad6800; }.application-status--rejected { background: #fff1f0; color: #b42318; }
@media (max-width: 640px) { .applications-page { padding: 1rem .75rem 2rem; }.application-list>button { align-items: flex-start; } }
</style>

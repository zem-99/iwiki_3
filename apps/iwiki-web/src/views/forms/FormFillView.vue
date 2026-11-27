<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import FormRenderer from '@/components/forms/FormRenderer.vue';
import { formApi } from '@/services/form-api';
import type { FormAnswers, PublicForm } from '@/types/form';

const route = useRoute();
const router = useRouter();
const token = String(route.params.token);
const form = ref<PublicForm>();
const answers = ref<FormAnswers>({});
const loading = ref(true);
const submitting = ref(false);
const error = ref('');
const result = ref<{ id: string; receiptToken?: string; queryCode?: string; successMessage?: string }>();
const idempotencyKey = ref('');
const accepting = computed(() => form.value?.status === 'collecting' && (!form.value.settings.deadline || Date.parse(form.value.settings.deadline) > Date.now()));
const receiptUrl = computed(() => result.value ? `${window.location.origin}${router.resolve({ name: 'form-receipt', params: { responseId: result.value.id }, query: result.value.receiptToken ? { token: result.value.receiptToken } : {} }).href}` : '');
/** 从组队广场申请入队时带上的回流参数。 */
const returnTo = computed(() => typeof route.query.return === 'string' ? route.query.return : '');
const sourceLabel = computed(() => typeof route.query.label === 'string' ? route.query.label : '');
function backToSource() {
  if (returnTo.value) void router.push(returnTo.value);
  else void router.push({ name: 'competition-square' });
}

function validate(): string {
  if (!form.value) return '表单尚未加载';
  for (const question of form.value.questions) {
    const value = answers.value[question.id];
    const empty = value === undefined || value === '' || (Array.isArray(value) && !value.length);
    if (question.required && empty) return `请完成第 ${form.value.questions.indexOf(question) + 1} 题「${question.title}」`;
    if (question.type === 'multiple' && Array.isArray(value) && (value.length < (question.minSelections ?? 0) || value.length > (question.maxSelections ?? question.options.length))) return `「${question.title}」选择数量不符合要求`;
  }
  return '';
}
async function submit() {
  error.value = validate();
  if (error.value || submitting.value || !accepting.value) return;
  submitting.value = true;
  try {
    const response = await formApi.submit(token, answers.value, idempotencyKey.value);
    result.value = response;
    if (response.receiptToken) localStorage.setItem(`iwiki-form-receipt-${response.id}`, response.receiptToken);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (e) { error.value = e instanceof Error ? e.message : '提交失败，请稍后重试'; }
  finally { submitting.value = false; }
}
async function copyReceipt() {
  try { await navigator.clipboard.writeText(receiptUrl.value); window.alert('回执链接已复制，请同时妥善保存查询码'); }
  catch { window.prompt('复制回执链接', receiptUrl.value); }
}
onMounted(async () => {
  const storageKey = `iwiki-form-submit-${token}`;
  idempotencyKey.value = sessionStorage.getItem(storageKey) || crypto.randomUUID();
  sessionStorage.setItem(storageKey, idempotencyKey.value);
  try { form.value = await formApi.publicForm(token); }
  catch (e) { error.value = e instanceof Error ? e.message : '表单加载失败'; }
  finally { loading.value = false; }
});
</script>

<template>
  <div class="public-page">
    <header class="public-brand"><strong>iWiki</strong><span>通用表单</span><RouterLink :to="{ name: 'form-receipt', params: { responseId: 'query' } }">查询我的回执</RouterLink></header>
    <main class="public-main">
      <p v-if="loading" class="public-empty">表单加载中…</p>
      <section v-else-if="result" class="success-card">
        <div class="success-icon">✓</div><h1>{{ result.successMessage || '提交成功' }}</h1><p>你的答卷已安全保存。请保存以下回执信息，用于查看处理结果或退回后补交资料。</p>
        <template v-if="result.receiptToken"><dl><div><dt>回执编号</dt><dd>{{ result.id }}</dd></div><div><dt>查询码</dt><dd class="query-code">{{ result.queryCode }}</dd></div></dl><div class="success-actions"><SlButton size="sm" @click="copyReceipt">复制回执链接</SlButton><RouterLink class="receipt-link" :to="{ name: 'form-receipt', params: { responseId: result.id }, query: { token: result.receiptToken } }">查看我的回执</RouterLink></div></template>
        <p v-else>检测到这次提交已保存，未生成重复答卷。</p>
        <div v-if="returnTo" class="success-actions source-actions">
          <SlButton size="sm" @click="backToSource">返回组队广场</SlButton>
          <RouterLink class="receipt-link" :to="{ name: 'competition-me' }">查看我的申请记录</RouterLink>
        </div>
      </section>
      <template v-else-if="form">
        <header class="form-intro"><h1>{{ form.title }}</h1><p v-if="form.description">{{ form.description }}</p><p v-if="returnTo" class="source-hint">来自：组队广场<template v-if="sourceLabel"> · 《{{ sourceLabel }}》</template> · 申请入队</p><div><span v-if="form.mode === 'approval'">提交后将进入顺序审批</span><span v-if="form.settings.deadline">截止：{{ new Date(form.settings.deadline).toLocaleString('zh-CN') }}</span></div></header>
        <div v-if="!accepting" class="closed-card"><h2>表单当前不接受提交</h2><p>{{ form.status === 'paused' ? '创建者已暂停收集，请稍后再试。' : form.status === 'ended' ? '本次收集已结束。' : '表单尚未发布或已超过截止时间。' }}</p></div>
        <form v-else @submit.prevent="submit"><FormRenderer v-model="answers" :questions="form.questions" :upload-token="token" /><p v-if="error" class="public-error" role="alert">{{ error }}</p><div class="submit-bar"><SlButton type="submit" :disabled="submitting">{{ submitting ? '正在安全提交…' : '提交答卷' }}</SlButton></div></form>
      </template>
      <div v-else class="closed-card"><h2>无法打开表单</h2><p>{{ error }}</p></div>
    </main>
  </div>
</template>

<style scoped>
.public-page { min-height: 100vh; background: var(--iwiki-bg); }.public-brand { display: flex; align-items: center; gap: .6rem; height: 3.5rem; padding: 0 max(1rem,calc((100% - 48rem)/2)); border-bottom: 1px solid var(--iwiki-border-subtle); background: var(--iwiki-card); }.public-brand strong { color: var(--iwiki-primary); font-family: var(--iwiki-font-display); font-size: 1.2rem; }.public-brand span { color: var(--iwiki-fg-secondary); }.public-brand a { margin-left: auto; color: var(--iwiki-primary); font-size: .8rem; text-decoration: none; }.public-main { max-width: 48rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; }.public-empty { color: var(--iwiki-muted-fg); text-align: center; }.form-intro { margin-bottom: 1rem; padding: 1.4rem 1.5rem; border-top: 3px solid var(--iwiki-primary); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); }.form-intro h1 { margin: 0 0 .65rem; font-size: 1.45rem; line-height: 1.4; }.form-intro p { margin: 0; color: var(--iwiki-fg-secondary); line-height: 1.7; white-space: pre-wrap; }.form-intro div { display: flex; gap: 1rem; margin-top: .75rem; color: var(--iwiki-muted-fg); font-size: .75rem; }.public-error { padding: .7rem .8rem; border-radius: var(--iwiki-radius); background: #fff1f0; color: #b42318; }.submit-bar { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-top: 1rem; padding: 1rem 1.25rem; border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); }.submit-bar p { margin: 0; color: var(--iwiki-muted-fg); font-size: .72rem; line-height: 1.5; }.closed-card,.success-card { padding: 2rem; border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); text-align: center; }.closed-card h2 { font-size: 1.1rem; }.closed-card p,.success-card>p { color: var(--iwiki-fg-secondary); line-height: 1.7; }.success-icon { display: grid; place-items: center; width: 3.5rem; height: 3.5rem; margin: 0 auto 1rem; border-radius: 50%; background: #eaf8e8; color: #237804; font-size: 2rem; }.success-card h1 { font-size: 1.3rem; }.success-card dl { max-width: 28rem; margin: 1.25rem auto; padding: .5rem 1rem; border-radius: var(--iwiki-radius); background: var(--iwiki-muted); text-align: left; }.success-card dl>div { display: flex; justify-content: space-between; gap: 1rem; padding: .55rem 0; }.success-card dt { color: var(--iwiki-fg-secondary); }.success-card dd { margin: 0; font-family: var(--iwiki-mono); user-select: all; }.query-code { color: var(--iwiki-primary); font-size: 1.2rem; font-weight: 700; letter-spacing: .15em; }.success-actions { display: flex; align-items: center; justify-content: center; gap: 1rem; }.receipt-link { color: var(--iwiki-primary); text-decoration: none; }.source-hint { margin: 0 0 .5rem !important; padding: .45rem .65rem; border-radius: var(--iwiki-radius); background: #eef4ff; color: #1d4ed8; font-size: .8rem; }.source-actions { margin-top: .75rem; }.public-footer { padding: 1rem; color: var(--iwiki-muted-fg); text-align: center; font-size: .72rem; }
@media (max-width: 640px) { .public-main { padding: .75rem .65rem 2rem; }.form-intro { padding: 1.1rem; }.form-intro h1 { font-size: 1.25rem; }.submit-bar { align-items: stretch; flex-direction: column; }.success-card { padding: 1.25rem; }.success-actions { flex-direction: column; } }
</style>

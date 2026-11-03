<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { heritageApi } from './api';
import { useHeritageSession } from './store';
import { ROLE_LABEL } from './types';
import { evaluationSemesters, missingEvaluationLink, validEvaluationPeriod } from './evaluation-report';
import type { EvaluationReportFilter, EvaluationReportPreview } from './evaluation-report';

const props = defineProps<{ initialOrganizationId?: string }>();
const session = useHeritageSession();
const router = useRouter();
const semesters = evaluationSemesters();
const semester = ref(semesters[0]!.id);
const filter = reactive({ periodStart: semesters[0]!.periodStart, periodEnd: semesters[0]!.periodEnd, organizationId: '', departmentId: '' });
const dialog = ref<HTMLDialogElement>();
const preview = ref<EvaluationReportPreview>();
const confirmed = ref(false);
const busy = ref(false);
const error = ref('');
let revision = 0;
const departments = computed(() => session.departmentsOf(filter.organizationId));
const missingRows = computed(() => preview.value?.rows.filter(row => !row.evaluation) ?? []);
watch(() => [filter.periodStart, filter.periodEnd, filter.organizationId, filter.departmentId], () => {
  revision += 1;
  preview.value = undefined;
  confirmed.value = false;
}, { flush: 'sync' });
watch(() => filter.organizationId, () => { filter.departmentId = ''; }, { flush: 'sync' });
watch(() => session.state.isTeacher, allowed => {
  if (!allowed) { revision += 1; preview.value = undefined; confirmed.value = false; dialog.value?.close(); }
});
onBeforeUnmount(() => { revision += 1; dialog.value?.close(); });
function chooseSemester() {
  const selected = semesters.find(item => item.id === semester.value);
  if (selected) { filter.periodStart = selected.periodStart; filter.periodEnd = selected.periodEnd; }
}
function dateChanged() { semester.value = 'custom'; }
function open() {
  if (!session.state.isTeacher || busy.value) return;
  filter.organizationId = props.initialOrganizationId || '';
  filter.departmentId = '';
  preview.value = undefined;
  confirmed.value = false;
  error.value = '';
  dialog.value?.showModal();
}
function close() { if (!busy.value) dialog.value?.close(); }
function currentFilter(): EvaluationReportFilter {
  return { periodStart: filter.periodStart, periodEnd: filter.periodEnd, ...(filter.organizationId ? { organizationId: filter.organizationId } : {}), ...(filter.departmentId ? { departmentId: filter.departmentId } : {}) };
}
async function createReport(allowIncomplete: boolean, captured: EvaluationReportFilter, version: number) {
  const report = await heritageApi.createEvaluationReport({ ...captured, allowIncomplete });
  if (version !== revision || !session.state.isTeacher) return;
  dialog.value?.close();
  await router.push({ name: 'bluehub-evaluation-report', params: { reportId: report.id } });
}
async function checkAndGenerate() {
  if (busy.value || !session.state.isTeacher) return;
  error.value = '';
  if (!validEvaluationPeriod(filter.periodStart, filter.periodEnd)) { error.value = '请填写有效的考核期间，结束日期不能早于开始日期。'; return; }
  const version = revision;
  const captured = currentFilter();
  preview.value = undefined;
  confirmed.value = false;
  busy.value = true;
  try {
    const result = await heritageApi.previewEvaluationReport(captured);
    if (version !== revision || !session.state.isTeacher) return;
    preview.value = result;
    if (result.missing === 0) await createReport(false, captured, version);
  } catch (cause) {
    if (version === revision) error.value = cause instanceof Error ? cause.message : '检查失败，请重试。';
  } finally { busy.value = false; }
}
async function generateIncomplete() {
  if (busy.value || !session.state.isTeacher || !preview.value?.missing || !confirmed.value) return;
  const version = revision;
  busy.value = true;
  error.value = '';
  try { await createReport(true, currentFilter(), version); }
  catch (cause) { if (version === revision) error.value = cause instanceof Error ? cause.message : '生成失败，请重试。'; }
  finally { busy.value = false; }
}
</script>

<template>
  <template v-if="session.state.isTeacher">
    <button class="bh-button" type="button" @click="open">一键导出表格</button>
    <RouterLink class="bh-button is-soft" :to="{ name: 'bluehub-evaluation-reports' }">导出记录</RouterLink>
    <dialog ref="dialog" class="evaluation-export-dialog" aria-modal="true" aria-labelledby="evaluation-export-title" @cancel.prevent="close">
      <form class="export-form" @submit.prevent="checkAndGenerate">
        <header class="export-heading"><div><p class="bh-eyebrow">Evaluation Export</p><h2 id="evaluation-export-title">导出教师评价汇总</h2></div><button type="button" class="export-close" aria-label="关闭导出设置" :disabled="busy" @click="close">×</button></header>
        <p class="export-hint">按任职与考核期间逐条检查；生成后保存本次汇总，可在导出记录中再次下载。</p>
        <fieldset class="export-settings" :disabled="busy">
          <label class="bh-field">学期<select v-model="semester" class="bh-input" @change="chooseSemester"><option v-for="(item, index) in semesters" :key="item.id" :value="item.id">{{ item.label }}{{ index === 0 ? '（当前学期）' : '' }}</option><option value="custom">自定义期间</option></select></label>
          <div class="export-grid"><label class="bh-field">期间开始<input v-model="filter.periodStart" class="bh-input" type="date" required @input="dateChanged"></label><label class="bh-field">期间结束<input v-model="filter.periodEnd" class="bh-input" type="date" required @input="dateChanged"></label></div>
          <div class="export-grid"><label class="bh-field">组织<select v-model="filter.organizationId" class="bh-input"><option value="">全部组织</option><option v-for="org in session.state.organizations" :key="org.id" :value="org.id">{{ org.name }}</option></select></label><label class="bh-field">部门<select v-model="filter.departmentId" class="bh-input" :disabled="!filter.organizationId"><option value="">全部部门</option><option v-for="dept in departments" :key="dept.id" :value="dept.id">{{ dept.name }}</option></select></label></div>
        </fieldset>
        <section v-if="preview && preview.missing" class="missing-section" aria-labelledby="missing-evaluations-title">
          <h3 id="missing-evaluations-title">还有 {{ preview.missing }} 条任职未评价</h3>
          <p>本期共 {{ preview.total }} 条任职，已评价 {{ preview.evaluated }} 条。请逐项补评，或明确确认后保留「未评价」生成汇总。</p>
          <div class="export-table-scroll" tabindex="0" aria-label="漏评任职列表"><table><thead><tr><th>姓名</th><th>组织</th><th>部门</th><th>任职</th><th>操作</th></tr></thead><tbody><tr v-for="row in missingRows" :key="row.membershipId"><td>{{ row.name }}</td><td>{{ row.organizationName }}</td><td>{{ row.departmentName || '组织级' }}</td><td>{{ ROLE_LABEL[row.role] }}</td><td><RouterLink :to="missingEvaluationLink(row, preview)" @click="close">去评价 ↗</RouterLink></td></tr></tbody></table></div>
          <label class="export-confirm"><input v-model="confirmed" type="checkbox" :disabled="busy">我已确认漏评名单，允许将未评价任职计入本次汇总。</label>
        </section>
        <p class="export-hint">历史档案评级（不计本期考核）将单独列出，不计入本期已评价和漏评数量。</p>
        <p v-if="error" class="bh-error" role="alert">{{ error }}</p>
        <footer class="export-actions"><button class="bh-button is-soft" type="button" :disabled="busy" @click="close">取消</button><button v-if="preview?.missing" class="bh-button is-primary" type="button" :disabled="busy || !confirmed" @click="generateIncomplete">{{ busy ? '正在生成…' : '仍生成汇总' }}</button><button class="bh-button" :class="{ 'is-primary': !preview?.missing }" type="submit" :disabled="busy">{{ busy ? '正在检查并生成…' : (preview?.missing ? '重新检查' : '检查并生成') }}</button></footer>
      </form>
    </dialog>
  </template>
</template>

<style scoped>
.evaluation-export-dialog{position:fixed;inset:0;margin:auto;width:min(780px,calc(100vw - 32px));max-width:calc(100vw - 32px);max-height:calc(100dvh - 32px);padding:0;overflow:auto;box-sizing:border-box;border:1px solid var(--bh-line);border-radius:14px;background:#fff;color:var(--bh-ink)}
.evaluation-export-dialog::backdrop{background:#142b4060;backdrop-filter:blur(3px)}
.export-form{padding:24px;display:grid;gap:18px}.export-heading{display:flex;align-items:start;justify-content:space-between;gap:12px}.export-heading h2{font-size:22px;margin:4px 0 0}.export-close{background:transparent;border:0;color:var(--bh-muted);font-size:28px;cursor:pointer}.export-hint,.missing-section p{font-size:12px;line-height:1.8;color:var(--bh-muted);margin:0}.export-settings{border:0;margin:0;padding:0;display:grid;gap:14px;min-width:0}.export-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px}.export-grid label,.export-settings>label{min-width:0}.export-settings select,.export-settings input{width:100%;box-sizing:border-box;min-width:0}.missing-section{padding:16px;border:1px solid #ead7b5;border-radius:10px;background:#fffaf1;display:grid;gap:12px}.missing-section h3{font-size:17px;margin:0;color:#936324}.export-table-scroll{overflow-x:auto;max-height:280px}.export-table-scroll table{border-collapse:collapse;width:100%;font-size:12px;white-space:nowrap}.export-table-scroll th,.export-table-scroll td{padding:10px 12px;text-align:left;border-bottom:1px solid #eadfcf}.export-table-scroll th{position:sticky;top:0;background:#fffaf1}.export-confirm{display:flex;align-items:start;gap:8px;font-size:12px;line-height:1.8}.export-confirm input{margin-top:5px;flex-shrink:0}.export-actions{display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap}.export-table-scroll a{color:var(--bh-teal)}
:global(body:has(.evaluation-export-dialog[open])){overflow:hidden}
@media(max-width:560px){.export-form{padding:18px}.export-grid{grid-template-columns:minmax(0,1fr)}.export-actions .bh-button{flex:1}.evaluation-export-dialog{width:calc(100vw - 20px);max-width:calc(100vw - 20px);max-height:calc(100dvh - 20px)}}
</style>

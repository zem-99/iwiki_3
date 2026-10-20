<script setup lang="ts">
import { archiveLabel } from './archive-display';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { heritageApi, formatDate } from './api';
import { useHeritageSession } from './store';
import { ROLE_LABEL } from './types';
import { saveEvaluationWorkbook } from './evaluation-report';
import type { EvaluationReport, EvaluationReportSummary } from './evaluation-report';
import EvaluationExport from './EvaluationExport.vue';

const session = useHeritageSession();
const route = useRoute();
const reportId = computed(() => typeof route.params.reportId === 'string' ? route.params.reportId : '');
const report = ref<EvaluationReport>();
const history = ref<EvaluationReportSummary[]>([]);
const loading = ref(false);
const moreBusy = ref(false);
const hasMore = ref(false);
const error = ref('');
const historyError = ref('');
const downloadError = ref('');
const downloading = ref('');
let revision = 0;
const scopeLabel = (item: Pick<EvaluationReportSummary, 'organizationName' | 'departmentName'>) => [item.organizationName || '全部组织', item.departmentName || '全部部门'].join(' · ');
async function load() {
  const version = ++revision;
  const id = reportId.value;
  report.value = undefined;
  history.value = [];
  hasMore.value = false;
  error.value = '';
  historyError.value = '';
  downloadError.value = '';
  loading.value = true;
  try {
    if (!session.state.loaded) await session.loadSession();
    if (version !== revision) return;
    if (!session.state.loaded) throw new Error(session.state.error || '登录状态载入失败，请重试。');
    if (!session.state.isTeacher) return;
    if (id) {
      const result = await heritageApi.getEvaluationReport(id);
      if (version === revision && session.state.isTeacher) report.value = result;
    } else {
      const result = await heritageApi.listEvaluationReports(100, 0);
      if (version === revision && session.state.isTeacher) { history.value = result; hasMore.value = result.length === 100; }
    }
  } catch (cause) { if (version === revision) error.value = cause instanceof Error ? cause.message : '汇总记录载入失败，请重试。'; }
  finally { if (version === revision) loading.value = false; }
}
watch([reportId, () => session.state.loaded, () => session.state.isTeacher], load, { immediate: true, flush: 'sync' });
onBeforeUnmount(() => { revision += 1; });
async function loadMore() {
  if (moreBusy.value || loading.value || !hasMore.value || !session.state.isTeacher) return;
  const version = revision;
  moreBusy.value = true;
  historyError.value = '';
  try {
    const result = await heritageApi.listEvaluationReports(100, history.value.length);
    if (version !== revision || !session.state.isTeacher) return;
    history.value.push(...result);
    hasMore.value = result.length === 100;
  } catch (cause) { if (version === revision) historyError.value = cause instanceof Error ? cause.message : '更多记录载入失败，请重试。'; }
  finally { moreBusy.value = false; }
}
async function download(id: string) {
  if (downloading.value || !session.state.isTeacher) return;
  const version = revision;
  downloading.value = id;
  downloadError.value = '';
  try {
    const result = await heritageApi.downloadEvaluationWorkbook(id);
    if (version === revision && session.state.isTeacher) saveEvaluationWorkbook(result.blob, result.name);
  } catch (cause) { if (version === revision) downloadError.value = cause instanceof Error ? cause.message : 'Excel 下载失败，请重试。'; }
  finally { downloading.value = ''; }
}
</script>

<template>
  <div class="evaluation-report-page">
    <header class="library-heading"><div><p class="bh-eyebrow">Evaluation Reports</p><h1 class="bh-heading">{{ reportId ? '教师评价汇总' : '导出记录' }}</h1><p class="bh-lead">每次生成保存当时的评价快照；后续补评不会改变已生成的汇总。</p></div><div class="report-tools"><RouterLink class="bh-button is-soft" :to="{ name: 'bluehub-evaluations' }">返回评测记录</RouterLink><template v-if="session.state.isTeacher"><EvaluationExport /></template></div></header>
    <p v-if="loading" class="bh-empty" role="status">正在载入汇总记录…</p>
    <section v-else-if="error" class="bh-empty"><h2>汇总记录暂时无法载入</h2><p class="bh-error" role="alert">{{ error }}</p><button class="bh-button" @click="load">重试</button></section>
    <section v-else-if="!session.state.isTeacher" class="bh-empty" role="alert"><h2>仅指导教师可查看导出记录</h2><p>请使用具有教师权限的账号查看和下载评价汇总。</p></section>
    <template v-else>
      <p v-if="downloadError" class="bh-error" role="alert">{{ downloadError }} 请再次点击下载重试。</p>
      <template v-if="report">
        <section class="report-summary bh-card" aria-label="汇总信息"><div><p class="report-period">{{ report.periodStart }} ~ {{ report.periodEnd }}</p><h2>{{ scopeLabel(report) }}</h2><p>由 {{ report.teacherName }} 生成于 {{ formatDate(report.createdAt) }}</p></div><button class="bh-button is-primary" :disabled="!!downloading" @click="download(report.id)">{{ downloading === report.id ? '正在下载…' : '下载 Excel（.xlsx）' }}</button><dl><div><dt>任职总数</dt><dd>{{ report.total }}</dd></div><div><dt>已评价</dt><dd>{{ report.evaluated }}</dd></div><div><dt>未评价</dt><dd>{{ report.missing }}</dd></div></dl></section>
        <section class="report-section"><h2>本期任职评价</h2><p>每条任职单独列出，评价期间显示实际采用的记录。</p><div v-if="report.rows.length" class="report-table-scroll" tabindex="0" aria-label="本期任职评价汇总表"><table><thead><tr><th>姓名</th><th>组织</th><th>部门</th><th>任职</th><th>任职时间</th><th>实际评价期间</th><th>评级</th><th>评语</th><th>评价教师</th><th>评价更新日期</th></tr></thead><tbody><tr v-for="row in report.rows" :key="row.membershipId"><td>{{ row.name }}</td><td>{{ row.organizationName }}</td><td>{{ row.departmentName || '组织级' }}</td><td>{{ ROLE_LABEL[row.role] }}</td><td>{{ formatDate(row.startedAt) }} ~ {{ row.endedAt ? formatDate(row.endedAt) : '至今' }}</td><td>{{ row.evaluation ? `${row.evaluation.periodStart} ~ ${row.evaluation.periodEnd}` : '—' }}</td><td><strong :class="{ 'report-missing': !row.evaluation }">{{ row.evaluation?.rating || '未评价' }}</strong></td><td class="report-comment">{{ row.evaluation?.comment || '—' }}</td><td>{{ row.evaluation?.teacherName || '—' }}</td><td>{{ row.evaluation ? formatDate(row.evaluation.updatedAt) : '—' }}</td></tr></tbody></table></div><p v-else class="bh-empty">本期没有符合条件的任职。</p></section>
        <section class="report-section"><h2>历史档案评级（不计本期考核）</h2><p>历史档案没有考核日期，单独保留，不计入本期已评价或漏评数量。</p><div v-if="report.archives.length" class="report-table-scroll" tabindex="0" aria-label="历史档案评级汇总表"><table><thead><tr><th>姓名</th><th>组织</th><th>部门</th><th>历史职务</th><th>届别</th><th>评级 / 教师 / 更新日期</th></tr></thead><tbody><tr v-for="(row, index) in report.archives" :key="`${row.personId}-${index}`"><td>{{ row.name }}</td><td>{{ row.organizationName }}</td><td>{{ row.departmentName || '组织级' }}</td><td>{{ archiveLabel(row.roleTitle) || '—' }}</td><td>{{ archiveLabel(row.termLabel) || '—' }}</td><td><div v-for="(rating, ratingIndex) in row.ratings" :key="ratingIndex" class="archive-report-rating">{{ rating.rating }} · {{ rating.teacherName }} · {{ formatDate(rating.updatedAt) }}</div><span v-if="!row.ratings.length">未评级</span></td></tr></tbody></table></div><p v-else class="bh-empty">没有符合条件的历史档案。</p></section>
      </template>
      <section v-else-if="!reportId" class="report-section" aria-label="历史导出记录"><div v-if="history.length" class="report-table-scroll" tabindex="0" aria-label="导出记录列表"><table><thead><tr><th>考核期间</th><th>组织与部门</th><th>任职 / 已评价 / 未评价</th><th>生成教师</th><th>生成日期</th><th>操作</th></tr></thead><tbody><tr v-for="item in history" :key="item.id"><td><RouterLink :to="{ name: 'bluehub-evaluation-report', params: { reportId: item.id } }">{{ item.periodStart }} ~ {{ item.periodEnd }}</RouterLink></td><td>{{ scopeLabel(item) }}</td><td>{{ item.total }} / {{ item.evaluated }} / {{ item.missing }}</td><td>{{ item.teacherName }}</td><td>{{ formatDate(item.createdAt) }}</td><td><div class="history-actions"><RouterLink class="bh-button is-soft" :to="{ name: 'bluehub-evaluation-report', params: { reportId: item.id } }">查看汇总</RouterLink><button class="bh-button" :disabled="!!downloading" @click="download(item.id)">{{ downloading === item.id ? '正在下载…' : '下载 Excel' }}</button></div></td></tr></tbody></table></div><div v-else class="bh-empty"><h2>暂无导出记录</h2><p>在评测记录中点击「一键导出表格」生成第一份汇总。</p></div><p v-if="historyError" class="bh-error" role="alert">{{ historyError }}</p><button v-if="hasMore" class="bh-button report-more" :disabled="moreBusy" @click="loadMore">{{ moreBusy ? '正在载入…' : '加载更多记录' }}</button></section>
    </template>
  </div>
</template>

<style scoped>
.report-tools{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.report-summary{padding:24px;display:flex;gap:24px;align-items:center;flex-wrap:wrap;margin-bottom:32px}.report-summary>div{flex:1}.report-summary h2{font-size:20px;margin:4px 0 8px}.report-summary p{font-size:12px;color:var(--bh-muted);line-height:1.8;margin:0}.report-summary .report-period{color:var(--bh-teal);font-size:14px}.report-summary dl{flex-basis:100%;display:flex;border-top:1px solid var(--bh-line);padding-top:18px;margin:0;gap:48px}.report-summary dt{font-size:12px;color:var(--bh-muted)}.report-summary dd{font-size:26px;margin:4px 0 0;color:var(--bh-ink)}.report-section{margin-bottom:32px;min-width:0}.report-section h2{font-size:20px;margin:0 0 8px}.report-section>p{font-size:12px;line-height:1.8;color:var(--bh-muted);margin-bottom:16px}.report-table-scroll{overflow:auto;max-width:100%;background:white;border:1px solid var(--bh-line);border-radius:12px}.report-table-scroll table{width:100%;border-collapse:collapse;font-size:12px;white-space:nowrap}.report-table-scroll th,.report-table-scroll td{padding:14px 16px;text-align:left;vertical-align:top;border-bottom:1px solid var(--bh-line)}.report-table-scroll th{background:var(--bh-bg);font-weight:600}.report-table-scroll tr:last-child td{border-bottom:0}.report-table-scroll .report-comment{white-space:pre-wrap;min-width:240px;max-width:420px;overflow-wrap:anywhere;line-height:1.8}.report-missing{color:#a36a22}.report-table-scroll a{color:var(--bh-teal)}.archive-report-rating+.archive-report-rating{margin-top:8px}.history-actions{display:flex;gap:8px}.report-more{display:block;margin:20px auto 0}.evaluation-report-page{min-width:0}
@media(max-width:600px){.report-summary{padding:18px;gap:18px}.report-summary dl{gap:28px}.report-summary>button{width:100%}.report-tools{width:100%}.report-tools .bh-button{flex:1;white-space:nowrap}.report-table-scroll th,.report-table-scroll td{padding:12px}}
</style>

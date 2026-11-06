<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { formatDateTime, partyApi, saveBlob } from './api';
import { usePartySession } from './store';
import { POLITICAL_STATUSES } from './types';
import type { CultivationSummary, CultivationSummaryItem } from './types';
import PartyIcon from './PartyIcon.vue';

const session = usePartySession();
const allowed = computed(() => session.state.role === 'teacher');
const summary = ref<CultivationSummary>();
const loading = ref(false);
const error = ref('');
const grade = ref('');
const classId = ref('');
const stage = ref('');
const eligibility = ref('');
const query = ref('');
const graduation = ref('current');
let revision = 0;
const labels = { eligible: '符合硬性要求', incomplete: '未达标', unconfigured: '未配置要求' };

async function load() {
  if (!allowed.value) return;
  const current = ++revision;
  loading.value = true;
  error.value = '';
  try {
    const result = await partyApi.cultivationSummary();
    if (current === revision && allowed.value) summary.value = result;
  } catch (cause) {
    if (current === revision) error.value = cause instanceof Error ? cause.message : '培养汇总载入失败，请重试。';
  } finally { if (current === revision) loading.value = false; }
}
watch(() => [session.state.loaded, session.state.role, session.state.user.id], () => {
  revision++;
  summary.value = undefined;
  error.value = '';
  loading.value = false;
  if (session.state.loaded && allowed.value) void load();
}, { immediate: true });
watch([grade, graduation], () => { classId.value = ''; });
watch(graduation, () => { grade.value = ''; });

const inScope = computed(() => (summary.value?.items ?? []).filter(item => graduation.value === 'all' || item.graduated === (graduation.value === 'graduated')));
const grades = computed(() => [...new Set(inScope.value.map(item => item.grade))]);
const gradeItems = computed(() => inScope.value.filter(item => !grade.value || item.grade === grade.value));
const classes = computed(() => [...new Map(gradeItems.value.map(item => [item.classId, { id: item.classId, label: `${item.grade} · ${item.className}` }])).values()]);
const filtered = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  return gradeItems.value.filter(item => (!classId.value || item.classId === classId.value) &&
    (!stage.value || item.politicalStatus === stage.value) && (!eligibility.value || item.eligibility === eligibility.value) &&
    (!keyword || `${item.name} ${item.studentNo}`.toLocaleLowerCase().includes(keyword)));
});
const groups = computed(() => [...new Set(filtered.value.map(item => item.grade))].map(value => ({
  grade: value, items: filtered.value.filter(item => item.grade === value),
})));
const counts = computed(() => ({
  total: filtered.value.length,
  eligible: filtered.value.filter(item => item.eligibility === 'eligible').length,
  incomplete: filtered.value.filter(item => item.eligibility === 'incomplete').length,
  unconfigured: filtered.value.filter(item => item.eligibility === 'unconfigured').length,
}));
function cultureLabel(item: CultivationSummaryItem) {
  const culture = item.progress.culture;
  if (!culture) return '—';
  if (culture.targetMonths === 0) return '无时长要求';
  return culture.months === null ? `缺少起始节点 / 要求 ${culture.targetMonths} 个月` : `${culture.months} / ${culture.targetMonths} 个月`;
}
function exportCsv() {
  if (!allowed.value || !filtered.value.length) return;
  const cell = (value: unknown) => {
    const text = String(value ?? '');
    return `"${(/^[=+@\-\t\r\n]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
  };
  const rows: unknown[][] = [['年级', '班级', '姓名', '学号', '当前阶段', '理论学时', '要求学时', '志愿时长', '要求志愿时长', '培养月数', '要求培养月数', '硬性要求状态', '老师评价']];
  for (const item of filtered.value) rows.push([
    item.grade, item.className, item.name, item.studentNo ? `'${item.studentNo}` : '', item.politicalStatus,
    item.studyHours, item.progress.study?.target ?? '', item.volunteerHours, item.progress.volunteer?.target ?? '',
    item.progress.culture?.months ?? '', item.progress.culture?.targetMonths ?? '', labels[item.eligibility], item.verdict ?? '待评价',
  ]);
  saveBlob(new Blob(['\uFEFF', rows.map(row => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), `培养情况汇总-${summary.value!.generatedAt.slice(0, 10)}.csv`);
}
</script>

<template>
  <section class="cultivation-summary">
    <div v-if="session.state.loaded && !allowed" class="pa-empty"><h1>仅老师和管理员可查看培养汇总</h1><RouterLink :to="{name:'party-organization'}">返回党团组织</RouterLink></div>
    <template v-else-if="allowed">
      <header class="pa-section-head summary-head">
        <div><h1 class="pa-heading">培养情况汇总</h1><p class="pa-lead">按年级、班级查看成员当前阶段与下一阶段培养所需的硬性条件。</p></div>
        <div class="summary-actions"><button class="pa-button" :disabled="loading" @click="load">刷新</button><button class="pa-button is-primary" :disabled="loading || !filtered.length" @click="exportCsv"><PartyIcon name="download" :size="15"/>导出汇总表</button></div>
      </header>
      <p v-if="error" class="pa-error" role="alert">{{error}} <button class="pa-button" @click="load">重试</button></p>
      <p v-if="loading" class="pa-empty" role="status">正在汇总培养情况…</p>
      <template v-else-if="summary">
        <div class="summary-scope">
          <div class="summary-grades" aria-label="筛选年级"><button class="pa-button" :class="{'is-primary':!grade}" :aria-pressed="!grade" @click="grade=''">全部年级</button><button v-for="value in grades" :key="value" class="pa-button" :class="{'is-primary':grade===value}" :aria-pressed="grade===value" @click="grade=value">{{value}}</button></div>
          <label class="pa-field"><span class="pa-sr-only">班级范围</span><select v-model="graduation" class="pa-input" aria-label="班级范围"><option value="current">在校班级</option><option value="graduated">已毕业班级</option><option value="all">全部班级</option></select></label>
          <small>统计时间：{{formatDateTime(summary.generatedAt)}}</small>
        </div>
        <div class="summary-counters" aria-label="当前筛选统计">
          <article class="pa-card"><span>当前筛选人数</span><strong>{{counts.total}}</strong><small>按下方筛选条件统计</small></article>
          <article class="pa-card is-eligible"><span>符合硬性要求</span><strong>{{counts.eligible}}</strong><small>学时、志愿时长及培养时长均达标</small></article>
          <article class="pa-card is-incomplete"><span>未达标</span><strong>{{counts.incomplete}}</strong><small>至少一项硬性条件未满足</small></article>
          <article class="pa-card"><span>未配置要求</span><strong>{{counts.unconfigured}}</strong><small>该阶段尚无量化要求</small></article>
        </div>
        <section class="pa-card summary-detail" aria-label="成员培养明细">
          <header class="summary-detail-head"><h2>成员培养明细</h2><RouterLink :to="{name:'party-review',query:{tab:'stages'}}">查看培养要求 ↗</RouterLink></header>
          <div class="summary-filters">
            <select v-model="classId" class="pa-input" aria-label="筛选班级"><option value="">全部班级</option><option v-for="item in classes" :key="item.id" :value="item.id">{{item.label}}</option></select>
            <select v-model="stage" class="pa-input" aria-label="筛选培养阶段"><option value="">全部培养阶段</option><option v-for="value in POLITICAL_STATUSES" :key="value" :value="value">{{value}}</option></select>
            <select v-model="eligibility" class="pa-input" aria-label="筛选达标状态"><option value="">全部达标状态</option><option v-for="(label,key) in labels" :key="key" :value="key">{{label}}</option></select>
            <input v-model="query" type="search" class="pa-input" aria-label="搜索姓名或学号" placeholder="搜索姓名 / 学号">
          </div>
          <div v-if="!filtered.length" class="pa-empty">暂无符合筛选条件的成员。</div>
          <div v-else class="summary-table-wrap">
            <table class="summary-table"><caption class="pa-sr-only">按年级分组、班级排序的成员培养情况</caption>
              <thead><tr><th scope="col">班级</th><th scope="col">姓名</th><th scope="col">当前阶段</th><th scope="col">理论学时</th><th scope="col">志愿时长</th><th scope="col">培养考察</th><th scope="col">硬性要求状态</th><th scope="col">操作</th></tr></thead>
              <tbody v-for="group in groups" :key="group.grade">
                <tr class="summary-group"><th colspan="8" scope="rowgroup">{{group.grade}} <span>{{group.items.length}} 人</span></th></tr>
                <tr v-for="item in group.items" :key="item.userId">
                  <td>{{item.className}}</td><th scope="row"><span>{{item.name}}</span><small>{{item.studentNo || '未填写学号'}}</small></th><td>{{item.politicalStatus}}</td>
                  <td><template v-if="item.progress.study"><span>{{item.studyHours}} / {{item.progress.study.target}} 学时</span><meter :value="item.progress.study.target===0?1:item.studyHours" :max="Math.max(1,item.progress.study.target)" :aria-label="`${item.name}理论学时`" /></template><span v-else>{{item.studyHours}} 学时<small>未配置要求</small></span></td>
                  <td><template v-if="item.progress.volunteer"><span>{{item.volunteerHours}} / {{item.progress.volunteer.target}} 小时</span><meter :value="item.progress.volunteer.target===0?1:item.volunteerHours" :max="Math.max(1,item.progress.volunteer.target)" :aria-label="`${item.name}志愿时长`" /></template><span v-else>{{item.volunteerHours}} 小时<small>未配置要求</small></span></td>
                  <td>{{cultureLabel(item)}}</td><td><span class="summary-status" :class="`is-${item.eligibility}`">{{labels[item.eligibility]}}</span><small>老师评价：{{item.verdict ?? '待评价'}}</small></td>
                  <td><RouterLink :to="{name:'party-member',params:{userId:item.userId}}">查看详情 ↗</RouterLink></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <p class="summary-note">仅统计审核通过的记录。培养月数沿用个人进度规则，以已审核的“确定为入党积极分子”节点起算。硬性条件达标不替代老师的培养评价。<RouterLink :to="{name:'party-review',query:{tab:'stages'}}">调整培养要求</RouterLink></p>
      </template>
    </template>
  </section>
</template>

<style scoped>
.cultivation-summary{max-width:1500px;margin:0 auto}.summary-head{align-items:flex-start}.summary-actions{display:flex;gap:10px;flex-shrink:0}.summary-scope,.summary-grades{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.summary-scope{margin-bottom:18px}.summary-scope .pa-field{margin:0}.summary-scope .pa-input{width:auto;min-width:130px}.summary-scope>small{margin-left:auto;color:var(--pa-muted)}.summary-counters{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-bottom:22px}.summary-counters .pa-card{padding:18px;border-top:3px solid var(--pa-line)}.summary-counters span,.summary-counters small{display:block;color:var(--pa-muted);font-size:12px}.summary-counters strong{display:block;font-size:30px;line-height:1.3;margin:7px 0;font-variant-numeric:tabular-nums}.summary-counters .is-eligible{border-top-color:#348260}.summary-counters .is-eligible strong{color:#28714f}.summary-counters .is-incomplete{border-top-color:#c99536}.summary-counters .is-incomplete strong{color:#996720}.summary-detail{padding:22px}.summary-detail-head{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:16px}.summary-detail-head h2{font-size:18px}.summary-detail a,.summary-note a{color:var(--pa-red)}.summary-detail-head a{font-size:12px}.summary-filters{display:grid;grid-template-columns:1.2fr 1fr 1fr 1.3fr;gap:10px;margin-bottom:18px}.summary-table-wrap{overflow-x:auto}.summary-table{width:100%;border-collapse:collapse;text-align:left;font-size:12px;min-width:1000px}.summary-table th,.summary-table td{padding:14px 12px;border-bottom:1px solid var(--pa-line);vertical-align:middle}.summary-table thead{background:#faf7f5;color:var(--pa-muted)}.summary-table thead th{font-weight:500;white-space:nowrap}.summary-table tbody th[scope=row]{font-weight:500}.summary-table small{display:block;color:var(--pa-muted);font-weight:400;font-size:11px;margin-top:4px}.summary-group th{background:var(--pa-soft);color:var(--pa-red);font-weight:600;padding-block:9px}.summary-group span{font-size:11px;font-weight:400;margin-left:8px}.summary-table meter{display:block;width:95px;height:7px;margin-top:6px;accent-color:#348260}.summary-status{display:inline-block;border-radius:4px;padding:3px 8px;background:#edf0f4;color:var(--pa-muted);white-space:nowrap}.summary-status.is-eligible{background:#e8f4ed;color:#28714f}.summary-status.is-incomplete{background:#fff3df;color:#996720}.summary-note{margin-top:16px;color:var(--pa-muted);font-size:12px;line-height:1.9}.summary-note a{margin-left:8px}@media(max-width:1100px){.summary-head{flex-wrap:wrap}.summary-counters{grid-template-columns:repeat(2,minmax(0,1fr))}.summary-filters{grid-template-columns:repeat(2,minmax(0,1fr))}.summary-scope>small{margin-left:0}}@media(max-width:500px){.summary-detail{padding:14px}.summary-counters{gap:8px}.summary-counters .pa-card{padding:12px}.summary-filters{grid-template-columns:1fr}.summary-detail-head{align-items:flex-start}.summary-actions{flex-wrap:wrap}.summary-grades{gap:5px}}
</style>

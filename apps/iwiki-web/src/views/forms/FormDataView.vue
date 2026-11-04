<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import FormAttachmentActions from '@/components/forms/FormAttachmentActions.vue';
import { formApi } from '@/services/form-api';
import type { AnswerValue, FormDetail, FormQuestion, FormResponse, ManagementField, ResponseDetail, TargetData } from '@/types/form';

const route = useRoute();
const router = useRouter();
const formId = String(route.params.id);
const form = ref<FormDetail>();
const items = ref<FormResponse[]>([]);
const fields = ref<ManagementField[]>([]);
const questions = ref<FormQuestion[]>([]);
const stats = ref<Record<string, any>>();
const targets = ref<TargetData>();
const tab = ref<'responses' | 'statistics' | 'targets'>('responses');
const loading = ref(true);
const error = ref('');
const notice = ref('');
const query = ref('');
const filterField = ref('');
const filterValue = ref('');
const sort = ref('createdAt');
const order = ref('desc');
const selected = ref<string[]>([]);
const detail = ref<ResponseDetail>();
const showField = ref(false);
const fieldForm = ref({ name: '', type: 'text', options: '待定、通过、淘汰', defaultValue: '', position: 'end' as 'end' | number });
const batchField = ref('');
const batchValue = ref('');
const busy = ref(false);
const targetStatus = ref('');
const statusLabels = { none: '无需审批', pending: '审批中', approved: '已通过', rejected: '已驳回', returned: '退回修改' };
const matchLabels = { none: '无名单', matched: '已匹配', unmatched: '待核实', duplicate: '重复提交' };
const actionLabels = { submit: '提交', approve: '通过', reject: '驳回', return: '退回', resubmit: '重新提交' };
const filterOptions = computed(() => {
  if (filterField.value === 'approvalStatus') return Object.entries(statusLabels).map(([value, label]) => ({ value, label }));
  if (filterField.value === 'matchStatus') return Object.entries(matchLabels).map(([value, label]) => ({ value, label }));
  const field = fields.value.find((item) => item.id === filterField.value);
  if (field?.type === 'single') return field.options.map((value) => ({ value, label: value }));
  const question = questions.value.find((item) => item.id === filterField.value);
  return question?.options.map((value) => ({ value, label: value })) ?? [];
});
const currentBatchField = computed(() => fields.value.find((item) => item.id === batchField.value));
const allSelected = computed(() => items.value.length > 0 && items.value.every((item) => selected.value.includes(item.id)));
const maxDaily = computed(() => Math.max(1, ...(stats.value?.daily ?? []).map((item: any) => item.count)));

function params(): Record<string, string> {
  const result: Record<string, string> = { sort: sort.value, order: order.value };
  if (query.value.trim()) result.q = query.value.trim();
  if (filterField.value) { result.fieldId = filterField.value; result.value = filterValue.value; }
  return result;
}
async function loadResponses() {
  const result = await formApi.responses(formId, params());
  items.value = result.items; fields.value = result.fields; questions.value = result.questions; selected.value = [];
}
async function load() {
  loading.value = true; error.value = '';
  try { [form.value] = await Promise.all([formApi.detail(formId), loadResponses()]); }
  catch (e) { error.value = e instanceof Error ? e.message : '加载失败'; }
  finally { loading.value = false; }
  // 来自组队报名汇总：?focus=<responseId> 直接打开该答卷详情。
  const focus = typeof route.query.focus === 'string' ? route.query.focus : '';
  if (focus) await openDetail(focus);
}
async function switchTab(next: typeof tab.value) {
  tab.value = next; error.value = '';
  try {
    if (next === 'statistics') stats.value = await formApi.statistics(formId);
    if (next === 'targets') targets.value = await formApi.targets(formId, targetStatus.value);
  } catch (e) { error.value = e instanceof Error ? e.message : '加载失败'; }
}
async function openDetail(responseId: string) {
  try { detail.value = await formApi.response(formId, responseId); }
  catch (e) { error.value = e instanceof Error ? e.message : '答卷加载失败'; }
}
function display(value: AnswerValue | undefined): string {
  if (value === undefined || value === null) return '—';
  if (Array.isArray(value)) return value.map((item) => typeof item === 'string' ? item : item.name).join('、') || '—';
  return String(value);
}
function toggleAll() { selected.value = allSelected.value ? [] : items.value.map((item) => item.id); }
async function addField() {
  if (!fieldForm.value.name.trim()) return;
  busy.value = true;
  try {
    fields.value = await formApi.addField(formId, { name: fieldForm.value.name, type: fieldForm.value.type, options: fieldForm.value.type === 'single' ? fieldForm.value.options.split(/[、,，]/).map((v) => v.trim()).filter(Boolean) : [], defaultValue: fieldForm.value.defaultValue, position: fieldForm.value.position });
    showField.value = false; fieldForm.value.name = ''; notice.value = '管理字段已添加，历史答卷已应用默认值';
  } catch (e) { error.value = e instanceof Error ? e.message : '新增字段失败'; }
  finally { busy.value = false; }
}
async function updateManagement(responseIds: string[], fieldId: string, value: string) {
  if (!responseIds.length || !fieldId) return;
  busy.value = true; error.value = '';
  try {
    const result = await formApi.updateManagement(formId, responseIds, fieldId, value);
    items.value = result.items; fields.value = result.fields; questions.value = result.questions; selected.value = []; notice.value = `已更新 ${responseIds.length} 份答卷，并记录修改日志`;
    if (detail.value) detail.value = await formApi.response(formId, detail.value.id);
  } catch (e) { error.value = e instanceof Error ? e.message : '修改失败'; }
  finally { busy.value = false; }
}
async function exportData() {
  try { await formApi.exportResponses(formId, params()); notice.value = '已导出当前筛选结果（包含原始答卷和管理字段）'; }
  catch (e) { error.value = e instanceof Error ? e.message : '导出失败'; }
}
async function importTargetFile(event: Event) {
  const input = event.target as HTMLInputElement; const file = input.files?.[0]; input.value = '';
  if (!file) return;
  if (targets.value?.summary.total && !window.confirm('重新导入会替换现有目标名单，并重新匹配全部答卷。确定继续吗？')) return;
  busy.value = true;
  try { targets.value = await formApi.importTargets(formId, file); notice.value = '名单已导入并完成匹配'; }
  catch (e) { error.value = e instanceof Error ? e.message : '名单导入失败'; }
  finally { busy.value = false; }
}
async function filterTargets() { targets.value = await formApi.targets(formId, targetStatus.value); }
function formatDate(value: string) { return new Date(value).toLocaleString('zh-CN'); }
onMounted(load);
</script>

<template>
  <div class="data-page">
    <header class="data-head"><div><button @click="router.push({ name: 'forms' })">← 我的表单</button><h1>{{ form?.title ?? '表单数据' }}</h1><p>{{ items.length }} 份答卷<template v-if="form?.publishedVersion"> · 当前发布 v{{ form.publishedVersion }}</template></p></div><div><SlButton size="sm" variant="secondary" @click="router.push({ name: 'form-edit', params: { id: formId } })">编辑表单</SlButton><SlButton v-if="form?.permissions.export" size="sm" @click="exportData">导出 Excel</SlButton></div></header>
    <div class="data-tabs"><button :class="{ active: tab === 'responses' }" @click="switchTab('responses')">答卷数据</button><button :class="{ active: tab === 'statistics' }" @click="switchTab('statistics')">基础统计</button><button :class="{ active: tab === 'targets' }" @click="switchTab('targets')">实名名单</button></div>
    <p v-if="error" class="data-error">{{ error }}</p><p v-if="notice" class="data-notice">{{ notice }}</p><p v-if="loading" class="data-empty">加载中…</p>
    <template v-else-if="form">
      <main v-if="tab === 'responses'">
        <div class="data-toolbar"><input v-model="query" type="search" placeholder="搜索姓名、学号或任意回答" @keyup.enter="loadResponses" /><select v-model="filterField" @change="filterValue = ''"><option value="">筛选所有字段</option><optgroup label="原始题目"><option v-for="q in questions" :key="q.id" :value="q.id">{{ q.title }}</option></optgroup><optgroup label="管理字段"><option v-for="f in fields" :key="f.id" :value="f.id">{{ f.name }}</option></optgroup><option value="approvalStatus">审批状态</option><option value="matchStatus">名单状态</option></select><select v-if="filterOptions.length" v-model="filterValue"><option value="">全部选项</option><option v-for="option in filterOptions" :key="option.value" :value="option.value">{{ option.label }}</option></select><input v-else-if="filterField" v-model="filterValue" placeholder="精确匹配值" /><select v-model="sort"><option value="createdAt">按提交时间</option><option value="updatedAt">按更新时间</option><optgroup label="按字段排序"><option v-for="q in questions" :key="q.id" :value="q.id">{{ q.title }}</option><option v-for="f in fields" :key="f.id" :value="f.id">{{ f.name }}</option></optgroup></select><select v-model="order"><option value="desc">降序</option><option value="asc">升序</option></select><SlButton size="sm" variant="secondary" @click="loadResponses">查询</SlButton></div>
        <div class="management-bar"><SlButton v-if="form.permissions.manageFields" size="sm" variant="secondary" @click="showField = true">新增管理字段</SlButton><template v-if="fields.length && form.permissions.manageFields"><span>批量修改 {{ selected.length }} 份：</span><select v-model="batchField"><option value="">选择管理字段</option><option v-for="f in fields" :key="f.id" :value="f.id">{{ f.name }}</option></select><select v-if="currentBatchField?.type === 'single'" v-model="batchValue"><option value="">选择值</option><option v-for="option in currentBatchField.options" :key="option" :value="option">{{ option }}</option></select><input v-else v-model="batchValue" :type="currentBatchField?.type === 'date' ? 'date' : currentBatchField?.type === 'number' ? 'number' : 'text'" placeholder="填写新值" /><SlButton size="sm" :disabled="busy || !selected.length || !batchField" @click="updateManagement(selected, batchField, batchValue)">应用</SlButton></template></div>
        <SlEmpty v-if="!items.length" title="暂无符合条件的答卷" description="发布填写链接并收到答卷后，可在这里筛选、导出和维护管理字段。" />
        <div v-else class="response-table-wrap"><table class="response-table"><thead><tr><th><input type="checkbox" :checked="allSelected" aria-label="全选当前筛选结果" @change="toggleAll" /></th><th>回执 / 提交时间</th><th>状态</th><th v-for="q in questions" :key="q.id">{{ q.title }}</th><th v-for="f in fields" :key="f.id" class="management-column">[管理] {{ f.name }}</th><th>操作</th></tr></thead><tbody><tr v-for="item in items" :key="item.id"><td><input v-model="selected" type="checkbox" :value="item.id" :aria-label="`选择答卷 ${item.id}`" /></td><td><span class="receipt-id">{{ item.id }}</span><small>{{ formatDate(item.createdAt) }}</small></td><td><span>{{ statusLabels[item.approvalStatus] }}</span><small v-if="item.matchStatus !== 'none'">{{ matchLabels[item.matchStatus] }}</small></td><td v-for="q in questions" :key="q.id" class="answer-cell" :title="display(item.answers[q.id])">{{ display(item.answers[q.id]) }}</td><td v-for="f in fields" :key="f.id" class="management-column"><select v-if="f.type === 'single'" :value="item.management[f.id]" :disabled="!form.permissions.manageFields" @change="updateManagement([item.id], f.id, ($event.target as HTMLSelectElement).value)"><option value="">（空）</option><option v-for="option in f.options" :key="option" :value="option">{{ option }}</option></select><input v-else :value="item.management[f.id]" :disabled="!form.permissions.manageFields" :type="f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'" @change="updateManagement([item.id], f.id, ($event.target as HTMLInputElement).value)" /></td><td><button class="detail-link" @click="openDetail(item.id)">详情</button></td></tr></tbody></table></div>
      </main>
      <main v-else-if="tab === 'statistics'" class="stats-page"><template v-if="stats"><div class="stat-cards"><section><strong>{{ stats.total }}</strong><span>总提交数</span></section><section><strong>{{ stats.daily.at(-1)?.count ?? 0 }}</strong><span>最近有提交日</span></section><section><strong>{{ fields.length }}</strong><span>管理字段</span></section></div><section class="stats-section"><h2>每日提交趋势</h2><div v-if="stats.daily.length" class="daily-chart"><div v-for="day in stats.daily" :key="day.date"><span :style="{ height: `${Math.max(4, day.count / maxDaily * 120)}px` }"></span><small>{{ day.date.slice(5) }} · {{ day.count }}</small></div></div><p v-else class="data-empty">暂无提交数据</p></section><section v-for="question in stats.questions" :key="question.questionId" class="stats-section"><h2>{{ question.title }}</h2><div v-if="question.options" class="option-stats"><div v-for="option in question.options" :key="option.option"><span>{{ option.option }}</span><div><i :style="{ width: `${option.percent}%` }"></i></div><strong>{{ option.count }} 人 · {{ option.percent }}%</strong></div></div><div v-else-if="question.type === 'rating'" class="rating-stats"><strong>{{ question.average }} 分</strong><span v-for="item in question.distribution" :key="item.score">{{ item.score }} 分：{{ item.count }} 人</span></div><p v-else class="answered-count">已作答 {{ question.answered }} 份</p></section><section v-for="field in stats.management" :key="field.fieldId" class="stats-section"><h2>[管理] {{ field.name }}</h2><div class="management-stats"><span v-for="option in field.options" :key="option.option">{{ option.option }}<strong>{{ option.count }}</strong></span></div></section></template></main>
      <main v-else class="targets-page"><div class="target-actions"><label class="import-button">导入 Excel / CSV 名单<input type="file" accept=".xlsx,.csv" :disabled="busy" @change="importTargetFile" /></label><SlButton v-if="form.permissions.export" size="sm" variant="secondary" @click="formApi.exportTargets(formId)">导出未填名单</SlButton><select v-model="targetStatus" @change="filterTargets"><option value="">全部人员</option><option value="unfilled">仅未填</option><option value="filled">仅已填</option></select></div><p class="target-hint">名单需包含“姓名、学号”两列；信息不匹配或重复提交不计入已填。</p><div v-if="targets" class="stat-cards"><section><strong>{{ targets.summary.total }}</strong><span>目标人数</span></section><section><strong>{{ targets.summary.filled }}</strong><span>已填</span></section><section><strong>{{ targets.summary.unfilled }}</strong><span>未填</span></section><section><strong>{{ targets.summary.completionRate }}%</strong><span>完成率</span></section><section><strong>{{ targets.summary.pendingReview }}</strong><span>待核实答卷</span></section></div><div v-if="targets?.items.length" class="target-table"><table><thead><tr><th>姓名</th><th>学号</th><th>状态</th><th>提交时间</th><th>答卷</th></tr></thead><tbody><tr v-for="person in targets.items" :key="person.id"><td>{{ person.name }}</td><td>{{ person.studentId }}</td><td><span :class="person.status === 'filled' ? 'filled' : 'unfilled'">{{ person.status === 'filled' ? '已填写' : '未填写' }}</span></td><td>{{ person.submittedAt ? formatDate(person.submittedAt) : '—' }}</td><td><button v-if="person.responseId" class="detail-link" @click="openDetail(person.responseId)">查看</button><span v-else>—</span></td></tr></tbody></table></div><SlEmpty v-else title="尚未导入目标名单" description="导入姓名和学号后，系统会根据创建者指定的实名字段自动匹配。" /></main>
    </template>
    <SlModal :model-value="Boolean(detail)" title="答卷详情" width="760px" @update:model-value="detail = undefined"><div v-if="detail" class="response-detail"><div class="detail-meta"><span>回执：{{ detail.id }}</span><span>提交：{{ formatDate(detail.createdAt) }}</span><span>审批：{{ statusLabels[detail.approvalStatus] }}</span></div><section v-for="(q,index) in detail.questions" :key="q.id"><label>{{ index + 1 }}. {{ q.title }}</label><p>{{ display(detail.answers[q.id]) }}</p></section><section v-if="fields.length"><label>管理字段</label><div class="detail-management"><span v-for="f in fields" :key="f.id">{{ f.name }}：<strong>{{ detail.management[f.id] || '—' }}</strong></span></div></section><section v-if="detail.attachments.length"><label>附件</label><FormAttachmentActions :files="detail.attachments" mode="manager" /></section><section v-if="detail.managementAudit.length"><label>管理字段修改记录</label><div v-for="log in detail.managementAudit" :key="log.id" class="audit-row"><strong>{{ log.fieldName }}</strong>：{{ log.oldValue || '（空）' }} → {{ log.newValue || '（空）' }}<small>{{ log.actorName }} · {{ formatDate(log.createdAt) }}</small></div></section><section v-if="detail.approvalLogs.length"><label>审批记录</label><div v-for="log in detail.approvalLogs" :key="log.id" class="audit-row"><strong>{{ log.nodeName }} · {{ actionLabels[log.action] }}</strong><p v-if="log.comment">{{ log.comment }}</p><small>{{ log.actorName }} · {{ formatDate(log.createdAt) }}</small></div></section></div></SlModal>
    <SlModal :model-value="showField" title="新增管理字段" width="460px" @update:model-value="showField = false"><div class="field-form"><label>字段名称<input v-model="fieldForm.name" maxlength="100" placeholder="如：去留" /></label><label>字段类型<select v-model="fieldForm.type"><option value="text">文本</option><option value="number">数字</option><option value="single">单选</option><option value="date">日期</option></select></label><label>插入位置<select v-model="fieldForm.position"><option value="end">末尾</option><option :value="0">开头</option><option v-for="(field,index) in fields" :key="field.id" :value="index + 1">{{ field.name }}之后</option></select></label><label v-if="fieldForm.type === 'single'">选项（用顿号或逗号分隔）<input v-model="fieldForm.options" /></label><label>默认值（可选）<select v-if="fieldForm.type === 'single'" v-model="fieldForm.defaultValue"><option value="">（空）</option><option v-for="option in fieldForm.options.split(/[、,，]/).map((v) => v.trim()).filter(Boolean)" :key="option" :value="option">{{ option }}</option></select><input v-else v-model="fieldForm.defaultValue" /></label></div><template #footer><SlButton size="sm" variant="secondary" @click="showField = false">取消</SlButton><SlButton size="sm" :disabled="busy || !fieldForm.name.trim()" @click="addField">添加字段</SlButton></template></SlModal>
  </div>
</template>

<style scoped>
.data-page { width: 100%; max-width: 100%; padding: 1.25rem 1.25rem 3rem; }.data-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; max-width: var(--iwiki-content-wide); margin: auto; }.data-head>div:last-child { display: flex; gap: .5rem; }.data-head>div:first-child>button { padding: 0; border: 0; background: none; color: var(--iwiki-fg-secondary); cursor: pointer; }.data-head h1 { margin: .35rem 0; font-size: 1.35rem; }.data-head p { margin: 0; color: var(--iwiki-muted-fg); font-size: .78rem; }.data-tabs { display: flex; gap: .25rem; max-width: var(--iwiki-content-wide); margin: 1rem auto; border-bottom: 1px solid var(--iwiki-border); }.data-tabs button { padding: .55rem .8rem; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--iwiki-fg-secondary); cursor: pointer; }.data-tabs button.active { border-bottom-color: var(--iwiki-primary); color: var(--iwiki-primary); font-weight: 600; }.data-error,.data-notice { padding: .65rem .8rem; border-radius: var(--iwiki-radius); background: #fff1f0; color: #b42318; }.data-notice { background: #eaf8e8; color: #237804; }.data-empty { color: var(--iwiki-muted-fg); }.data-toolbar,.management-bar { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; margin-bottom: .65rem; }.data-toolbar input,.data-toolbar select,.management-bar input,.management-bar select,.target-actions select { padding: .45rem .55rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: var(--iwiki-card); color: var(--iwiki-fg); font: inherit; font-size: .75rem; }.data-toolbar>input:first-child { min-width: 14rem; flex: 1; }.management-bar { padding: .65rem; border-radius: var(--iwiki-radius); background: var(--iwiki-card); }.management-bar>span { color: var(--iwiki-fg-secondary); font-size: .75rem; }.response-table-wrap,.target-table { overflow: auto; max-height: calc(100vh - 18rem); border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); }.response-table,.target-table table { border-collapse: separate; border-spacing: 0; white-space: nowrap; font-size: .75rem; }.response-table th,.response-table td,.target-table th,.target-table td { max-width: 15rem; padding: .6rem .65rem; border-right: 1px solid var(--iwiki-border-subtle); border-bottom: 1px solid var(--iwiki-border-subtle); text-align: left; }.response-table th,.target-table th { position: sticky; top: 0; z-index: 2; background: var(--iwiki-muted); color: var(--iwiki-fg-secondary); font-weight: 500; }.response-table td:first-child,.response-table th:first-child { position: sticky; left: 0; z-index: 1; background: var(--iwiki-card); }.response-table th:first-child { z-index: 3; background: var(--iwiki-muted); }.response-table td small { display: block; margin-top: .25rem; color: var(--iwiki-muted-fg); }.receipt-id { font-family: var(--iwiki-mono); font-size: .68rem; }.answer-cell { overflow: hidden; text-overflow: ellipsis; }.management-column { background: #f8faff; }.management-column input,.management-column select { max-width: 10rem; padding: .3rem; border: 1px solid transparent; border-radius: 4px; background: transparent; font: inherit; }.management-column input:hover,.management-column select:hover,.management-column input:focus,.management-column select:focus { border-color: var(--iwiki-primary); background: var(--iwiki-card); }.detail-link { padding: 0; border: 0; background: none; color: var(--iwiki-primary); cursor: pointer; }.stat-cards { display: grid; grid-template-columns: repeat(auto-fit,minmax(8rem,1fr)); gap: .75rem; margin-bottom: 1rem; }.stat-cards section { display: grid; gap: .25rem; padding: 1rem; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); }.stat-cards strong { color: var(--iwiki-fg); font-size: 1.5rem; }.stat-cards span { color: var(--iwiki-fg-secondary); font-size: .75rem; }.stats-section { margin-bottom: 1rem; padding: 1rem 1.2rem; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); }.stats-section h2 { margin: 0 0 1rem; font-size: .9rem; }.daily-chart { display: flex; align-items: flex-end; gap: .65rem; min-height: 10rem; overflow-x: auto; }.daily-chart>div { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; min-width: 3.5rem; height: 10rem; }.daily-chart span { width: 1.5rem; border-radius: 3px 3px 0 0; background: var(--iwiki-primary); }.daily-chart small { margin-top: .4rem; color: var(--iwiki-muted-fg); }.option-stats { display: grid; gap: .65rem; }.option-stats>div { display: grid; grid-template-columns: minmax(6rem,1fr) 3fr minmax(7rem,auto); align-items: center; gap: .75rem; font-size: .78rem; }.option-stats>div>div { height: .5rem; border-radius: 999px; background: var(--iwiki-muted); }.option-stats i { display: block; height: 100%; border-radius: inherit; background: var(--iwiki-primary); }.option-stats strong { color: var(--iwiki-fg-secondary); font-weight: 400; text-align: right; }.rating-stats,.management-stats { display: flex; flex-wrap: wrap; gap: 1rem; }.rating-stats>strong { color: var(--iwiki-primary); font-size: 1.3rem; }.management-stats span { display: flex; gap: .6rem; padding: .6rem .8rem; border-radius: var(--iwiki-radius); background: var(--iwiki-muted); }.answered-count { color: var(--iwiki-fg-secondary); }.target-actions { display: flex; gap: .6rem; margin-bottom: .75rem; }.import-button { display: inline-flex; align-items: center; padding: .45rem .75rem; border-radius: var(--iwiki-radius); background: var(--iwiki-primary); color: white; font-size: .8rem; cursor: pointer; }.import-button input { position: absolute; width: 1px; opacity: 0; }.target-hint { color: var(--iwiki-fg-secondary); font-size: .78rem; }.target-table { max-height: none; }.target-table table { width: 100%; }.filled { color: #237804; }.unfilled { color: #ad6800; }.response-detail { max-height: 68vh; overflow: auto; }.detail-meta { display: flex; flex-wrap: wrap; gap: 1rem; margin-bottom: 1rem; color: var(--iwiki-muted-fg); font-size: .72rem; }.response-detail section { padding: .7rem 0; border-bottom: 1px solid var(--iwiki-border-subtle); }.response-detail section>label { color: var(--iwiki-fg-secondary); font-size: .78rem; font-weight: 600; }.response-detail section>p { margin-bottom: 0; line-height: 1.6; white-space: pre-wrap; }.detail-management { display: flex; flex-wrap: wrap; gap: .6rem; margin-top: .5rem; }.detail-management span { padding: .45rem .6rem; border-radius: var(--iwiki-radius); background: var(--iwiki-primary-soft); }.attachment-link { display: block; margin: .4rem 0; padding: 0; border: 0; background: none; color: var(--iwiki-primary); cursor: pointer; }.audit-row { margin-top: .5rem; padding: .55rem .65rem; border-radius: var(--iwiki-radius); background: var(--iwiki-muted); font-size: .78rem; }.audit-row small { display: block; margin-top: .25rem; color: var(--iwiki-muted-fg); }.audit-row p { margin: .35rem 0; }.field-form { display: grid; gap: .75rem; }.field-form label { display: grid; gap: .35rem; color: var(--iwiki-fg-secondary); font-size: .8rem; }.field-form input,.field-form select { padding: .5rem .6rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); font: inherit; }.field-form p { color: var(--iwiki-muted-fg); font-size: .75rem; line-height: 1.6; }
.data-page { max-width: var(--iwiki-content-wide); margin: 0 auto; }
.response-table { width: 100%; min-width: 48rem; }
.response-table,.target-table table { font-size: .8125rem; }
.data-head>div:first-child { min-width: 0; }
.data-head>div:last-child { flex: none; flex-wrap: wrap; justify-content: flex-end; }
.data-head :deep(.sl-button) { flex: none; white-space: nowrap; }
@media (max-width: 640px) { .data-page { padding: .75rem .65rem 2rem; }.data-head>div:last-child { justify-content: flex-start; }.data-head { display: block; }.data-head>div:last-child { margin-top: .75rem; }.data-toolbar>input:first-child { flex-basis: 100%; min-width: 0; }.management-bar { align-items: stretch; }.target-actions { flex-wrap: wrap; }.option-stats>div { grid-template-columns: 1fr; gap: .25rem; }.option-stats strong { text-align: left; } }
</style>

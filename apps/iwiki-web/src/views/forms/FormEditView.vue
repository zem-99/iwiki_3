<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import FormRenderer from '@/components/forms/FormRenderer.vue';
import { formApi } from '@/services/form-api';
import type { FormDetail, FormQuestion, QuestionType } from '@/types/form';

const route = useRoute();
const router = useRouter();
/** 嵌入模式：以弹窗形式在业务页面内打开（如组队广场的报名问卷），formId 由父组件传入。 */
const props = withDefaults(defineProps<{ formId?: string; embedded?: boolean }>(), { formId: '', embedded: false });
const emit = defineEmits<{ close: []; published: [{ shareToken: string }] }>();
const formId = props.formId || String(route.params.id);
const form = ref<FormDetail>();
const loading = ref(true);
const saving = ref(false);
const error = ref('');
const notice = ref('');
const tab = ref<'questions' | 'settings' | 'workflow' | 'collaborators'>('questions');
const selectedId = ref('');
const preview = ref(false);
const previewDevice = ref<'desktop' | 'mobile'>('desktop');
const previewAnswers = ref({});
const publishUrl = ref('');
/** 业务回流：从竞赛组队等模块进入时带上 return/label，发布后自动返回原流程。 */
const returnTo = computed(() => props.embedded ? '' : typeof route.query.return === 'string' ? route.query.return : '');
const flowLabel = computed(() => typeof route.query.label === 'string' ? route.query.label : '');
const fromModuleFlow = computed(() => props.embedded || (Boolean(returnTo.value) && (route.query.from === 'competition' || returnTo.value.includes('/competition'))));
let returnTimer: ReturnType<typeof setTimeout> | undefined;
function back() {
  if (props.embedded) { emit('close'); return; }
  if (returnTo.value) void router.push(returnTo.value);
  else void router.push({ name: 'forms' });
}
const users = ref<{ id: string; name: string }[]>([]);
const collaboratorId = ref('');
const expandedCollaborator = ref('');
const savingPermissions = ref('');
const draggedIndex = ref<number | null>(null);
const questionTypes: { type: QuestionType; label: string; icon: string }[] = [
  { type: 'single', label: '单选题', icon: '◉' }, { type: 'multiple', label: '多选题', icon: '☑' },
  { type: 'text', label: '单行填空', icon: '—' }, { type: 'textarea', label: '多行填空', icon: '▤' },
  { type: 'number', label: '数字', icon: '#' }, { type: 'date', label: '日期', icon: '□' },
  { type: 'rating', label: '评分', icon: '★' }, { type: 'file', label: '文件上传', icon: '↥' },
];
const selected = computed(() => form.value?.questions.find((question) => question.id === selectedId.value));
const textQuestions = computed(() => form.value?.questions.filter((question) => question.type === 'text' || question.type === 'textarea') ?? []);
const deadlineLocal = computed({ get: () => form.value?.settings.deadline ? toLocal(form.value.settings.deadline) : '', set: (value: string) => { if (form.value) form.value.settings.deadline = value ? new Date(value).toISOString() : null; } });
function toLocal(value: string) { const date = new Date(value); const offset = date.getTimezoneOffset() * 60000; return new Date(date.getTime() - offset).toISOString().slice(0, 16); }
function uid() { return crypto.randomUUID().replaceAll('-', '').slice(0, 16); }
function newQuestion(type: QuestionType): FormQuestion {
  const base: FormQuestion = { id: uid(), type, title: questionTypes.find((item) => item.type === type)?.label ?? '未命名题目', description: '', required: false, options: [] };
  if (type === 'single' || type === 'multiple') base.options = ['选项 1', '选项 2'];
  if (type === 'multiple') { base.minSelections = 0; base.maxSelections = 2; }
  if (type === 'text') base.maxLength = 200;
  if (type === 'textarea') base.maxLength = 2000;
  if (type === 'file') { base.maxFiles = 3; base.maxSizeMb = 10; base.allowedExtensions = ['pdf', 'doc', 'docx', 'png', 'jpg', 'jpeg', 'zip']; }
  return base;
}
function addQuestion(type: QuestionType) {
  if (!form.value || !form.value.canEdit) return;
  const question = newQuestion(type);
  const index = selected.value ? form.value.questions.indexOf(selected.value) + 1 : form.value.questions.length;
  form.value.questions.splice(index, 0, question);
  selectedId.value = question.id;
}
function duplicateQuestion(question: FormQuestion) {
  if (!form.value || !form.value.canEdit) return;
  const copy = { ...question, options: [...question.options], allowedExtensions: question.allowedExtensions ? [...question.allowedExtensions] : undefined, id: uid(), title: `${question.title}（副本）` };
  form.value.questions.splice(form.value.questions.indexOf(question) + 1, 0, copy);
  selectedId.value = copy.id;
}
function removeQuestion(question: FormQuestion) {
  if (!form.value || !form.value.canEdit || !window.confirm(`确定删除「${question.title}」吗？已发布的历史答卷仍保留原题目快照。`)) return;
  form.value.questions = form.value.questions.filter((item) => item.id !== question.id);
  if (selectedId.value === question.id) selectedId.value = form.value.questions[0]?.id ?? '';
}
function move(index: number, direction: number) {
  if (!form.value || !form.value.canEdit) return;
  const target = index + direction;
  if (target < 0 || target >= form.value.questions.length) return;
  const [question] = form.value.questions.splice(index, 1);
  form.value.questions.splice(target, 0, question!);
}
function drop(index: number) {
  if (draggedIndex.value === null || draggedIndex.value === index) return;
  const question = form.value?.questions.splice(draggedIndex.value, 1)[0];
  if (question) form.value?.questions.splice(index, 0, question);
  draggedIndex.value = null;
}
async function save(showMessage = true) {
  if (!form.value || !form.value.canEdit) return form.value;
  saving.value = true; error.value = '';
  try {
    form.value = await formApi.update(formId, {
      title: form.value.title, description: form.value.description, mode: form.value.mode,
      questions: form.value.questions, settings: form.value.settings, approvalNodes: form.value.approvalNodes,
      businessType: form.value.businessType, businessId: form.value.businessId,
    });
    if (!selectedId.value) selectedId.value = form.value.questions[0]?.id ?? '';
    if (showMessage) notice.value = '草稿已保存';
    return form.value;
  } catch (e) { error.value = e instanceof Error ? e.message : '保存失败'; return undefined; }
  finally { saving.value = false; }
}
async function publish() {
  if (!form.value) return;
  if (form.value.responseCount && !window.confirm('本次发布会生成新的题目版本，历史答卷仍保留原版本。确定继续发布吗？')) return;
  const saved = await save(false);
  if (!saved) return;
  try {
    const result = await formApi.publish(formId);
    form.value = await formApi.detail(formId);
    if (props.embedded) {
      notice.value = `已发布 v${result.version}`;
      emit('published', { shareToken: result.shareToken });
      return;
    }
    if (!returnTo.value) publishUrl.value = `${window.location.origin}${router.resolve({ name: 'form-fill', params: { token: result.shareToken } }).href}`;
    if (returnTo.value) {
      notice.value = `已发布 v${result.version}，3 秒后返回组队广场`;
      clearTimeout(returnTimer);
      returnTimer = setTimeout(() => { void router.push(returnTo.value); }, 3000);
    } else {
      notice.value = `已发布 v${result.version}`;
    }
  } catch (e) { error.value = e instanceof Error ? e.message : '发布失败'; }
}
async function copyPublishLink() {
  try { await navigator.clipboard.writeText(publishUrl.value); notice.value = '填写链接已复制'; }
  catch { window.prompt('复制填写链接', publishUrl.value); }
}
function addNode() { form.value?.approvalNodes.push({ name: `审批节点 ${(form.value?.approvalNodes.length ?? 0) + 1}`, approverId: '' }); }
async function addCollaborator() {
  if (!collaboratorId.value || !form.value) return;
  try { form.value.collaborators = await formApi.addCollaborator(formId, collaboratorId.value); collaboratorId.value = ''; notice.value = '协作管理者已添加'; }
  catch (e) { error.value = e instanceof Error ? e.message : '添加失败'; }
}
async function removeCollaborator(userId: string) {
  if (!form.value || !window.confirm('确定移除该协作管理者吗？')) return;
  try { await formApi.removeCollaborator(formId, userId); form.value.collaborators = form.value.collaborators.filter((item) => item.userId !== userId); }
  catch (e) { error.value = e instanceof Error ? e.message : '移除失败'; }
}
async function savePermissions(userId: string) {
  if (!form.value) return;
  const collaborator = form.value.collaborators.find((item) => item.userId === userId);
  if (!collaborator) return;
  savingPermissions.value = userId;
  try { form.value.collaborators = await formApi.updateCollaborator(formId, userId, collaborator.permissions); notice.value = '协作者权限已保存'; }
  catch (e) { error.value = e instanceof Error ? e.message : '权限保存失败'; }
  finally { savingPermissions.value = ''; }
}
onMounted(async () => {
  try {
    [form.value, users.value] = await Promise.all([formApi.detail(formId), formApi.users()]);
    selectedId.value = form.value.questions[0]?.id ?? '';
  } catch (e) { error.value = e instanceof Error ? e.message : '加载失败'; }
  finally { loading.value = false; }
});
onBeforeUnmount(() => clearTimeout(returnTimer));
</script>

<template>
  <div class="editor-page" :class="{ 'editor-page--embedded': embedded }">
    <header class="editor-head">
      <div class="editor-head__title"><button class="back" @click="back()">{{ embedded ? '✕ 关闭' : '← 返回' }}</button><input v-if="form" v-model="form.title" :disabled="!form.canEdit" maxlength="200" aria-label="表单标题" /></div>
      <div v-if="form" class="editor-head__actions"><span v-if="notice" class="notice">{{ notice }}</span><SlButton size="sm" variant="secondary" @click="preview = true">预览</SlButton><SlButton size="sm" variant="secondary" :disabled="saving || !form.canEdit" @click="save()">{{ saving ? '保存中…' : '保存草稿' }}</SlButton><SlButton size="sm" :disabled="saving || !form.canEdit" @click="publish">发布</SlButton></div>
    </header>
    <p v-if="error" class="editor-error">{{ error }}</p><p v-if="loading" class="editor-loading">加载中…</p>
    <template v-if="form">
      <div v-if="returnTo" class="editor-flow">
        <span>当前正在为组队帖《{{ flowLabel || '组队帖' }}》{{ form.status === 'draft' ? '创建' : '维护' }}报名问卷，发布成功后会自动返回组队广场。</span>
        <button type="button" @click="back()">立即返回</button>
      </div>
      <p v-if="!form.canEdit" class="editor-readonly">你是协作管理者，可以预览表单和管理答卷；只有创建者可以修改结构、发布和配置协作权限。</p>
      <div class="editor-tabs"><button :class="{ active: tab === 'questions' }" @click="tab = 'questions'">编辑题目</button><button :class="{ active: tab === 'settings' }" @click="tab = 'settings'">表单设置</button><button v-if="form.mode === 'approval'" :class="{ active: tab === 'workflow' }" @click="tab = 'workflow'">审批流程</button><button :class="{ active: tab === 'collaborators' }" @click="tab = 'collaborators'">协作管理</button></div>
      <div v-if="tab === 'questions'" class="editor-layout">
        <aside class="question-palette"><h2>添加题目</h2><button v-for="item in questionTypes" :key="item.type" :disabled="!form.canEdit" @click="addQuestion(item.type)"><span>{{ item.icon }}</span>{{ item.label }}</button></aside>
        <main class="question-list">
          <textarea v-model="form.description" class="form-description" :disabled="!form.canEdit" rows="2" maxlength="2000" placeholder="填写表单简介、目的和注意事项（可选）" />
          <SlEmpty v-if="!form.questions.length" title="从左侧添加第一道题目" description="支持八种基础题型，模板题目也可以自由删改。" />
          <article v-for="(question, index) in form.questions" :key="question.id" class="question-card" :class="{ selected: selectedId === question.id }" draggable="true" @click="selectedId = question.id" @dragstart="draggedIndex = index" @dragover.prevent @drop="drop(index)">
            <div class="question-card__top"><span class="drag-handle">⋮⋮</span><strong>{{ index + 1 }}. {{ question.title }}<span v-if="question.required" class="required">*</span></strong><span class="question-type">{{ questionTypes.find((item) => item.type === question.type)?.label }}</span></div>
            <p v-if="question.description">{{ question.description }}</p>
            <div v-if="question.options.length" class="question-options"><span v-for="option in question.options" :key="option">{{ question.type === 'single' ? '○' : '□' }} {{ option }}</span></div>
            <div v-else class="question-placeholder">{{ question.type === 'rating' ? '★ ★ ★ ★ ★' : question.type === 'file' ? '↥ 上传附件' : '填写者在此作答' }}</div>
            <div class="question-card__actions"><button :disabled="!form.canEdit || index === 0" @click.stop="move(index, -1)">上移</button><button :disabled="!form.canEdit || index === form.questions.length - 1" @click.stop="move(index, 1)">下移</button><button :disabled="!form.canEdit" @click.stop="duplicateQuestion(question)">复制</button><button class="danger" :disabled="!form.canEdit" @click.stop="removeQuestion(question)">删除</button></div>
          </article>
        </main>
        <aside class="question-settings">
            <h2>题目设置</h2><template v-if="selected">
            <label>题目标题<textarea v-model="selected.title" :disabled="!form.canEdit" rows="3" maxlength="500" /></label>
            <label>题目说明<textarea v-model="selected.description" :disabled="!form.canEdit" rows="3" maxlength="2000" placeholder="补充填写要求（可选）" /></label>
            <label class="inline"><input v-model="selected.required" :disabled="!form.canEdit" type="checkbox" />必填</label>
            <template v-if="selected.type === 'single' || selected.type === 'multiple'">
              <label>选项</label><div v-for="(option, index) in selected.options" :key="index" class="option-edit"><input v-model="selected.options[index]" :disabled="!form.canEdit" maxlength="200" /><button :disabled="!form.canEdit || selected.options.length <= 2" @click="selected.options.splice(index, 1)">×</button></div>
              <button class="add-option" :disabled="!form.canEdit" @click="selected.options.push(`选项 ${selected.options.length + 1}`)">+ 添加选项</button>
            </template>
            <template v-if="selected.type === 'multiple'"><label>最少选择数<input v-model.number="selected.minSelections" :disabled="!form.canEdit" type="number" min="0" :max="selected.options.length" /></label><label>最多选择数<input v-model.number="selected.maxSelections" :disabled="!form.canEdit" type="number" :min="selected.minSelections" :max="selected.options.length" /></label></template>
            <label v-if="selected.type === 'text' || selected.type === 'textarea'">最多字数<input v-model.number="selected.maxLength" :disabled="!form.canEdit" type="number" min="1" max="10000" /></label>
            <template v-if="selected.type === 'number'"><label>最小值（可选）<input v-model.number="selected.min" :disabled="!form.canEdit" type="number" /></label><label>最大值（可选）<input v-model.number="selected.max" :disabled="!form.canEdit" type="number" /></label></template>
            <template v-if="selected.type === 'file'"><label>最多文件数<input v-model.number="selected.maxFiles" :disabled="!form.canEdit" type="number" min="1" max="10" /></label><label>单文件大小（MB）<input v-model.number="selected.maxSizeMb" :disabled="!form.canEdit" type="number" min="1" max="20" /></label><label>允许格式（逗号分隔）<input :value="selected.allowedExtensions?.join(',')" :disabled="!form.canEdit" @input="selected.allowedExtensions = ($event.target as HTMLInputElement).value.split(',').map((v) => v.trim()).filter(Boolean)" /></label></template>
          </template><p v-else class="settings-empty">选中一道题目后在这里编辑。</p>
        </aside>
      </div>
      <main v-else-if="tab === 'settings'" class="settings-panel">
        <section><h2>基础设置</h2><label>表单简介<textarea v-model="form.description" :disabled="!form.canEdit" rows="4" maxlength="2000" /></label><label>数据处理方式<select v-model="form.mode" :disabled="!form.canEdit"><option value="collect">只收集数据</option><option value="manage">收集后人工管理</option><option value="approval">开启顺序审批</option></select></label><label>截止时间（可选）<input v-model="deadlineLocal" :disabled="!form.canEdit" type="datetime-local" /></label><label>提交成功提示<textarea v-model="form.settings.successMessage" :disabled="!form.canEdit" rows="2" maxlength="500" /></label></section>
        <section><h2>实名与账号</h2><label>账号关联方式<select v-model="form.settings.identityMode" :disabled="!form.canEdit"><option value="anonymous">匿名填写（不保存账号关联）</option><option value="identified">实名填写（支持“我的申请”）</option></select></label><label>姓名对应题目<select v-model="form.settings.realNameQuestionId" :disabled="!form.canEdit"><option value="">不设置</option><option v-for="q in textQuestions" :key="q.id" :value="q.id">{{ q.title }}</option></select></label><label>学号对应题目<select v-model="form.settings.studentIdQuestionId" :disabled="!form.canEdit"><option value="">不设置</option><option v-for="q in textQuestions" :key="q.id" :value="q.id">{{ q.title }}</option></select></label></section>
        <section v-if="!fromModuleFlow"><h2>业务关联（可选）</h2><label>关联业务类型<input v-model="form.businessType" :disabled="!form.canEdit" maxlength="50" placeholder="如 research-project" /></label><label>关联业务 ID<input v-model="form.businessId" :disabled="!form.canEdit" maxlength="100" /></label></section>
      </main>
      <main v-else-if="tab === 'workflow'" class="settings-panel"><section><h2>顺序审批节点</h2><div v-for="(node, index) in form.approvalNodes" :key="index" class="approval-node"><span>{{ index + 1 }}</span><input v-model="node.name" :disabled="!form.canEdit" maxlength="100" placeholder="如：负责人初审" /><select v-model="node.approverId" :disabled="!form.canEdit"><option value="">选择审批人</option><option v-for="user in users" :key="user.id" :value="user.id">{{ user.name }}</option></select><button :disabled="!form.canEdit" @click="form.approvalNodes.splice(index, 1)">移除</button></div><SlButton size="sm" variant="secondary" :disabled="!form.canEdit" @click="addNode">添加审批节点</SlButton></section></main>
      <main v-else class="settings-panel"><section><h2>协作管理者</h2><p>协作者可管理答卷，不能修改表单设置。</p><div v-if="form.canEdit" class="collaborator-add"><select v-model="collaboratorId"><option value="">选择本组织用户</option><option v-for="user in users" :key="user.id" :value="user.id">{{ user.name }}</option></select><SlButton size="sm" :disabled="!collaboratorId" @click="addCollaborator">添加</SlButton></div><div v-for="user in form.collaborators" :key="user.userId" class="collaborator-item"><div class="collaborator-row"><span>{{ user.name }}</span><div><button v-if="form.canEdit" @click="expandedCollaborator = expandedCollaborator === user.userId ? '' : user.userId">{{ expandedCollaborator === user.userId ? '收起' : '权限' }}</button><button v-if="form.canEdit" @click="removeCollaborator(user.userId)">移除</button></div></div><div v-if="expandedCollaborator === user.userId" class="permission-editor"><div class="permission-flags"><label><input v-model="user.permissions.export" type="checkbox" />允许导出</label><label><input v-model="user.permissions.attachments" type="checkbox" />允许查看和下载附件</label><label><input v-model="user.permissions.manageFields" type="checkbox" />允许维护管理字段</label></div><fieldset><legend>原始题目</legend><label><input type="checkbox" :checked="user.permissions.questionIds === null" @change="user.permissions.questionIds = ($event.target as HTMLInputElement).checked ? null : []" />全部题目</label><div v-if="user.permissions.questionIds !== null" class="permission-fields"><label v-for="question in form.questions" :key="question.id"><input v-model="user.permissions.questionIds" type="checkbox" :value="question.id" />{{ question.title }}</label></div></fieldset><fieldset><legend>管理字段</legend><label><input type="checkbox" :checked="user.permissions.managementFieldIds === null" @change="user.permissions.managementFieldIds = ($event.target as HTMLInputElement).checked ? null : []" />全部管理字段</label><div v-if="user.permissions.managementFieldIds !== null" class="permission-fields"><label v-for="field in form.managementFields" :key="field.id"><input v-model="user.permissions.managementFieldIds" type="checkbox" :value="field.id" />{{ field.name }}</label></div></fieldset><SlButton size="sm" :disabled="savingPermissions === user.userId" @click="savePermissions(user.userId)">{{ savingPermissions === user.userId ? '保存中…' : '保存权限' }}</SlButton></div></div><p v-if="!form.collaborators.length" class="settings-empty">暂未添加协作管理者。</p></section></main>
    </template>
    <SlModal :model-value="preview" title="填写预览" width="900px" @update:model-value="preview = false"><div class="preview-tools"><button :class="{ active: previewDevice === 'desktop' }" @click="previewDevice = 'desktop'">电脑</button><button :class="{ active: previewDevice === 'mobile' }" @click="previewDevice = 'mobile'">手机</button></div><div v-if="form" class="preview-canvas" :class="{ mobile: previewDevice === 'mobile' }"><h2>{{ form.title }}</h2><p>{{ form.description }}</p><FormRenderer v-model="previewAnswers" :questions="form.questions" /></div></SlModal>
    <SlModal :model-value="Boolean(publishUrl)" title="表单发布成功" width="520px" @update:model-value="publishUrl = ''"><div class="publish-result"><p>分享此链接即可填写。</p><input :value="publishUrl" readonly @focus="($event.target as HTMLInputElement).select()" /><div><SlButton size="sm" variant="secondary" @click="copyPublishLink">复制链接</SlButton><SlButton size="sm" @click="router.push({ name: 'form-data', params: { id: formId } })">查看数据</SlButton></div></div></SlModal>
  </div>
</template>

<style scoped>
.editor-page { min-height: 100%; background: var(--iwiki-bg); }.editor-page--embedded { min-height: 0; height: 100%; overflow: auto; }.editor-head { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: .75rem 1.25rem; border-bottom: 1px solid var(--iwiki-border-subtle); background: var(--iwiki-card); }.editor-head__title { display: flex; align-items: center; gap: .75rem; min-width: 0; }.editor-head__title input { width: min(32rem,40vw); padding: .4rem .5rem; border: 1px solid transparent; border-radius: var(--iwiki-radius); background: transparent; color: var(--iwiki-fg); font: inherit; font-size: 1rem; font-weight: 600; }.editor-head__title input:hover,.editor-head__title input:focus { border-color: var(--iwiki-border); background: var(--iwiki-card); }.back { border: 0; background: none; color: var(--iwiki-fg-secondary); cursor: pointer; white-space: nowrap; }.editor-head__actions { display: flex; align-items: center; gap: .5rem; }.notice { color: #237804; font-size: .75rem; }.editor-error,.editor-readonly { margin: 1rem 1.25rem 0; padding: .65rem .8rem; border-radius: var(--iwiki-radius); background: #fff1f0; color: #b42318; }.editor-readonly { background: #fff7e6; color: #ad6800; }.editor-flow { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin: .75rem 1.25rem 0; padding: .6rem .85rem; border: 1px solid #b9cdee; border-radius: var(--iwiki-radius); background: #eef4ff; color: #1d4ed8; font-size: .8rem; line-height: 1.6; }.editor-flow button { flex-shrink: 0; border: 0; background: none; color: #1d4ed8; font: inherit; font-weight: 600; cursor: pointer; text-decoration: underline; }.editor-loading { padding: 2rem; color: var(--iwiki-muted-fg); }.editor-tabs { display: flex; gap: .25rem; padding: .65rem 1.25rem; border-bottom: 1px solid var(--iwiki-border-subtle); background: var(--iwiki-card); }.editor-tabs button { padding: .45rem .75rem; border: 0; border-radius: var(--iwiki-radius); background: transparent; color: var(--iwiki-fg-secondary); cursor: pointer; }.editor-tabs button.active { background: var(--iwiki-primary-soft); color: var(--iwiki-primary); font-weight: 600; }
.editor-layout { display: grid; grid-template-columns: 10.5rem minmax(20rem,1fr) 17rem; gap: 1rem; max-width: 85rem; margin: 0 auto; padding: 1rem 1.25rem 3rem; }.question-palette,.question-settings { align-self: start; position: sticky; top: 5rem; padding: .85rem; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); }.question-palette h2,.question-settings h2,.settings-panel h2 { margin: 0 0 .75rem; font-size: .875rem; }.question-palette { display: grid; grid-template-columns: 1fr 1fr; gap: .45rem; }.question-palette h2,.question-palette p { grid-column: 1/-1; }.question-palette button { display: grid; gap: .25rem; padding: .55rem .25rem; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius); background: var(--iwiki-card); color: var(--iwiki-fg-secondary); font-size: .75rem; cursor: pointer; }.question-palette button:hover { border-color: var(--iwiki-primary); color: var(--iwiki-primary); }.question-palette button span { font-size: 1rem; }.question-palette p { color: var(--iwiki-muted-fg); font-size: .72rem; line-height: 1.5; }
.question-list { min-width: 0; }.form-description { width: 100%; margin-bottom: .8rem; padding: .8rem 1rem; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); color: var(--iwiki-fg-secondary); font: inherit; resize: vertical; }.question-card { position: relative; margin-bottom: .75rem; padding: 1rem 1.1rem .65rem; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); cursor: pointer; }.question-card.selected { border-color: var(--iwiki-primary); box-shadow: 0 0 0 2px var(--iwiki-ring); }.question-card__top { display: flex; align-items: center; gap: .5rem; }.question-card__top strong { flex: 1; line-height: 1.5; }.drag-handle { color: var(--iwiki-muted-fg); cursor: grab; }.question-type { color: var(--iwiki-muted-fg); font-size: .72rem; }.required { margin-left: .2rem; color: var(--iwiki-danger); }.question-card p { color: var(--iwiki-fg-secondary); font-size: .8rem; }.question-options { display: grid; gap: .5rem; margin-top: .8rem; color: var(--iwiki-fg-secondary); font-size: .8rem; }.question-placeholder { margin-top: .8rem; padding: .55rem; border-radius: var(--iwiki-radius); background: var(--iwiki-muted); color: var(--iwiki-muted-fg); font-size: .8rem; }.question-card__actions { display: flex; justify-content: flex-end; gap: .75rem; margin-top: .65rem; padding-top: .5rem; border-top: 1px solid var(--iwiki-border-subtle); }.question-card__actions button { padding: 0; border: 0; background: none; color: var(--iwiki-fg-secondary); font-size: .72rem; cursor: pointer; }.question-card__actions button.danger { color: var(--iwiki-danger); }
.question-settings { display: grid; gap: .75rem; }.question-settings label,.settings-panel label { display: grid; gap: .35rem; color: var(--iwiki-fg-secondary); font-size: .78rem; }.question-settings input,.question-settings textarea,.settings-panel input,.settings-panel textarea,.settings-panel select { width: 100%; padding: .5rem .6rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: var(--iwiki-card); color: var(--iwiki-fg); font: inherit; font-size: .8rem; }.question-settings label.inline { display: flex; align-items: center; }.question-settings label.inline input { width: auto; }.option-edit { display: flex; gap: .35rem; margin-bottom: .35rem; }.option-edit button { border: 0; background: none; color: var(--iwiki-danger); cursor: pointer; }.add-option { padding: .4rem; border: 1px dashed var(--iwiki-border); border-radius: var(--iwiki-radius); background: transparent; color: var(--iwiki-primary); cursor: pointer; }.settings-empty { color: var(--iwiki-muted-fg); font-size: .8rem; }
.settings-panel { display: grid; gap: 1rem; max-width: 48rem; margin: 0 auto; padding: 1.25rem 1.25rem 3rem; }.settings-panel section { display: grid; gap: .85rem; padding: 1.2rem; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); }.settings-panel section>p { margin: 0; color: var(--iwiki-fg-secondary); font-size: .8rem; line-height: 1.6; }.approval-node { display: grid; grid-template-columns: 1.5rem 1fr 1fr auto; align-items: center; gap: .5rem; }.approval-node>span { display: grid; place-items: center; width: 1.5rem; height: 1.5rem; border-radius: 50%; background: var(--iwiki-primary-soft); color: var(--iwiki-primary); }.approval-node button,.collaborator-row button { border: 0; background: none; color: var(--iwiki-danger); cursor: pointer; }.collaborator-add { display: flex; gap: .5rem; }.collaborator-row { display: flex; justify-content: space-between; padding: .55rem 0; border-bottom: 1px solid var(--iwiki-border-subtle); }
.collaborator-row>div { display: flex; gap: .75rem; }.permission-editor { display: grid; gap: .75rem; padding: .75rem; margin-bottom: .75rem; border-radius: var(--iwiki-radius); background: var(--iwiki-muted); }.permission-editor input[type='checkbox'] { width: auto; }.permission-flags { display: flex; flex-wrap: wrap; gap: .75rem; }.permission-flags label,.permission-fields label { display: flex; align-items: center; gap: .35rem; }.permission-editor fieldset { display: grid; gap: .45rem; padding: .6rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); }.permission-editor legend { color: var(--iwiki-fg-secondary); font-size: .75rem; }.permission-fields { display: grid; gap: .35rem; max-height: 12rem; overflow: auto; }
.preview-tools { display: flex; gap: .4rem; margin-bottom: .75rem; }.preview-tools button { padding: .35rem .7rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: var(--iwiki-card); cursor: pointer; }.preview-tools button.active { border-color: var(--iwiki-primary); color: var(--iwiki-primary); }.preview-canvas { max-height: 65vh; overflow: auto; padding: 1rem; border-radius: var(--iwiki-radius-lg); background: var(--iwiki-bg); }.preview-canvas.mobile { max-width: 24rem; margin: auto; }.preview-canvas h2 { margin-bottom: .25rem; }.preview-canvas>p { margin-top: 0; color: var(--iwiki-fg-secondary); white-space: pre-wrap; }.publish-result { display: grid; gap: .8rem; }.publish-result p { color: var(--iwiki-fg-secondary); line-height: 1.6; }.publish-result input { padding: .6rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); }.publish-result>div { display: flex; gap: .5rem; }
@media (max-width: 900px) { .editor-layout { grid-template-columns: 8.5rem minmax(0,1fr); }.question-settings { position: static; grid-column: 1/-1; }.question-palette { top: 4.5rem; } }
@media (max-width: 640px) { .editor-head { align-items: flex-start; padding: .6rem; }.editor-head__actions .notice { display: none; }.editor-head__title input { width: 9rem; }.editor-layout { display: block; padding: .75rem; }.question-palette { position: static; display: flex; flex-wrap: wrap; margin-bottom: .75rem; }.question-palette h2,.question-palette p { width: 100%; }.question-palette button { flex: 1; min-width: 4.2rem; }.question-settings { margin-top: .75rem; }.approval-node { grid-template-columns: 1.5rem 1fr; }.approval-node select,.approval-node button { grid-column: 2; } }
</style>

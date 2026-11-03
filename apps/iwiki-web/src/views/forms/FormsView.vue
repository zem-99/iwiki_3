<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import FormNav from '@/components/forms/FormNav.vue';
import { formApi } from '@/services/form-api';
import type { FormStatus, FormSummary, FormTemplate } from '@/types/form';

const router = useRouter();
const loading = ref(true);
const error = ref('');
const items = ref<FormSummary[]>([]);
const templates = ref<FormTemplate[]>([]);
const query = ref('');
const status = ref('');
const sort = ref('updated');
const showCreate = ref(false);
const creating = ref(false);
const selectedTemplate = ref('blank');
const title = ref('');
const description = ref('');
const busyId = ref('');
const statusLabels: Record<FormStatus, string> = { draft: '草稿', collecting: '收集中', paused: '已暂停', ended: '已结束' };
const modeLabels = { collect: '数据收集', manage: '人工管理', approval: '流程审批' };

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  return items.value.filter((item) => (!q || `${item.title} ${item.description}`.toLowerCase().includes(q)) && (!status.value || item.status === status.value)).sort((a, b) => {
    const key = sort.value === 'created' ? 'createdAt' : 'updatedAt';
    return new Date(b[key]).getTime() - new Date(a[key]).getTime();
  });
});

async function load() {
  loading.value = true;
  error.value = '';
  try { [items.value, templates.value] = await Promise.all([formApi.list(), formApi.templates()]); }
  catch (e) { error.value = e instanceof Error ? e.message : '加载失败'; }
  finally { loading.value = false; }
}
async function create() {
  if (!title.value.trim() || creating.value) return;
  creating.value = true;
  try {
    const form = await formApi.create({ title: title.value, description: description.value, template: selectedTemplate.value });
    await router.push({ name: 'form-edit', params: { id: form.id } });
  } catch (e) { error.value = e instanceof Error ? e.message : '创建失败'; creating.value = false; }
}
async function duplicate(item: FormSummary) {
  busyId.value = item.id;
  try { const copy = await formApi.duplicate(item.id); await router.push({ name: 'form-edit', params: { id: copy.id } }); }
  catch (e) { error.value = e instanceof Error ? e.message : '复制失败'; }
  finally { busyId.value = ''; }
}
async function changeStatus(item: FormSummary, next: FormStatus) {
  busyId.value = item.id;
  try { await formApi.status(item.id, next); await load(); }
  catch (e) { error.value = e instanceof Error ? e.message : '状态更新失败'; }
  finally { busyId.value = ''; }
}
async function archive(item: FormSummary) {
  if (!window.confirm(`确定归档「${item.title}」吗？\n归档后表单与答卷仍会保留在数据库中，但不再出现在工作台。`)) return;
  busyId.value = item.id;
  try { await formApi.archive(item.id); await load(); }
  catch (e) { error.value = e instanceof Error ? e.message : '归档失败'; }
  finally { busyId.value = ''; }
}
async function copyLink(item: FormSummary) {
  const url = `${window.location.origin}${router.resolve({ name: 'form-fill', params: { token: item.shareToken } }).href}`;
  try { await navigator.clipboard.writeText(url); window.alert('填写链接已复制'); }
  catch { window.prompt('复制填写链接', url); }
}
function formatDate(value: string) { return new Date(value).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }
onMounted(load);
</script>

<template>
  <div class="forms-page">
    <FormNav active="forms" />
    <header class="forms-head">
      <div><p class="iwiki-eyebrow">通用表单</p><h1 class="iwiki-page-title">我的表单</h1></div>
      <SlButton size="sm" @click="showCreate = true">新建表单</SlButton>
    </header>
    <p v-if="error" class="forms-error">{{ error }}</p>
    <div class="forms-toolbar">
      <input v-model="query" type="search" placeholder="搜索表单标题或简介" />
      <select v-model="status" aria-label="筛选状态"><option value="">全部状态</option><option value="draft">草稿</option><option value="collecting">收集中</option><option value="paused">已暂停</option><option value="ended">已结束</option></select>
      <select v-model="sort" aria-label="排序方式"><option value="updated">最近修改</option><option value="created">最近创建</option></select>
    </div>
    <p v-if="loading" class="forms-empty">加载中…</p>
    <SlEmpty v-else-if="!items.length" title="还没有表单" description="从空白表单或模板开始，发布后获得独立填写链接。"><SlButton size="sm" @click="showCreate = true">新建表单</SlButton></SlEmpty>
    <SlEmpty v-else-if="!filtered.length" title="没有符合条件的表单" description="请调整搜索词或状态筛选。" />
    <div v-else class="forms-table-wrap">
      <table class="forms-table">
        <thead><tr><th>表单</th><th>状态</th><th>答卷</th><th>创建时间</th><th>最近修改</th><th>操作</th></tr></thead>
        <tbody>
          <tr v-for="item in filtered" :key="item.id">
            <td><button class="forms-title" @click="router.push({ name: 'form-edit', params: { id: item.id } })">{{ item.title }}</button><div class="forms-meta">{{ modeLabels[item.mode] }}<span v-if="item.accessRole === 'collaborator'"> · 协作表单</span><span v-if="item.publishedVersion"> · v{{ item.publishedVersion }}</span></div></td>
            <td><span class="forms-status" :class="`forms-status--${item.status}`">{{ statusLabels[item.status] }}</span></td>
            <td><button class="forms-count" @click="router.push({ name: 'form-data', params: { id: item.id } })">{{ item.responseCount }}</button></td>
            <td>{{ formatDate(item.createdAt) }}</td><td>{{ formatDate(item.updatedAt) }}</td>
            <td><div class="forms-actions">
              <button @click="router.push({ name: 'form-edit', params: { id: item.id } })">编辑</button>
              <button v-if="item.publishedVersion" @click="copyLink(item)">发布链接</button>
              <button @click="router.push({ name: 'form-data', params: { id: item.id } })">查看数据</button>
              <button :disabled="busyId === item.id" @click="duplicate(item)">复制</button>
              <button v-if="item.accessRole === 'owner' && item.status === 'collecting'" @click="changeStatus(item, 'paused')">暂停</button>
              <button v-else-if="item.accessRole === 'owner' && item.status === 'paused'" @click="changeStatus(item, 'collecting')">恢复</button>
              <button v-if="item.accessRole === 'owner' && item.status !== 'ended'" @click="changeStatus(item, 'ended')">结束</button>
              <button v-if="item.accessRole === 'owner'" class="danger" @click="archive(item)">归档</button>
            </div></td>
          </tr>
        </tbody>
      </table>
    </div>

    <SlModal :model-value="showCreate" title="新建表单" width="560px" @update:model-value="showCreate = false">
      <div class="create-form">
        <label>选择模板</label>
        <div class="template-grid">
          <button v-for="template in templates" :key="template.id" type="button" :class="{ selected: selectedTemplate === template.id }" @click="selectedTemplate = template.id"><strong>{{ template.name }}</strong><span>{{ template.description }}</span></button>
        </div>
        <label>表单标题</label><input v-model="title" maxlength="200" placeholder="如：2026 年社团招新报名" @keyup.enter="create" />
        <label>表单简介（可选）</label><textarea v-model="description" rows="3" maxlength="2000" placeholder="说明填写目的、注意事项等" />
      </div>
      <template #footer><SlButton size="sm" variant="secondary" @click="showCreate = false">取消</SlButton><SlButton size="sm" :disabled="creating || !title.trim()" @click="create">{{ creating ? '创建中…' : '创建并编辑' }}</SlButton></template>
    </SlModal>
  </div>
</template>

<style scoped>
.forms-page { width: 100%; max-width: var(--iwiki-content-wide); margin: 0 auto; padding: 1.5rem 1.5rem 3rem; }
.forms-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; margin-bottom: 1.25rem; }
.forms-head h1 { margin: 0 0 .25rem; }.forms-head p:last-child { margin: 0; color: var(--iwiki-fg-secondary); font-size: .8125rem; }
.forms-error { padding: .65rem .8rem; border-radius: var(--iwiki-radius); background: #fff1f0; color: #b42318; }
.forms-toolbar { display: flex; gap: .6rem; margin-bottom: 1rem; }.forms-toolbar input { flex: 1; min-width: 12rem; }.forms-toolbar input,.forms-toolbar select { padding: .5rem .65rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: var(--iwiki-card); color: var(--iwiki-fg); font: inherit; font-size: .8125rem; }
.forms-empty { color: var(--iwiki-muted-fg); }.forms-table-wrap { overflow-x: auto; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); }
.forms-table { width: 100%; border-collapse: collapse; white-space: nowrap; }.forms-table th { padding: .65rem .8rem; background: var(--iwiki-muted); color: var(--iwiki-fg-secondary); text-align: left; font-size: .75rem; font-weight: 500; }.forms-table td { padding: .8rem; border-top: 1px solid var(--iwiki-border-subtle); font-size: .8rem; color: var(--iwiki-fg-secondary); }
.forms-title { display: block; max-width: 18rem; overflow: hidden; padding: 0; border: 0; background: none; color: var(--iwiki-fg); text-overflow: ellipsis; font: inherit; font-size: .875rem; font-weight: 600; cursor: pointer; }.forms-title:hover { color: var(--iwiki-primary); }.forms-meta { margin-top: .25rem; color: var(--iwiki-muted-fg); font-size: .72rem; }
.forms-status { display: inline-flex; padding: .2rem .5rem; border-radius: 999px; background: var(--iwiki-muted); font-size: .72rem; }.forms-status--collecting { background: #eaf8e8; color: #237804; }.forms-status--paused { background: #fff7e6; color: #ad6800; }.forms-status--ended { color: var(--iwiki-muted-fg); }
.forms-count { border: 0; background: none; color: var(--iwiki-primary); font: inherit; cursor: pointer; }.forms-actions { display: flex; gap: .65rem; }.forms-actions button { padding: 0; border: 0; background: none; color: var(--iwiki-primary); font: inherit; font-size: .75rem; cursor: pointer; }.forms-actions button.danger { color: var(--iwiki-danger); }.forms-actions button:disabled { opacity: .5; }
.create-form { display: grid; gap: .45rem; }.create-form>label { margin-top: .45rem; color: var(--iwiki-fg-secondary); font-size: .8rem; }.create-form>input,.create-form>textarea { padding: .55rem .65rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); font: inherit; }
.template-grid { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem; }.template-grid button { display: grid; gap: .25rem; padding: .65rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: var(--iwiki-card); color: var(--iwiki-fg); text-align: left; cursor: pointer; }.template-grid button.selected { border-color: var(--iwiki-primary); background: var(--iwiki-primary-soft); }.template-grid strong { font-size: .8125rem; }.template-grid span { color: var(--iwiki-fg-secondary); font-size: .72rem; line-height: 1.5; }
@media (max-width: 640px) { .forms-page { padding: 1rem 1rem 2rem; }.forms-toolbar { flex-wrap: wrap; }.forms-toolbar input { flex-basis: 100%; }.template-grid { grid-template-columns: 1fr; } }
</style>

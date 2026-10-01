<template>
  <div class="heritage-methods">
    <div class="page-header">
      <div>
        <h1>{{ title }}</h1>
        <p v-if="subtitle" class="subtitle">{{ subtitle }}</p>
      </div>
      <div class="header-actions">
        <button v-if="selectedType" class="btn-primary" @click="showAddDialog = true">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          新增资料
        </button>
      </div>
    </div>

    <div v-if="!selectedType" class="empty">
      <p>请先从左侧选择一种工作方法类型</p>
      <button class="btn-primary" @click="showAddTypeDialog = true">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        新增类型
      </button>
    </div>

    <template v-else>
      <div v-if="loading" class="loading">加载中...</div>
      <div v-else-if="items.length === 0" class="empty">
        <p>暂无资料</p>
      </div>

      <div v-else class="grid">
        <div v-for="item in items" :key="item.id" class="plan-card" @click="openPreview(item)">
          <div class="card-cover">
            <img v-if="item.cover_url" :src="item.cover_url" />
            <div v-else class="cover-placeholder" :class="'ext-' + item.file_ext.toLowerCase()">
              {{ item.file_ext.toUpperCase() }}
            </div>
          </div>
          <div class="card-info">
            <div class="card-title" :title="item.title">{{ item.title }}</div>
            <div class="card-meta">
              <span class="ext-tag">{{ item.file_ext.toUpperCase() }}</span>
            </div>
            <div class="card-actions" @click.stop>
              <a :href="item.file_url" download class="action-btn" title="下载原文件">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                下载
              </a>
              <a v-if="item.archive_url" :href="item.archive_url" download class="action-btn primary" title="下载资料包">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                下载资料包
              </a>
            </div>
          </div>
        </div>
      </div>
    </template>

    <div v-if="showAddDialog" class="dialog-mask" @click.self="showAddDialog = false">
      <div class="dialog">
        <h3>新增工作方法资料</h3>
        <div class="form-group">
          <label>资料名称 *</label>
          <input v-model="form.title" placeholder="请输入资料名称" />
        </div>
        <div class="form-group">
          <label>方法类型 *</label>
          <input :value="selectedTypeName" disabled />
        </div>
        <div class="form-group">
          <label>资料文件 *</label>
          <input type="file" :accept="acceptAny" @change="onFileChange" />
          <div v-if="form.file_name" class="file-preview">{{ form.file_name }} ({{ formatSize(form.file_size) }})</div>
        </div>
        <div class="form-group">
          <label>资料压缩包（可选）</label>
          <input type="file" accept=".zip,.rar,.7z,.tar,.gz" @change="onArchiveChange" />
          <div v-if="form.archive_name" class="file-preview">{{ form.archive_name }}</div>
        </div>
        <div class="form-actions">
          <button class="btn-ghost" @click="showAddDialog = false">取消</button>
          <button class="btn-primary" :disabled="submitting" @click="submit">
            {{ submitting ? '上传中...' : '创建' }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="showAddTypeDialog" class="dialog-mask" @click.self="showAddTypeDialog = false">
      <div class="dialog">
        <h3>新增工作方法类型</h3>
        <div class="form-group">
          <label>类型名称 *</label>
          <input v-model="newTypeName" placeholder="例如：活动签到方法" @keyup.enter="createType" />
        </div>
        <div class="form-actions">
          <button class="btn-ghost" @click="showAddTypeDialog = false">取消</button>
          <button class="btn-primary" :disabled="!newTypeName.trim()" @click="createType">创建</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { apiRequest } from '@/services/api';
import { useUploadApi } from '@/composables/useUploadApi';

const route = useRoute();
const router = useRouter();
const { uploadFile, uploadArchive } = useUploadApi();

const items = ref<any[]>([]);
const loading = ref(false);
const showAddDialog = ref(false);
const showAddTypeDialog = ref(false);
const submitting = ref(false);
const newTypeName = ref('');
const methodTypes = ref<any[]>([]);

const form = ref({
  title: '', type_id: 0,
  file_url: '', file_name: '', file_ext: '', file_size: 0,
  archive_url: '', archive_name: ''
});

const acceptAny = '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md';

const typeId = computed(() => {
  const v = route.query.type_id;
  return v ? Number(v) : 0;
});
const selectedType = computed(() => methodTypes.value.find(t => t.id === typeId.value));
const selectedTypeName = computed(() => selectedType.value?.name || '');

const title = computed(() => selectedTypeName.value || '工作方法');
const subtitle = computed(() => items.value.length ? `共 ${items.value.length} 份资料` : '');

const loadTypes = async () => {
  try {
    const data = await apiRequest<any[]>('/heritage/method-types');
    methodTypes.value = data;
  } catch {
    methodTypes.value = [];
  }
};

const load = async () => {
  if (!typeId.value) { items.value = []; return; }
  loading.value = true;
  try {
    const data = await apiRequest<any[]>(`/heritage/methods?type_id=${typeId.value}`);
    items.value = data;
  } finally {
    loading.value = false;
  }
};

onMounted(async () => {
  await loadTypes();
  load();
});
watch(() => route.query, async () => {
  await loadTypes();
  load();
}, { deep: true });

const onFileChange = async (e: Event) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const data = await uploadFile(file);
  form.value.file_url = data.url;
  form.value.file_name = data.name;
  form.value.file_ext = data.ext;
  form.value.file_size = data.size;
};

const onArchiveChange = async (e: Event) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const data = await uploadArchive(file);
  form.value.archive_url = data.url;
  form.value.archive_name = data.name;
};

const formatSize = (s: number) => {
  if (!s) return '';
  if (s < 1024) return s + ' B';
  if (s < 1024 * 1024) return (s / 1024).toFixed(1) + ' KB';
  return (s / 1024 / 1024).toFixed(1) + ' MB';
};

const submit = async () => {
  if (!form.value.title || !form.value.file_url) {
    alert('请填写完整信息'); return;
  }
  submitting.value = true;
  try {
    await apiRequest('/heritage/methods', {
      method: 'POST',
      body: JSON.stringify({ ...form.value, type_id: typeId.value })
    });
    showAddDialog.value = false;
    form.value = { title: '', type_id: 0, file_url: '', file_name: '', file_ext: '', file_size: 0, archive_url: '', archive_name: '' };
    load();
  } finally {
    submitting.value = false;
  }
};

const createType = async () => {
  if (!newTypeName.value.trim()) return;
  try {
    const res = await apiRequest<{ id: number; name: string }>('/heritage/method-types', {
      method: 'POST',
      body: JSON.stringify({ name: newTypeName.value.trim() })
    });
    newTypeName.value = '';
    showAddTypeDialog.value = false;
    await loadTypes();
    router.push({ name: 'heritage-methods', query: { type_id: res.id } });
  } catch (e: any) {
    alert(e?.message || '创建失败');
  }
};

const openPreview = (item: any) => {
  window.open(item.file_url, '_blank');
};
</script>

<style scoped>
.page-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px; flex-wrap: wrap; gap: 12px; }
.page-header h1 { margin: 0; font-size: 22px; color: var(--v-text-primary, #1f2328); }
.subtitle { margin: 4px 0 0; font-size: 13px; color: var(--v-text-secondary, #57606a); }
.btn-primary { background: var(--v-primary-color, #2f81f7); color: #fff; border: none; padding: 8px 16px; border-radius: 6px; cursor: pointer; font-size: 14px; display: inline-flex; align-items: center; gap: 6px; }
.btn-primary:hover { opacity: 0.9; }
.btn-primary:disabled { opacity: 0.6; cursor: not-allowed; }
.btn-ghost { background: transparent; border: 1px solid var(--v-border-color, #e1e4e8); padding: 8px 16px; border-radius: 6px; cursor: pointer; }
.loading, .empty { text-align: center; padding: 60px 20px; color: var(--v-text-secondary, #57606a); }
.header-actions { display: flex; gap: 8px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; }
.plan-card { background: #fff; border: 1px solid var(--v-border-color, #e1e4e8); border-radius: 8px; overflow: hidden; cursor: pointer; transition: transform 0.15s, box-shadow 0.15s; }
.plan-card:hover { transform: translateY(-2px); box-shadow: 0 4px 16px rgba(0,0,0,0.08); }
.card-cover { width: 100%; height: 140px; background: var(--v-bg-tertiary, #f6f8fa); display: flex; align-items: center; justify-content: center; overflow: hidden; }
.card-cover img { width: 100%; height: 100%; object-fit: cover; }
.cover-placeholder { font-size: 28px; font-weight: 700; color: #fff; padding: 20px; border-radius: 8px; }
.cover-placeholder.ext-pdf { background: #e53935; }
.cover-placeholder.ext-doc, .cover-placeholder.ext-docx { background: #1976d2; }
.cover-placeholder.ext-ppt, .cover-placeholder.ext-pptx { background: #f57c00; }
.cover-placeholder.ext-xls, .cover-placeholder.ext-xlsx { background: #388e3c; }
.cover-placeholder.ext-txt, .cover-placeholder.ext-md { background: #607d8b; }
.card-info { padding: 12px; }
.card-title { font-size: 14px; font-weight: 500; color: var(--v-text-primary, #1f2328); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-bottom: 6px; }
.card-meta { display: flex; gap: 6px; margin-bottom: 10px; }
.ext-tag { font-size: 11px; background: #f0f0f0; color: #555; padding: 2px 6px; border-radius: 3px; }
.card-actions { display: flex; gap: 6px; }
.action-btn { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 4px; padding: 5px 8px; font-size: 12px; border: 1px solid var(--v-border-color, #e1e4e8); border-radius: 4px; color: var(--v-text-secondary, #57606a); text-decoration: none; background: #fff; cursor: pointer; }
.action-btn:hover { background: var(--v-hover-bg, rgba(0,0,0,0.04)); }
.action-btn.primary { background: var(--v-primary-color, #2f81f7); color: #fff; border-color: var(--v-primary-color, #2f81f7); }
.action-btn.primary:hover { opacity: 0.9; }
.dialog-mask { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 100; }
.dialog { background: #fff; border-radius: 8px; width: 480px; max-width: 90vw; max-height: 90vh; overflow-y: auto; padding: 24px; }
.dialog h3 { margin: 0 0 16px; font-size: 18px; }
.form-group { margin-bottom: 14px; }
.form-group label { display: block; font-size: 13px; font-weight: 500; margin-bottom: 6px; color: var(--v-text-primary, #1f2328); }
.form-group input, .form-group select { width: 100%; padding: 8px 10px; border: 1px solid var(--v-border-color, #e1e4e8); border-radius: 4px; font-size: 14px; box-sizing: border-box; background: #fff; }
.form-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.file-preview { margin-top: 6px; font-size: 12px; color: var(--v-text-secondary, #57606a); }
</style>
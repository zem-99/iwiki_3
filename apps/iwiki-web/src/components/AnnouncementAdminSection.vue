<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { announcementApi, type AnnouncementDisplayMode, type SplashAnnouncement } from '@/services/announcement-api';

const items = ref<SplashAnnouncement[]>([]);
const loading = ref(true);
const saving = ref(false);
const error = ref('');
const editorOpen = ref(false);
const editingId = ref<string | null>(null);
const draft = reactive<{ title: string; content: string; displayMode: AnnouncementDisplayMode }>({
  title: '', content: '', displayMode: 'every_visit',
});

async function load() {
  loading.value = true;
  error.value = '';
  try { items.value = (await announcementApi.list()).items; }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '公告加载失败'; }
  finally { loading.value = false; }
}

function openCreate() {
  editingId.value = null;
  Object.assign(draft, { title: '', content: '', displayMode: 'every_visit' });
  editorOpen.value = true;
  error.value = '';
}

function openEdit(item: SplashAnnouncement) {
  editingId.value = item.id;
  Object.assign(draft, { title: item.title, content: item.content, displayMode: item.displayMode });
  editorOpen.value = true;
  error.value = '';
}

async function save() {
  if (!draft.title.trim() || !draft.content.trim() || saving.value) return;
  saving.value = true;
  error.value = '';
  try {
    if (editingId.value) await announcementApi.update(editingId.value, { ...draft });
    else await announcementApi.create({ ...draft });
    editorOpen.value = false;
    await load();
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '保存失败'; }
  finally { saving.value = false; }
}

async function setStatus(item: SplashAnnouncement) {
  if (saving.value) return;
  saving.value = true;
  error.value = '';
  try {
    await announcementApi.update(item.id, { status: item.status === 'published' ? 'offline' : 'published' });
    await load();
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '状态更新失败'; }
  finally { saving.value = false; }
}

const formatTime = (value: string) => new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
onMounted(load);
</script>

<template>
  <section class="announcement-admin">
    <header class="announcement-admin__head">
      <div><h2>开屏公告</h2><p>已发布的公告将在用户登录后展示。</p></div>
      <SlButton size="sm" @click="openCreate">新建公告</SlButton>
    </header>
    <p v-if="error" class="announcement-admin__error" role="alert">{{ error }}</p>
    <form v-if="editorOpen" class="announcement-editor" @submit.prevent="save">
      <h3>{{ editingId ? '编辑公告' : '新建公告' }}</h3>
      <label>标题<input v-model="draft.title" maxlength="100" required placeholder="公告标题"></label>
      <label>展示频率<select v-model="draft.displayMode"><option value="every_visit">每次进入网站</option><option value="once_per_version">同一内容仅显示一次</option></select></label>
      <label>内容<textarea v-model="draft.content" rows="9" maxlength="20000" required placeholder="公告正文"></textarea></label>
      <div class="announcement-editor__actions"><SlButton type="button" size="sm" variant="secondary" @click="editorOpen = false">取消</SlButton><SlButton type="submit" size="sm" :disabled="saving || !draft.title.trim() || !draft.content.trim()">{{ saving ? '保存中…' : '保存草稿' }}</SlButton></div>
    </form>
    <p v-if="loading" class="announcement-admin__empty">加载中…</p>
    <p v-else-if="!items.length" class="announcement-admin__empty">暂无公告</p>
    <div v-else class="announcement-list">
      <article v-for="item in items" :key="item.id" class="announcement-item">
        <div class="announcement-item__main">
          <div class="announcement-item__title"><strong>{{ item.title }}</strong><span :class="`status--${item.status}`">{{ item.status === 'published' ? '已发布' : '已下线' }}</span></div>
          <p>{{ item.displayMode === 'every_visit' ? '每次进入网站' : '同一内容仅显示一次' }} · 更新于 {{ formatTime(item.updatedAt) }}</p>
        </div>
        <div class="announcement-item__actions"><SlButton size="sm" variant="secondary" :disabled="saving" @click="openEdit(item)">编辑</SlButton><SlButton size="sm" :variant="item.status === 'published' ? 'secondary' : 'primary'" :disabled="saving" @click="setStatus(item)">{{ item.status === 'published' ? '下线' : '发布' }}</SlButton></div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.announcement-admin__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.announcement-admin__head h2 { margin: 0; color: var(--iwiki-fg); font-size: 18px; }
.announcement-admin__head p { margin: 6px 0 0; color: var(--iwiki-muted-fg); font-size: 13px; }
.announcement-admin__error { padding: 10px 12px; border-radius: 7px; background: #fef2f2; color: #b91c1c; font-size: 13px; }
.announcement-editor { display: grid; gap: 14px; margin-top: 20px; padding: 18px; border: 1px solid var(--iwiki-border-subtle); border-radius: 9px; background: var(--iwiki-muted); }
.announcement-editor h3 { margin: 0; font-size: 15px; }
.announcement-editor label { display: grid; gap: 6px; color: var(--iwiki-fg-secondary); font-size: 13px; }
.announcement-editor input,.announcement-editor select,.announcement-editor textarea { box-sizing: border-box; width: 100%; padding: 9px 11px; border: 1px solid var(--iwiki-border-subtle); border-radius: 7px; background: #fff; color: var(--iwiki-fg); font: inherit; }
.announcement-editor textarea { resize: vertical; line-height: 1.7; }
.announcement-editor__actions,.announcement-item__actions { display: flex; justify-content: flex-end; gap: 8px; }
.announcement-admin__empty { padding: 36px 0; color: var(--iwiki-muted-fg); text-align: center; font-size: 13px; }
.announcement-list { margin-top: 20px; border-top: 1px solid var(--iwiki-border-subtle); }
.announcement-item { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px 0; border-bottom: 1px solid var(--iwiki-border-subtle); }
.announcement-item__main { min-width: 0; }
.announcement-item__title { display: flex; align-items: center; gap: 9px; }
.announcement-item__title strong { overflow: hidden; color: var(--iwiki-fg); font-size: 14px; text-overflow: ellipsis; white-space: nowrap; }
.announcement-item__title span { flex: none; padding: 2px 7px; border-radius: 10px; font-size: 11px; }
.status--published { background: #ecfdf5; color: #047857; }.status--offline { background: var(--iwiki-muted); color: var(--iwiki-muted-fg); }
.announcement-item__main p { margin: 5px 0 0; color: var(--iwiki-muted-fg); font-size: 12px; }
@media (max-width: 600px) { .announcement-item { align-items: flex-start; flex-direction: column; }.announcement-item__actions { align-self: flex-end; } }
</style>

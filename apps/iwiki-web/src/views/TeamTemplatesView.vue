<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/services/api';
import { MARKDOWN_TEMPLATES } from '@/constants/markdown-templates';
import { useWikiStore, type DocumentTemplate, type EditorMode } from '@/stores/wiki';

const route = useRoute();
const router = useRouter();
const wiki = useWikiStore();

const teamId = computed(() => route.params.teamId as string);
const sourceSpaceId = computed(() =>
  typeof route.query.spaceId === 'string' ? route.query.spaceId : undefined
);
const sourceSpace = computed(() =>
  sourceSpaceId.value ? wiki.getSpace(sourceSpaceId.value) : undefined
);
const teamSpaces = computed(() =>
  wiki
    .getSharedSpaces()
    .filter((space) => space.teamId === teamId.value && wiki.canCreatePageInSpace(space))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
);

const templates = ref<DocumentTemplate[]>([]);
const canManage = ref(false);
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const showEditor = ref(false);
const editingId = ref<string | null>(null);
const formName = ref('');
const formDescription = ref('');
const formContent = ref('');
const formEditorMode = ref<EditorMode>('rich');
const targetSpaceId = ref('');

const title = computed(() => '文档模板库');
const editing = computed(() => Boolean(editingId.value));

async function loadTemplates() {
  loading.value = true;
  error.value = '';
  try {
    const result = await api.getTeamTemplates(teamId.value);
    templates.value = result.templates;
    canManage.value = result.canManage;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '模板库加载失败';
  } finally {
    loading.value = false;
  }
}

function resetForm() {
  editingId.value = null;
  formName.value = '';
  formDescription.value = '';
  formContent.value = '';
  formEditorMode.value = 'rich';
}

function openCreate() {
  resetForm();
  showEditor.value = true;
}

function openEdit(template: DocumentTemplate) {
  editingId.value = template.id;
  formName.value = template.name;
  formDescription.value = template.description;
  formContent.value = template.content;
  formEditorMode.value = template.editorMode;
  showEditor.value = true;
}

async function saveTemplate() {
  if (!formName.value.trim() || saving.value) return;
  saving.value = true;
  error.value = '';
  try {
    const body = {
      name: formName.value.trim(),
      description: formDescription.value.trim(),
      content: formContent.value,
      editorMode: formEditorMode.value,
    };
    if (editingId.value) {
      const { template } = await api.updateTeamTemplate(teamId.value, editingId.value, body);
      const index = templates.value.findIndex((item) => item.id === template.id);
      if (index >= 0) templates.value[index] = template;
    } else {
      const { template } = await api.createTeamTemplate(teamId.value, body);
      templates.value.unshift(template);
    }
    showEditor.value = false;
    resetForm();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '模板保存失败';
  } finally {
    saving.value = false;
  }
}

async function removeTemplate(template: DocumentTemplate) {
  if (!window.confirm(`确定删除模板“${template.name}”吗？已用它创建的文档不会受影响。`)) return;
  error.value = '';
  try {
    await api.deleteTeamTemplate(teamId.value, template.id);
    templates.value = templates.value.filter((item) => item.id !== template.id);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '模板删除失败';
  }
}

async function usePlatformTemplate(template: (typeof MARKDOWN_TEMPLATES)[number]) {
  const spaceId = targetSpaceId.value || sourceSpaceId.value || teamSpaces.value[0]?.id;
  if (!spaceId) {
    error.value = '当前团队没有可用空间，暂时无法从模板创建文档';
    return;
  }
  const space = wiki.getSpace(spaceId);
  if (!space || space.teamId !== teamId.value) {
    error.value = '请选择当前团队下的目标空间';
    return;
  }

  error.value = '';
  try {
    const pageId = await wiki.createPage(
      spaceId,
      template.id === 'blank' ? '未命名文档' : template.label,
      null,
      'public',
      [],
      template.content,
      [],
      'rich'
    );
    await router.push({
      name: 'page-edit',
      params: { spaceId, pageId },
      query: { new: '1', mode: 'rich', template: template.id },
    });
  } catch (e) {
    error.value = e instanceof Error ? e.message : '从平台模板创建文档失败';
  }
}

async function useTemplate(template: DocumentTemplate) {
  const spaceId = targetSpaceId.value || sourceSpaceId.value || teamSpaces.value[0]?.id;
  if (!spaceId) {
    error.value = '当前团队没有可用空间，暂时无法从模板创建文档';
    return;
  }
  const space = wiki.getSpace(spaceId);
  if (!space || space.teamId !== teamId.value) {
    error.value = '请选择当前团队下的目标空间';
    return;
  }

  error.value = '';
  try {
    const pageId = await wiki.createPage(
      spaceId,
      template.name,
      null,
      'public',
      [],
      template.content,
      [],
      template.editorMode
    );
    await router.push({
      name: 'page-edit',
      params: { spaceId, pageId },
      query: { new: '1', mode: template.editorMode, template: template.id },
    });
  } catch (e) {
    error.value = e instanceof Error ? e.message : '从模板创建文档失败';
  }
}

function goBack() {
  if (sourceSpaceId.value) {
    router.push({ name: 'space', params: { spaceId: sourceSpaceId.value } });
  } else {
    router.push({ name: 'spaces' });
  }
}

onMounted(async () => {
  targetSpaceId.value = sourceSpaceId.value || teamSpaces.value[0]?.id || '';
  await loadTemplates();
});
</script>

<template>
  <div class="tpl-page iwiki-animate-in">
    <div class="tpl-page__inner">
      <button type="button" class="tpl-page__back" @click="goBack">← 返回空间</button>

      <header class="tpl-page__head">
        <div>
          <p class="tpl-page__eyebrow">团队能力</p>
          <h1 class="tpl-page__title">{{ title }}</h1>
          <p class="tpl-page__subtitle">
            <template v-if="sourceSpace">当前空间「{{ sourceSpace.name }}」 · </template>
            平台模板全局可用，团队模板只在当前团队内共享；用模板创建后，文档与模板相互独立。
          </p>
        </div>
      </header>

      <SlAlert v-if="error" variant="error" class="tpl-page__alert">{{ error }}</SlAlert>

      <section class="tpl-page__target">
        <div>
          <strong>使用模板创建到</strong>
          <span>仅显示你有权创建文档的团队空间</span>
        </div>
        <select v-model="targetSpaceId" class="tpl-page__select">
          <option v-if="!teamSpaces.length" value="" disabled>暂无可用团队空间</option>
          <option v-for="space in teamSpaces" :key="space.id" :value="space.id">{{ space.name }}</option>
        </select>
      </section>

      <section class="tpl-page__section">
        <div class="tpl-page__section-head">
          <div>
            <h2>平台模板</h2>
            <p>平台内置模板，所有团队均可直接使用。</p>
          </div>
        </div>
        <div class="tpl-page__grid tpl-page__grid--platform">
          <article v-for="template in MARKDOWN_TEMPLATES" :key="template.id" class="tpl-card iwiki-surface">
            <div class="tpl-card__top">
              <span class="tpl-card__icon" aria-hidden="true">▤</span>
              <span class="tpl-card__mode">平台</span>
            </div>
            <h3 class="tpl-card__title">{{ template.label }}</h3>
            <p class="tpl-card__desc">{{ template.description }}</p>
            <p class="tpl-card__preview">{{ template.content.trim().slice(0, 100) || '空白模板' }}</p>
            <div class="tpl-card__actions">
              <SlButton size="sm" :disabled="!targetSpaceId" @click="usePlatformTemplate(template)">使用模板</SlButton>
            </div>
          </article>
        </div>
      </section>

      <section class="tpl-page__section">
        <div class="tpl-page__section-head">
          <div>
            <h2>团队模板</h2>
            <p>由当前团队维护，仅在团队内共享。</p>
          </div>
          <SlButton v-if="canManage" variant="secondary" size="sm" @click="openCreate">+ 新建模板</SlButton>
        </div>

      <p v-if="loading" class="tpl-page__loading">正在加载团队模板…</p>

      <div v-else-if="templates.length" class="tpl-page__grid">
        <article v-for="template in templates" :key="template.id" class="tpl-card iwiki-surface">
          <div class="tpl-card__top">
            <span class="tpl-card__icon" aria-hidden="true">▧</span>
            <span class="tpl-card__mode">{{ template.editorMode === 'markdown' ? 'Markdown' : '富文本' }}</span>
          </div>
          <h2 class="tpl-card__title">{{ template.name }}</h2>
          <p class="tpl-card__desc">{{ template.description || '暂无说明' }}</p>
          <p class="tpl-card__preview">{{ template.content.trim().slice(0, 100) || '空白模板' }}</p>
          <div class="tpl-card__actions">
            <SlButton size="sm" :disabled="!targetSpaceId" @click="useTemplate(template)">使用模板</SlButton>
            <template v-if="canManage">
              <SlButton variant="secondary" size="sm" @click="openEdit(template)">编辑</SlButton>
              <button type="button" class="tpl-card__delete" @click="removeTemplate(template)">删除</button>
            </template>
          </div>
        </article>
      </div>

      <div v-else-if="!loading" class="tpl-page__empty iwiki-surface">
        <p>这个团队还没有自定义模板。</p>
        <SlButton v-if="canManage" size="sm" @click="openCreate">创建第一个团队模板</SlButton>
        <span v-else>团队管理员创建模板后，会显示在这里。</span>
      </div>
      </section>
    </div>

    <SlModal v-model="showEditor" :title="editing ? '编辑团队模板' : '新建团队模板'" width="720px">
      <div class="tpl-form">
        <SlInput v-model="formName" label="模板名称" placeholder="例如：项目周报" />
        <SlTextarea v-model="formDescription" label="模板说明（可选）" placeholder="这个模板适合什么场景" :rows="2" />
        <label class="tpl-form__label">
          <span>文档类型</span>
          <select v-model="formEditorMode" class="tpl-page__select">
            <option value="rich">富文本</option>
            <option value="markdown">Markdown</option>
          </select>
        </label>
        <SlTextarea
          v-model="formContent"
          label="模板正文"
          placeholder="填写团队统一的文档结构和默认内容…"
          :rows="14"
        />
      </div>
      <template #footer>
        <SlButton variant="secondary" :disabled="saving" @click="showEditor = false">取消</SlButton>
        <SlButton :disabled="saving || !formName.trim()" @click="saveTemplate">
          {{ saving ? '保存中…' : '保存模板' }}
        </SlButton>
      </template>
    </SlModal>
  </div>
</template>

<style scoped>
.tpl-page {
  flex: 1;
  min-height: calc(100vh - var(--iwiki-header-h));
  border-left: 1px solid var(--iwiki-border-subtle);
  background: var(--iwiki-bg);
}
.tpl-page__inner {
  max-width: 68rem;
  margin: 0 auto;
  padding: 1.5rem;
}
.tpl-page__back {
  margin-bottom: 1rem;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--iwiki-muted-fg);
  font: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}
.tpl-page__back:hover { color: var(--iwiki-primary); }
.tpl-page__head {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  align-items: flex-start;
  margin-bottom: 1rem;
}
.tpl-page__eyebrow {
  margin: 0 0 0.25rem;
  color: var(--iwiki-muted-fg);
  font-size: 0.7rem;
  letter-spacing: 0.06em;
}
.tpl-page__title { margin: 0; font-size: 1.6rem; color: var(--iwiki-fg); }
.tpl-page__subtitle { margin: 0.45rem 0 0; color: var(--iwiki-muted-fg); font-size: 0.84rem; }
.tpl-page__alert { margin-bottom: 1rem; }
.tpl-page__target {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  padding: 0.8rem 1rem;
  margin-bottom: 1rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius-lg, 10px);
  background: var(--iwiki-card);
}
.tpl-page__target div { display: flex; flex-direction: column; gap: 0.15rem; }
.tpl-page__target strong { font-size: 0.82rem; }
.tpl-page__target span { color: var(--iwiki-muted-fg); font-size: 0.72rem; }
.tpl-page__select {
  min-width: 12rem;
  padding: 0.5rem 0.7rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  background: #fff;
  font: inherit;
  font-size: 0.82rem;
}
.tpl-page__section { margin-top: 1.5rem; }
.tpl-page__section-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 0.65rem;
}
.tpl-page__section-head h2 { margin: 0; font-size: 0.9rem; color: var(--iwiki-fg); }
.tpl-page__section-head p { margin: 0.2rem 0 0; font-size: 0.72rem; color: var(--iwiki-muted-fg); }
.tpl-page__loading { color: var(--iwiki-muted-fg); }
.tpl-page__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.85rem;
}
.tpl-card {
  padding: 1rem;
  border: 1px solid var(--iwiki-border-subtle);
  min-width: 0;
}
.tpl-card__top { display: flex; align-items: center; justify-content: space-between; }
.tpl-card__icon { color: var(--iwiki-primary); font-size: 1.15rem; }
.tpl-card__mode {
  font-size: 0.68rem;
  padding: 0.15rem 0.4rem;
  border-radius: 999px;
  background: var(--iwiki-muted);
  color: var(--iwiki-muted-fg);
}
.tpl-card__title { margin: 0.7rem 0 0.25rem; font-size: 1rem; color: var(--iwiki-fg); }
.tpl-card__desc { margin: 0; min-height: 2.4em; color: var(--iwiki-muted-fg); font-size: 0.78rem; line-height: 1.5; }
.tpl-card__preview {
  margin: 0.75rem 0;
  padding: 0.65rem;
  min-height: 4.5rem;
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-muted);
  color: var(--iwiki-fg-secondary);
  font-size: 0.72rem;
  line-height: 1.45;
  white-space: pre-wrap;
  overflow: hidden;
}
.tpl-card__actions { display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap; }
.tpl-card__delete {
  border: 0;
  background: transparent;
  color: #dc2626;
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}
.tpl-page__empty {
  padding: 2.25rem;
  text-align: center;
  border: 1px solid var(--iwiki-border-subtle);
  color: var(--iwiki-muted-fg);
}
.tpl-form { display: flex; flex-direction: column; gap: 0.9rem; }
.tpl-form__label { display: flex; flex-direction: column; gap: 0.35rem; font-size: 0.8rem; font-weight: 600; }
@media (max-width: 900px) {
  .tpl-page__grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 640px) {
  .tpl-page__head, .tpl-page__target { flex-direction: column; align-items: stretch; }
  .tpl-page__grid { grid-template-columns: 1fr; }
  .tpl-page__select { width: 100%; min-width: 0; }
}
</style>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import ResourceNotFound from '@/components/ResourceNotFound.vue';
import { api, type GlossaryTerm } from '@/services/api';
import { useGlossary } from '@/composables/wiki/useGlossary';
import { useWikiStore } from '@/stores/wiki';

/** 与后端 services/glossary.ts 的校验上限保持一致 */
const TERM_MAX = 100;
const ALIAS_MAX = 20;
const ALIAS_LENGTH_MAX = 100;
const DEFINITION_MAX = 2000;

const { invalidate: invalidateGlossary } = useGlossary();
/** 管理页只对平台管理员开放：进入时 App 已完成 bootstrap，isPlatformAdmin 可信 */
const wiki = useWikiStore();

const terms = ref<GlossaryTerm[]>([]);
const loading = ref(false);
const loadError = ref('');
const query = ref('');

/** 保存 / 删除后的反馈：成功提示 2.5s 后自动消失，失败常驻直到下次操作 */
const successMessage = ref('');
const errorMessage = ref('');
let successTimer: ReturnType<typeof setTimeout> | null = null;

function flashSuccess(message: string) {
  successMessage.value = message;
  errorMessage.value = '';
  if (successTimer) clearTimeout(successTimer);
  successTimer = setTimeout(() => (successMessage.value = ''), 2500);
}

async function loadTerms() {
  loading.value = true;
  loadError.value = '';
  try {
    const data = await api.listGlossaryTerms(query.value);
    terms.value = data.terms;
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : '加载词条失败';
    terms.value = [];
  } finally {
    loading.value = false;
  }
}

let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(query, () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void loadTerms(), 250);
});

/* ---------------- 新增 / 编辑表单 ---------------- */
const modalOpen = ref(false);
const editingId = ref('');
const saving = ref(false);
const formError = ref('');
const form = ref({ term: '', aliasesText: '', definition: '', docId: '', docTitle: '' });
/** 已选关联文档在列表中不可见时（无权/已删除）也要能回填给管理员看 */
const formDocUnreadable = ref(false);

const fieldErrors = computed(() => {
  const out: { term?: string; aliases?: string; definition?: string } = {};
  const term = form.value.term.trim();
  if (!term) out.term = '原词不能为空';
  else if (term.length > TERM_MAX) out.term = `原词最长 ${TERM_MAX} 个字符`;

  const aliases = parseAliasesText(form.value.aliasesText);
  if (aliases.length > ALIAS_MAX) out.aliases = `别名最多 ${ALIAS_MAX} 个`;
  else if (aliases.some((a) => a.length > ALIAS_LENGTH_MAX)) {
    out.aliases = `单个别名最长 ${ALIAS_LENGTH_MAX} 个字符`;
  }

  if (form.value.definition.trim().length > DEFINITION_MAX) {
    out.definition = `解释最长 ${DEFINITION_MAX} 个字符`;
  }
  return out;
});

const canSubmit = computed(
  () => !saving.value && Object.keys(fieldErrors.value).length === 0
);

/** 别名输入：逗号 / 分号 / 换行 都当分隔符 */
function parseAliasesText(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[,，;；\n\r]+/)) {
    const alias = part.trim();
    if (alias && !out.includes(alias)) out.push(alias);
  }
  return out;
}

function openCreate() {
  editingId.value = '';
  form.value = { term: '', aliasesText: '', definition: '', docId: '', docTitle: '' };
  formDocUnreadable.value = false;
  formError.value = '';
  docQuery.value = '';
  docResults.value = [];
  modalOpen.value = true;
  void searchDocs();
}

function openEdit(term: GlossaryTerm) {
  editingId.value = term.id;
  form.value = {
    term: term.term,
    aliasesText: term.aliases.join('，'),
    definition: term.definition,
    docId: term.docId ?? '',
    docTitle: term.docTitle ?? '',
  };
  formDocUnreadable.value = Boolean(term.docId && !term.docReadable);
  formError.value = '';
  docQuery.value = '';
  docResults.value = [];
  modalOpen.value = true;
  void searchDocs();
}

async function saveTerm() {
  if (!canSubmit.value) return;
  saving.value = true;
  formError.value = '';
  const payload = {
    term: form.value.term.trim(),
    aliases: parseAliasesText(form.value.aliasesText),
    definition: form.value.definition.trim(),
    docId: form.value.docId || null,
  };
  try {
    if (editingId.value) {
      const { term } = await api.updateGlossaryTerm(editingId.value, payload);
      terms.value = terms.value.map((item) => (item.id === term.id ? term : item));
      flashSuccess(`已保存「${term.term}」`);
    } else {
      const { term } = await api.createGlossaryTerm(payload);
      terms.value = [...terms.value, term].sort((a, b) => a.term.localeCompare(b.term, 'zh'));
      flashSuccess(`已新增「${term.term}」`);
    }
    invalidateGlossary();
    modalOpen.value = false;
  } catch (e) {
    formError.value = e instanceof Error ? e.message : '保存失败';
  } finally {
    saving.value = false;
  }
}

/* ---------------- 删除 ---------------- */
const deletingId = ref('');

async function removeTerm(term: GlossaryTerm) {
  if (deletingId.value) return;
  if (!window.confirm(`删除词条「${term.term}」？删除后正文里不再高亮该术语。`)) return;
  deletingId.value = term.id;
  errorMessage.value = '';
  try {
    await api.deleteGlossaryTerm(term.id);
    terms.value = terms.value.filter((item) => item.id !== term.id);
    invalidateGlossary();
    flashSuccess(`已删除「${term.term}」`);
  } catch (e) {
    errorMessage.value = e instanceof Error ? e.message : '删除失败';
  } finally {
    deletingId.value = '';
  }
}

/* ---------------- 关联文档选择 ---------------- */
const docQuery = ref('');
const docResults = ref<{ id: string; spaceId: string; title: string; spaceName: string }[]>([]);
const docSearching = ref(false);
let docTimer: ReturnType<typeof setTimeout> | null = null;

async function searchDocs() {
  docSearching.value = true;
  try {
    const { pages } = await api.searchPickerPages({ q: docQuery.value, limit: 20 });
    docResults.value = pages;
  } catch {
    docResults.value = [];
  } finally {
    docSearching.value = false;
  }
}

watch(docQuery, () => {
  if (docTimer) clearTimeout(docTimer);
  docTimer = setTimeout(() => void searchDocs(), 250);
});

function pickDoc(doc: { id: string; title: string }) {
  form.value.docId = doc.id;
  form.value.docTitle = doc.title;
  formDocUnreadable.value = false;
}

function clearDoc() {
  form.value.docId = '';
  form.value.docTitle = '';
  formDocUnreadable.value = false;
}

onMounted(() => {
  if (wiki.isPlatformAdmin) void loadTerms();
});

onBeforeUnmount(() => {
  if (successTimer) clearTimeout(successTimer);
  if (searchTimer) clearTimeout(searchTimer);
  if (docTimer) clearTimeout(docTimer);
});
</script>

<template>
  <div v-if="!wiki.isPlatformAdmin" class="glossary-page">
    <ResourceNotFound
      title="无权访问"
      :code="null"
      description="公共词库管理仅平台管理员可用，如需维护术语请联系管理员。"
    />
  </div>

  <div v-else class="glossary-page iwiki-animate-in">
    <header class="glossary-head">
      <div>
        <h1 class="glossary-head__title">公共词库</h1>
        <p class="glossary-head__desc">
          维护全站术语（原词 / 别名 / 解释 / 关联文档）。阅读文档时命中的术语会高亮显示，
          悬停可看解释，有权访问关联文档时可直接跳转。增删改仅平台管理员可操作。
        </p>
      </div>
      <SlButton size="sm" @click="openCreate">新增词条</SlButton>
    </header>

    <p v-if="successMessage" class="glossary-banner glossary-banner--ok">{{ successMessage }}</p>
    <p v-if="errorMessage" class="glossary-banner glossary-banner--bad">{{ errorMessage }}</p>
    <p v-if="loadError" class="glossary-banner glossary-banner--bad">{{ loadError }}</p>

    <form class="glossary-search" @submit.prevent="loadTerms">
      <SlInput v-model="query" placeholder="搜索原词 / 别名" />
      <SlButton type="submit" size="sm" variant="secondary" :disabled="loading">搜索</SlButton>
    </form>

    <p v-if="loading" class="iwiki-empty">加载中…</p>

    <SlEmpty
      v-else-if="!terms.length"
      :title="query.trim() ? '没有匹配的词条' : '暂无词条'"
      :description="
        query.trim()
          ? '换个关键词试试，或清空搜索条件查看全部词条。'
          : '点击右上角「新增词条」，把团队常用术语登记进来，文档正文会自动高亮。'
      "
    />

    <div v-else class="glossary-table__wrap">
      <table class="glossary-table">
        <thead>
          <tr>
            <th>原词</th>
            <th>别名</th>
            <th>解释</th>
            <th>关联文档</th>
            <th class="glossary-table__ops-head">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="term in terms" :key="term.id">
            <td class="glossary-table__term">{{ term.term }}</td>
            <td>
              <template v-if="term.aliases.length">
                <span v-for="alias in term.aliases" :key="alias" class="glossary-alias">{{ alias }}</span>
              </template>
              <span v-else class="glossary-muted">—</span>
            </td>
            <td class="glossary-table__def" :title="term.definition">
              <template v-if="term.definition">{{ term.definition }}</template>
              <span v-else class="glossary-muted">—</span>
            </td>
            <td class="glossary-table__doc">
              <template v-if="term.docId">
                <template v-if="term.docTitle">{{ term.docTitle }}</template>
                <span v-else class="glossary-muted">不可访问或已删除</span>
                <code class="glossary-table__doc-id">{{ term.docId }}</code>
              </template>
              <span v-else class="glossary-muted">—</span>
            </td>
            <td class="glossary-table__ops">
              <SlButton size="sm" variant="secondary" @click="openEdit(term)">编辑</SlButton>
              <SlButton
                size="sm"
                variant="danger"
                :disabled="deletingId === term.id"
                @click="removeTerm(term)"
              >
                {{ deletingId === term.id ? '删除中…' : '删除' }}
              </SlButton>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <SlModal v-model="modalOpen" :title="editingId ? '编辑词条' : '新增词条'" width="520px">
      <div class="glossary-form">
        <SlInput
          v-model="form.term"
          label="原词"
          placeholder="如：三级权限"
          :error="form.term ? fieldErrors.term : ''"
          :hint="`必填，最长 ${TERM_MAX} 个字符；正文里命中该词（或别名）时高亮`"
        />
        <SlInput
          v-model="form.aliasesText"
          label="别名"
          placeholder="用逗号分隔，如：权限点，权限位"
          :error="fieldErrors.aliases"
          :hint="`可选，最多 ${ALIAS_MAX} 个，单个最长 ${ALIAS_LENGTH_MAX} 个字符`"
        />
        <SlTextarea
          v-model="form.definition"
          label="解释"
          :rows="5"
          placeholder="术语含义、使用场景等，阅读页悬停时展示"
          :error="fieldErrors.definition"
        />

        <div class="glossary-doc">
          <label class="glossary-doc__label">关联文档</label>
          <div v-if="form.docId" class="glossary-doc__picked">
            <span class="glossary-doc__picked-title">
              {{ form.docTitle || '不可访问或已删除的文档' }}
              <template v-if="formDocUnreadable">（当前账号无权访问，仅保存 ID）</template>
            </span>
            <SlButton size="sm" variant="secondary" type="button" @click="clearDoc">清除</SlButton>
          </div>
          <p v-else class="glossary-hint">可选。选择一篇文档后，阅读页的术语提示里会出现跳转入口。</p>

          <div class="glossary-doc__search">
            <SlInput v-model="docQuery" placeholder="搜索文档标题后选择" />
            <span v-if="docSearching" class="glossary-hint">搜索中…</span>
          </div>
          <ul v-if="docResults.length" class="glossary-doc__list">
            <li v-for="doc in docResults" :key="doc.id">
              <button type="button" class="glossary-doc__item" @click="pickDoc(doc)">
                <span class="glossary-doc__item-title">{{ doc.title }}</span>
                <span class="glossary-doc__item-meta">{{ doc.spaceName }}</span>
              </button>
            </li>
          </ul>
          <p v-else-if="docQuery.trim() && !docSearching" class="glossary-hint">没有匹配的文档</p>
        </div>

        <p v-if="formError" class="glossary-banner glossary-banner--bad">{{ formError }}</p>
      </div>

      <template #footer>
        <div class="glossary-form__actions">
          <SlButton type="button" variant="secondary" :disabled="saving" @click="modalOpen = false">
            取消
          </SlButton>
          <SlButton type="button" :disabled="!canSubmit" @click="saveTerm">
            {{ saving ? '保存中…' : editingId ? '保存修改' : '新增词条' }}
          </SlButton>
        </div>
      </template>
    </SlModal>
  </div>
</template>

<style scoped>
.glossary-page {
  width: 100%;
  max-width: var(--iwiki-content-wide);
  margin: 0 auto;
  padding: 1.25rem 1.75rem 2.5rem;
}
.glossary-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1rem;
}
.glossary-head__title {
  margin: 0 0 0.2rem;
  font-family: var(--iwiki-font-display);
  font-size: 1.25rem;
  font-weight: 700;
  font-style: italic;
  font-synthesis: style;
  letter-spacing: -0.02em;
}
.glossary-head__desc {
  margin: 0;
  max-width: 46rem;
  font-size: 0.8125rem;
  line-height: 1.6;
  color: var(--iwiki-muted-fg);
}
.glossary-banner {
  margin: 0 0 0.75rem;
  padding: 0.5rem 0.75rem;
  border-radius: var(--iwiki-radius);
  font-size: 0.8125rem;
}
.glossary-banner--ok {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
}
.glossary-banner--bad {
  background: #fef2f2;
  color: #dc2626;
}
.glossary-search {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.875rem;
  max-width: 24rem;
}
.glossary-table__wrap {
  overflow-x: auto;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-card);
}
.glossary-table {
  width: 100%;
  min-width: 720px;
  border-collapse: collapse;
  font-size: 0.8125rem;
}
.glossary-table th,
.glossary-table td {
  padding: 0.55rem 0.7rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  text-align: left;
  vertical-align: top;
}
.glossary-table th {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-muted-fg);
  font-weight: 600;
  white-space: nowrap;
}
.glossary-table tbody tr:last-child td { border-bottom: 0; }
.glossary-table__term { font-weight: 600; white-space: nowrap; }
.glossary-table__def {
  max-width: 26rem;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.55;
  color: var(--iwiki-fg-secondary);
}
.glossary-table__doc { max-width: 16rem; }
.glossary-table__doc-id {
  display: block;
  margin-top: 0.15rem;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
  overflow-wrap: anywhere;
}
.glossary-table__ops-head { width: 9.5rem; }
.glossary-table__ops {
  display: flex;
  gap: 0.375rem;
  white-space: nowrap;
}
.glossary-alias {
  display: inline-block;
  margin: 0 0.25rem 0.25rem 0;
  padding: 0.0625rem 0.375rem;
  border-radius: 999px;
  background: var(--iwiki-muted);
  color: var(--iwiki-fg-secondary);
  font-size: 0.6875rem;
}
.glossary-muted { color: var(--iwiki-muted-fg); }

.glossary-form { display: flex; flex-direction: column; gap: 0.875rem; }
.glossary-form__actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}
.glossary-doc { display: flex; flex-direction: column; gap: 0.5rem; }
.glossary-doc__label {
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--iwiki-fg);
}
.glossary-doc__picked {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.4rem 0.6rem;
  border: 1px solid var(--iwiki-primary-border);
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-primary-soft);
}
.glossary-doc__picked-title { font-size: 0.8125rem; color: var(--iwiki-fg); }
.glossary-doc__search { display: flex; align-items: center; gap: 0.5rem; }
.glossary-doc__list {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 11rem;
  overflow-y: auto;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
}
.glossary-doc__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  width: 100%;
  padding: 0.4rem 0.6rem;
  border: none;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  background: transparent;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-fg);
  text-align: left;
  cursor: pointer;
}
.glossary-doc__item:hover { background: var(--iwiki-primary-soft); }
.glossary-doc__item-title { min-width: 0; }
.glossary-doc__item-meta {
  flex-shrink: 0;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
}
.glossary-hint {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.5;
  color: var(--iwiki-muted-fg);
}

@media (max-width: 900px) {
  .glossary-page { padding: 1rem 1rem 2rem; }
  .glossary-head { flex-direction: column; align-items: stretch; }
}
</style>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { diffLines } from 'diff';
import { api } from '@/services/api';

const props = defineProps<{
  pageId: string;
  canEdit: boolean;
  modelValue: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  /** 回滚成功后通知父级刷新正文 */
  (e: 'rolled-back', page: import('@/stores/wiki').WikiPage): void;
}>();

type RevisionRow = {
  revNo: number;
  editorId: string;
  editor: string;
  createdAt: string;
  isSnapshot: boolean;
};

const open = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
});

const loading = ref(false);
const error = ref('');
const revisions = ref<RevisionRow[]>([]);
const selectedRev = ref<number | null>(null);
const selectedContent = ref('');
const currentContent = ref('');
const currentRevLabel = ref<number | null>(null);
const viewMode = ref<'preview' | 'diff'>('preview');
const loadingContent = ref(false);
const rollingBack = ref(false);
const contentCache = new Map<string, string>();
const contentReady = ref(false);
const rollbackUnavailableReason = ref<string | null>(null);
/** markdown-content=仅正文；content-and-config=结构化页面，配置与正文一起还原 */
const scope = ref<'markdown-content' | 'content-and-config'>('markdown-content');
let generation = 0;
let selectionRequest = 0;

const selectedRow = computed(() => revisions.value.find((r) => r.revNo === selectedRev.value) ?? null);
const canRollback = computed(() => props.modelValue && props.canEdit && !loading.value && !loadingContent.value &&
  contentReady.value && !rollingBack.value && !rollbackUnavailableReason.value &&
  currentRevLabel.value !== null && selectedRev.value !== currentRevLabel.value);

watch([() => props.modelValue, () => props.pageId], ([visible]) => {
  generation++;
  selectionRequest++;
  contentCache.clear();
  revisions.value = [];
  selectedRev.value = null;
  selectedContent.value = '';
  currentContent.value = '';
  currentRevLabel.value = null;
  contentReady.value = false;
  loadingContent.value = false;
  loading.value = false;
  error.value = '';
  rollbackUnavailableReason.value = null;
  if (visible) void loadAll();
}, { immediate: true, flush: 'sync' });
onBeforeUnmount(() => { generation++; selectionRequest++; });

async function loadAll() {
  const request = ++generation;
  const pageId = props.pageId;
  selectionRequest++;
  loading.value = true;
  loadingContent.value = false;
  contentReady.value = false;
  error.value = '';
  revisions.value = [];
  selectedRev.value = null;
  selectedContent.value = '';
  currentRevLabel.value = null;
  viewMode.value = 'preview';
  try {
    // 同一响应中的正文与版本号构成一致的回滚基线。
    const result = await api.getPageHistory(pageId);
    if (request !== generation) return;
    revisions.value = result.revisions;
    currentContent.value = result.currentContent;
    currentRevLabel.value = result.currentRevNo;
    rollbackUnavailableReason.value = result.rollbackUnavailableReason;
    scope.value = result.scope;
  } catch (e) {
    if (request === generation) error.value = e instanceof Error ? e.message : '加载历史版本失败';
  } finally {
    if (request === generation) loading.value = false;
  }
}

async function selectRevision(revNo: number) {
  if (rollingBack.value || loading.value) return;
  const request = ++selectionRequest;
  const session = generation;
  const pageId = props.pageId;
  const key = `${pageId}:${revNo}`;
  const isCurrent = () => session === generation && request === selectionRequest;
  selectedRev.value = revNo;
  selectedContent.value = '';
  contentReady.value = false;
  error.value = '';
  loadingContent.value = true;
  try {
    const content = contentCache.get(key) ?? (await api.getRevisionContent(pageId, revNo)).content;
    if (!isCurrent()) return;
    contentCache.set(key, content);
    selectedContent.value = content;
    contentReady.value = true;
  } catch (e) {
    if (isCurrent()) error.value = e instanceof Error ? e.message : '版本内容加载失败；点击该版本重试';
  } finally {
    if (isCurrent()) loadingContent.value = false;
  }
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 超出预算时明确不计算，不把未比较的行标记成新增/删除。 */
type DiffLine = { type: 'same' | 'add' | 'del'; text: string };
const diffResult = computed<{ rows: DiffLine[]; unavailable: boolean }>(() => {
  if (viewMode.value !== 'diff' || !contentReady.value) return { rows: [], unavailable: false };
  const before = selectedContent.value;
  const after = currentContent.value;
  if (before.length + after.length > 500_000 ||
      before.split('\n').length + after.split('\n').length > 6000) {
    return { rows: [], unavailable: true };
  }
  const changes = diffLines(before, after, { timeout: 80, maxEditLength: 1500 });
  if (!changes) return { rows: [], unavailable: true };
  if (before === after) return { rows: [], unavailable: false };
  const rows: DiffLine[] = [];
  for (const change of changes) {
    const lines = change.value.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    for (const text of lines) rows.push({ type: change.added ? 'add' : change.removed ? 'del' : 'same', text });
  }
  return { rows, unavailable: false };
});
const diffRows = computed(() => diffResult.value.rows);
const diffStats = computed(() => {
  let add = 0;
  let del = 0;
  for (const row of diffRows.value) {
    if (row.type === 'add') add++;
    else if (row.type === 'del') del++;
  }
  return { add, del };
});

async function onRollback() {
  const row = selectedRow.value;
  if (!row || !canRollback.value || currentRevLabel.value === null) return;
  const pageId = props.pageId;
  const session = generation;
  const expectedRevNo = currentRevLabel.value;
  const ok = window.confirm(
    `确认将 Markdown 正文恢复到版本 ${row.revNo}（${formatTime(row.createdAt)}）？\n仅恢复正文，不恢复标题、权限或页面配置。恢复操作会生成一个新版本。`
  );
  if (!ok) return;
  rollingBack.value = true;
  error.value = '';
  try {
    const result = await api.rollbackPage(pageId, row.revNo, expectedRevNo);
    emit('rolled-back', result.page);
    if (session !== generation) return;
    contentCache.clear();
    await loadAll();
  } catch (e) {
    if (session === generation) error.value = e instanceof Error ? e.message : '回滚失败';
  } finally {
    rollingBack.value = false;
  }
}

</script>

<template>
  <SlModal v-model="open" title="历史版本" width="880px">
    <p v-if="scope === 'content-and-config'" class="phist__scope">
      该页面为结构化文档，回滚会同时还原该版本的正文与页面配置；标题和权限不参与还原。
    </p>
    <p v-else class="phist__scope">历史仅记录 Markdown 正文，不包含标题、权限或页面配置。</p>
    <p v-if="rollbackUnavailableReason" class="phist__scope">{{ rollbackUnavailableReason }}</p>
    <button type="button" :disabled="loading || rollingBack" @click="loadAll">刷新历史</button>
    <div class="phist">
      <aside class="phist__list">
        <div v-if="loading" class="phist__loading">加载中…</div>
        <p v-else-if="!revisions.length" class="phist__empty">暂无版本记录</p>
        <template v-else>
          <button
            v-for="revision in revisions"
            :key="revision.revNo"
            type="button"
            class="phist__item"
            :class="{ 'phist__item--active': revision.revNo === selectedRev }"
            @click="selectRevision(revision.revNo)"
          >
            <span class="phist__item-top">
              <span class="phist__rev">版本 {{ revision.revNo }}</span>
              <span v-if="revision.revNo === currentRevLabel" class="phist__tag">当前</span>
              <time class="phist__time">{{ formatTime(revision.createdAt) }}</time>
            </span>
            <span class="phist__editor">{{ revision.editor || '未知编辑者' }}</span>
          </button>
        </template>
      </aside>

      <section class="phist__detail">
        <div v-if="!selectedRev" class="phist__placeholder">
          <p>选择左侧版本查看内容预览与差异对比</p>
        </div>
        <template v-else>
          <header class="phist__detail-head">
            <div class="phist__tabs" role="tablist">
              <button
                type="button"
                class="phist__tab"
                :class="{ 'phist__tab--on': viewMode === 'preview' }"
                @click="viewMode = 'preview'"
              >
                内容预览
              </button>
              <button
                type="button"
                class="phist__tab"
                :class="{ 'phist__tab--on': viewMode === 'diff' }"
                @click="viewMode = 'diff'"
              >
                与当前版本对比
              </button>
            </div>
            <div class="phist__actions">
              <span v-if="viewMode === 'diff' && diffStats.add + diffStats.del > 0" class="phist__diffstat">
                <em>+{{ diffStats.add }}</em> / <em class="phist__diffstat-del">-{{ diffStats.del }}</em>
              </span>
              <button
                v-if="canEdit"
                type="button"
                class="phist__rollback"
                :disabled="!canRollback"
                @click="onRollback"
              >
                {{ rollingBack ? '回滚中…' : selectedRev === currentRevLabel ? '当前版本' : '回滚到此版本' }}
              </button>
            </div>
          </header>

          <div v-if="loadingContent" class="phist__loading">加载版本内容…</div>
          <p v-else-if="!contentReady" class="phist__empty">版本内容尚未加载，请点击左侧版本重试</p>
          <div v-else-if="viewMode === 'preview'" class="phist__preview iwiki-prose">
            <SlMarkdownView :content="selectedContent || '（该版本无正文内容）'" />
          </div>
          <div v-else class="phist__diff">
            <p v-if="diffResult.unavailable" class="phist__empty">内容过大或差异过多，未计算差异；请查看正文预览。</p>
            <p v-else-if="!diffRows.length" class="phist__empty">该版本与当前版本内容一致</p>
            <ol v-else class="phist__diff-list">
              <li
                v-for="(row, index) in diffRows"
                :key="index"
                class="phist__diff-row"
                :class="`phist__diff-row--${row.type}`"
              >
                <span class="phist__diff-sign">{{ row.type === 'add' ? '+' : row.type === 'del' ? '−' : ' ' }}</span>
                <span class="phist__diff-text">{{ row.text || ' ' }}</span>
              </li>
            </ol>
          </div>
        </template>
      </section>
    </div>
    <p v-if="error" class="phist__error">{{ error }}</p>
  </SlModal>
</template>

<style scoped>
.phist {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  gap: 1rem;
  min-height: 26rem;
  max-height: 70vh;
}

.phist__list {
  overflow-y: auto;
  border-right: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  padding-right: 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
}

.phist__item {
  text-align: left;
  border: 1px solid transparent;
  background: transparent;
  border-radius: 8px;
  padding: 0.5rem 0.625rem;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  font: inherit;
  color: inherit;
}

.phist__item:hover {
  background: var(--iwiki-muted, #f3f4f6);
}

.phist__item--active {
  background: var(--iwiki-primary-soft, #e8f1ff);
  border-color: var(--iwiki-primary, #2563eb);
}

.phist__item-top {
  display: flex;
  align-items: baseline;
  gap: 0.4rem;
}

.phist__rev {
  font-weight: 600;
  font-size: 0.85rem;
}

.phist__tag {
  font-size: 0.68rem;
  color: var(--iwiki-primary, #2563eb);
  border: 1px solid currentColor;
  border-radius: 999px;
  padding: 0 0.35rem;
  line-height: 1.3;
}

.phist__time {
  margin-left: auto;
  font-size: 0.7rem;
  color: var(--iwiki-fg-tertiary, #9ca3af);
  white-space: nowrap;
}

.phist__editor {
  font-size: 0.75rem;
  color: var(--iwiki-fg-secondary, #6b7280);
}

.phist__detail {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.phist__detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.625rem;
}

.phist__tabs {
  display: inline-flex;
  background: var(--iwiki-muted, #f3f4f6);
  border-radius: 8px;
  padding: 2px;
}

.phist__tab {
  border: none;
  background: transparent;
  font: inherit;
  font-size: 0.8rem;
  padding: 0.25rem 0.7rem;
  border-radius: 6px;
  cursor: pointer;
  color: var(--iwiki-fg-secondary, #6b7280);
}

.phist__tab--on {
  background: #fff;
  color: var(--iwiki-fg, #111827);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.phist__actions {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
}

.phist__diffstat {
  font-size: 0.75rem;
  color: var(--iwiki-fg-secondary, #6b7280);
}

.phist__diffstat em {
  font-style: normal;
  color: #16a34a;
  font-weight: 600;
}

.phist__diffstat em.phist__diffstat-del {
  color: #dc2626;
}

.phist__rollback {
  border: 1px solid var(--iwiki-primary, #2563eb);
  color: var(--iwiki-primary, #2563eb);
  background: #fff;
  font: inherit;
  font-size: 0.8rem;
  font-weight: 600;
  padding: 0.3rem 0.8rem;
  border-radius: 8px;
  cursor: pointer;
}

.phist__rollback:hover:not(:disabled) {
  background: var(--iwiki-primary-soft, #e8f1ff);
}

.phist__rollback:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.phist__preview {
  overflow-y: auto;
  flex: 1;
  min-height: 0;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 8px;
  padding: 0.875rem 1rem;
  font-size: 0.85rem;
}

.phist__diff {
  overflow: auto;
  flex: 1;
  min-height: 0;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 8px;
  background: #fafafa;
}

.phist__diff-list {
  list-style: none;
  margin: 0;
  padding: 0.5rem 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.75rem;
  line-height: 1.55;
}

.phist__diff-row {
  display: flex;
  padding: 0 0.75rem;
  white-space: pre-wrap;
  word-break: break-all;
}

.phist__diff-row--add {
  background: #ecfdf3;
  color: #14532d;
}

.phist__diff-row--del {
  background: #fef2f2;
  color: #7f1d1d;
  text-decoration: line-through;
  text-decoration-color: rgba(220, 38, 38, 0.4);
}

.phist__diff-sign {
  width: 1.1rem;
  flex-shrink: 0;
  user-select: none;
  opacity: 0.7;
}

.phist__diff-text {
  min-width: 0;
}

.phist__placeholder,
.phist__loading,
.phist__empty {
  color: var(--iwiki-fg-tertiary, #9ca3af);
  font-size: 0.85rem;
  padding: 2rem 1rem;
  text-align: center;
}

.phist__error {
  margin: 0.5rem 0 0;
  color: #dc2626;
  font-size: 0.8rem;
}

/* 手机端：左右分栏改为「列表在上、详情在下」，240px 左栏会把详情挤到不可读 */
@media (max-width: 640px) {
  .phist {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    min-height: 0;
  }
  .phist__list {
    max-height: 9rem;
    border-right: none;
    border-bottom: 1px solid var(--iwiki-border-subtle, #e5e7eb);
    padding-right: 0;
    padding-bottom: 0.625rem;
  }
  .phist__detail-head { flex-wrap: wrap; }
  .phist__rollback { min-height: 2.25rem; }
}
</style>

<script setup lang="ts">
/**
 * 页面/文档级评论栏（通用）：只显示属于「当前归属」的评论，底部固定发送框。
 *
 * 归属约定（后端零改动）：发评论时先建 comment，再建一条 annotation，
 * 其 quote 存 marker —— 查询时按 quote 反查评论。
 * marker 由父级给定：
 * - 演示文稿：`slide:<页id>`（按页归属，切页即切换列表）；
 * - 流程图 / 表格：`doc:<文档id>`（对整个文档生效）。
 * 比起给后端加归属字段，这条路完全复用现有 comments/annotations 接口。
 *
 * 归属未知（marker 为空）时兜底展示全部页面/文档级评论，功能不整体失效。
 */
import { computed, ref, watch } from 'vue';
import { api } from '@/services/api';
import type { PageAnnotation, PageComment } from '@/types/comment';
import { commentAvatarUrl } from '@/utils/avatar';

const props = withDefaults(
  defineProps<{
    pageId: string;
    /** 评论归属：annotation.quote 等于它才显示；为空时兜底展示全部 */
    marker: string;
    /** 头部归属标签（如「第 2 页」「文档评论」） */
    label?: string;
    viewerId: string;
    canModerate?: boolean;
  }>(),
  { canModerate: false, label: '', marker: '' }
);

/** 收起评论栏（列宽动画与「拉回」把手由父级 PageView 统一处理） */
const emit = defineEmits<{ collapse: [] }>();

/** 页面/文档级评论的 quote 前缀家族（兜底展示时用） */
const PAGE_QUOTE_PREFIXES = ['slide:', 'doc:'];

const comments = ref<PageComment[]>([]);
const annotations = ref<PageAnnotation[]>([]);
const loading = ref(false);
const error = ref('');
const sending = ref(false);
const draft = ref('');
const commentType = ref<'comment' | 'question'>('comment');

async function load() {
  if (!props.pageId) return;
  loading.value = true;
  error.value = '';
  try {
    const res = await api.getPageComments(props.pageId);
    comments.value = res.comments;
    annotations.value = res.annotations;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '评论加载失败';
  } finally {
    loading.value = false;
  }
}

/** 当前归属的评论 id 集合：来自 quote === marker 的标注 */
const markerCommentIds = computed(() => {
  const ids = new Set<string>();
  if (!props.marker) return ids;
  for (const ann of annotations.value) {
    if (ann.quote === props.marker && ann.commentId) ids.add(ann.commentId);
  }
  return ids;
});

const markerComments = computed(() => comments.value.filter((c) => markerCommentIds.value.has(c.id)));

/** 兜底：归属未知时展示全部页面/文档级评论，保证评论功能始终可用 */
const fallbackComments = computed(() => {
  const map = new Map<string, PageAnnotation>();
  for (const ann of annotations.value) {
    if (PAGE_QUOTE_PREFIXES.some((prefix) => ann.quote.startsWith(prefix)) && ann.commentId) {
      map.set(ann.commentId, ann);
    }
  }
  return comments.value
    .filter((c) => map.has(c.id))
    .map((c) => ({ comment: c, pageAnnotation: map.get(c.id)! }));
});

const usingFallback = computed(() => !props.marker);

const visibleList = computed(() =>
  usingFallback.value
    ? fallbackComments.value
    : markerComments.value.map((comment) => ({ comment, pageAnnotation: null as PageAnnotation | null }))
);

function isOwn(comment: PageComment) {
  return comment.userId === props.viewerId;
}
function canDelete(comment: PageComment) {
  return isOwn(comment) || props.canModerate;
}

async function send() {
  const content = draft.value.trim();
  if (!content || sending.value) return;
  if (!props.marker) {
    error.value = '内容还在加载，请稍等一瞬再发送';
    return;
  }
  sending.value = true;
  error.value = '';
  try {
    const { comment } = await api.createPageComment(props.pageId, content, null, commentType.value);
    // 用标注把评论挂到当前归属（quote = marker）
    await api.createPageAnnotation(props.pageId, {
      quote: props.marker,
      body: '',
      commentId: comment.id,
    });
    draft.value = '';
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '评论发送失败';
  } finally {
    sending.value = false;
  }
}

function onComposerKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void send();
  }
}

async function removeComment(comment: PageComment) {
  if (!window.confirm('删除这条评论？')) return;
  error.value = '';
  try {
    await api.deletePageComment(comment.id);
    // 同步清掉归属标注，不留孤儿数据
    const ann = annotations.value.find(
      (item) => item.commentId === comment.id && PAGE_QUOTE_PREFIXES.some((prefix) => item.quote.startsWith(prefix))
    );
    if (ann) await api.deletePageAnnotation(ann.id);
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '评论删除失败';
  }
}

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const now = Date.now();
  const diff = now - date.getTime();
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

watch(() => [props.pageId, props.marker], load, { immediate: true });

defineExpose({ count: computed(() => visibleList.value.length) });
</script>

<template>
  <aside class="sl-comments">
    <header class="sl-comments__head">
      <span class="sl-comments__title">{{ label || '评论' }}</span>
      <span v-if="visibleList.length" class="sl-comments__count">({{ visibleList.length }})</span>
      <button
        type="button"
        class="sl-comments__collapse"
        title="收起评论栏"
        aria-label="收起评论栏"
        @click="emit('collapse')"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
    </header>

    <div class="sl-comments__list">
      <p v-if="loading" class="sl-comments__hint">加载评论中…</p>
      <p v-else-if="!visibleList.length" class="sl-comments__empty">
        还没有评论，在下方输入框发表第一条吧。
      </p>
      <article v-for="entry in visibleList" :key="entry.comment.id" class="sl-comments__item">
        <img class="sl-comments__avatar" :src="commentAvatarUrl(entry.comment)" :alt="''" loading="lazy" />
        <div class="sl-comments__bubble">
          <div class="sl-comments__meta">
            <span v-if="entry.comment.commentType === 'question'">提问 · </span><span class="sl-comments__name">{{ entry.comment.userName || '匿名用户' }}</span>
            <time class="sl-comments__time">{{ formatTime(entry.comment.createdAt) }}</time>
            <button
              v-if="canDelete(entry.comment)"
              type="button"
              class="sl-comments__del"
              title="删除这条评论"
              @click="removeComment(entry.comment)"
            >✕</button>
          </div>
          <p class="sl-comments__content">{{ entry.comment.content }}</p>
        </div>
      </article>
    </div>

    <footer class="sl-comments__composer">
      <label>评论类型 <select v-model="commentType"><option value="comment">普通评论</option><option value="question">提问 · 加入 QA 广场</option></select></label>
      <textarea
        v-model="draft"
        class="sl-comments__input"
        rows="3"
        placeholder="发表评论…（Enter 发送，Shift+Enter 换行）"
        @keydown="onComposerKeydown"
      />
      <button
        type="button"
        class="sl-comments__send"
        :disabled="!draft.trim() || sending || !marker"
        :title="marker ? '发表评论' : '内容加载中…'"
        @click="send"
      >
        {{ sending ? '发送中…' : '发送' }}
      </button>
    </footer>

    <p v-if="error" class="sl-comments__error-bar" role="alert">{{ error }}</p>
  </aside>
</template>

<style scoped>
.sl-comments {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--iwiki-card);
  font-size: 0.8rem;
}
.sl-comments__head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.sl-comments__title { font-weight: 600; color: var(--iwiki-fg-secondary); }
.sl-comments__count { font-size: 0.7rem; color: var(--iwiki-muted-fg); }
/* 收回按钮：与 CommentSidebar 的 ghost 收回按钮同一套（22px、悬停浅底） */
.sl-comments__collapse {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--iwiki-muted-fg);
  cursor: pointer;
}
.sl-comments__collapse:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }
.sl-comments__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0.6rem 0.6rem;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}
.sl-comments__hint,
.sl-comments__error,
.sl-comments__empty {
  margin: 0.5rem 0.2rem;
  font-size: 0.74rem;
  color: var(--iwiki-muted-fg);
}
.sl-comments__error { color: var(--iwiki-danger, #dc2626); }
.sl-comments__item { display: flex; gap: 0.4rem; }
.sl-comments__avatar {
  flex: none;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 50%;
  background: var(--iwiki-muted, #eef0f3);
  object-fit: cover;
}
.sl-comments__bubble {
  flex: 1;
  min-width: 0;
  padding: 0.4rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  background: var(--iwiki-card);
}
.sl-comments__meta { display: flex; align-items: center; gap: 0.35rem; }
.sl-comments__name { font-size: 0.72rem; font-weight: 600; color: var(--iwiki-fg-secondary); }
.sl-comments__time { font-size: 0.66rem; color: var(--iwiki-muted-fg); }
.sl-comments__del {
  margin-left: auto;
  border: 0;
  background: transparent;
  color: var(--iwiki-muted-fg);
  font-size: 0.68rem;
  cursor: pointer;
  opacity: 0;
  transition: opacity var(--iwiki-duration, 0.16s) var(--iwiki-ease, ease);
}
.sl-comments__item:hover .sl-comments__del { opacity: 1; }
.sl-comments__del:hover { color: var(--iwiki-danger, #dc2626); }
.sl-comments__content {
  margin: 0.2rem 0 0;
  font-size: 0.78rem;
  line-height: 1.45;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
/* 发送框固定在底部 */
.sl-comments__composer {
  flex: none;
  display: flex;
  gap: 0.45rem;
  align-items: flex-end;
  padding: 0.7rem 0.7rem 0.5rem;
  border-top: 1px solid var(--iwiki-border-subtle);
  background: var(--iwiki-card);
}
/* 发送失败的提示贴在上方，避免被忽略（原来在列表顶部） */
.sl-comments__error-bar {
  flex: none;
  margin: 0;
  padding: 0.4rem 0.7rem 0.6rem;
  background: var(--iwiki-card);
  font-size: 0.72rem;
  color: var(--iwiki-danger, #dc2626);
}
.sl-comments__input {
  flex: 1;
  min-width: 0;
  padding: 0.5rem 0.6rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  background: var(--iwiki-card);
  color: var(--iwiki-fg);
  font: inherit;
  font-size: 0.78rem;
  resize: none;
  box-sizing: border-box;
}
.sl-comments__input:focus { outline: none; border-color: var(--iwiki-primary-border, #c7d9ff); }
.sl-comments__send {
  flex: none;
  padding: 0.55rem 0.9rem;
  border: 1px solid var(--iwiki-primary-border, #c7d9ff);
  border-radius: 8px;
  background: var(--iwiki-primary, #2563eb);
  color: #fff;
  font: inherit;
  font-size: 0.76rem;
  cursor: pointer;
}
.sl-comments__send:hover:not(:disabled) { filter: brightness(1.06); }
.sl-comments__send:disabled { opacity: 0.5; cursor: not-allowed; }
</style>

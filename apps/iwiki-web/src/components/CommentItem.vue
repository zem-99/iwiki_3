<script setup lang="ts">
import { computed, ref, toRef } from 'vue';
import { api } from '@/services/api';
import type { PageAnnotation, PageComment, SelectionInfo } from '@/types/comment';
import { removeQuoteFromSource } from '@/utils/annotation-dom';
import { useAnnotationSelection } from '@/composables/wiki/useAnnotationSelection';
import AnnotationToolbar from '@/components/AnnotationToolbar.vue';
import AnnotationNotes from '@/components/AnnotationNotes.vue';
import AnnotationEditorModal from '@/components/AnnotationEditorModal.vue';
import MentionTextarea from '@/components/MentionTextarea.vue';
import { normalizeAvatarUrl } from '@/utils/avatar';

const props = defineProps<{
  comment: PageComment;
  pageId: string;
  viewerId: string;
  annotations: PageAnnotation[];
  /** 楼中楼回复（仅顶层评论有） */
  replies?: PageComment[];
  /** 回复自己的批注分组（由评论区统一计算，避免逐条过滤） */
  annotationsByComment?: Map<string, PageAnnotation[]>;
  /** 回复层级：true 时不再显示「回复」按钮（最多两级） */
  isReply?: boolean;
  /** 平台管理员：可删除他人评论与批注（编辑仍限本人） */
  canModerate?: boolean;
}>();
const emit = defineEmits<{
  'comment-updated': [PageComment];
  'comment-deleted': [string];
  'annotations-changed': [];
  'reply-created': [PageComment];
}>();

const bodyRef = ref<HTMLElement | null>(null);
const editing = ref(false);
const draft = ref('');
const replying = ref(false);
const replyDraft = ref('');
const replySubmitting = ref(false);
const editorOpen = ref(false);
const pendingSelection = ref<SelectionInfo | null>(null);
const editingAnnotationId = ref('');
const editingBody = ref('');
/** 共享空数组：回复没有批注时避免每次渲染新建数组，触发深度 watch 重绘 */
const EMPTY_ANNOTATIONS: PageAnnotation[] = [];

const isOwn = computed(() => props.comment.userId === props.viewerId);
const annotationRef = toRef(props, 'annotations');

async function removeAnnotationById(annotationId: string) {
  try {
    await api.deletePageAnnotation(annotationId);
    emit('annotations-changed');
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '取消批注失败');
  }
}

const annotationLayer = useAnnotationSelection({
  container: bodyRef,
  annotations: annotationRef,
  canCut: () => isOwn.value,
  onCut: cutSelection,
  onAnnotate: (selection) => {
    pendingSelection.value = selection;
    editingAnnotationId.value = '';
    editingBody.value = '';
    editorOpen.value = true;
  },
  onRemove: removeAnnotationById,
});

function openAnnotationEditor(annotation: PageAnnotation) {
  pendingSelection.value = null;
  editingAnnotationId.value = annotation.id;
  editingBody.value = annotation.body;
  editorOpen.value = true;
}

/** 点击正文里的高亮：打开对应批注 */
function onClickBody(event: MouseEvent) {
  const mark = (event.target as HTMLElement | null)?.closest?.('mark[data-anno-id]') as
    | HTMLElement
    | null;
  const id = mark?.dataset.annoId;
  if (!id) return;
  const annotation = props.annotations.find((item) => item.id === id);
  if (annotation) openAnnotationEditor(annotation);
}

async function submitAnnotation(text: string) {
  try {
    if (editingAnnotationId.value) {
      await api.updatePageAnnotation(editingAnnotationId.value, text);
    } else {
      const selection = pendingSelection.value;
      if (!selection) return;
      await api.createPageAnnotation(props.pageId, {
        quote: selection.text,
        prefix: selection.prefix,
        suffix: selection.suffix,
        startOffset: selection.startOffset,
        endOffset: selection.endOffset,
        body: text,
        commentId: props.comment.id,
      });
    }
    editorOpen.value = false;
    emit('annotations-changed');
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '保存批注失败');
  }
}

async function cutSelection(selection: SelectionInfo) {
  const next = removeQuoteFromSource(props.comment.content, selection);
  if (next === null) {
    window.alert('剪切失败：选中文字与评论源文不完全一致，请改用「编辑」处理。');
    return;
  }
  if (!window.confirm('剪切会从评论原文中删除这段文字，确定继续？')) return;
  try {
    const { comment } = await api.updatePageComment(props.comment.id, next);
    emit('comment-updated', comment);
    emit('annotations-changed');
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '剪切失败');
  }
}

function startEdit() {
  draft.value = props.comment.content;
  editing.value = true;
}

async function saveEdit() {
  const content = draft.value.trim();
  if (!content) return;
  try {
    const { comment } = await api.updatePageComment(props.comment.id, content);
    emit('comment-updated', comment);
    editing.value = false;
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '保存评论失败');
  }
}

async function removeComment() {
  if (!window.confirm('删除这条评论？其上的批注也会一并删除。')) return;
  try {
    await api.deletePageComment(props.comment.id);
    emit('comment-deleted', props.comment.id);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '删除评论失败');
  }
}

async function submitReply() {
  const content = replyDraft.value.trim();
  if (!content) return;
  replySubmitting.value = true;
  try {
    const { comment } = await api.createPageComment(props.pageId, content, props.comment.id);
    emit('reply-created', comment);
    replyDraft.value = '';
    replying.value = false;
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '发表回复失败');
  } finally {
    replySubmitting.value = false;
  }
}

function formatTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}
</script>

<template>
  <!-- id 供邮件/通知链接定位（?comment=<id>），回复也挂在自己的 id 上 -->
  <article :id="`comment-${comment.id}`" class="comment-item">
    <header class="comment-item__head">
      <SlAvatar
        :name="comment.userName || '匿名'"
        :src="normalizeAvatarUrl(comment.avatarUrl)"
        size="sm"
      />
      <div class="comment-item__meta">
        <span class="comment-item__name">{{ comment.userName || '匿名' }}</span>
        <span class="comment-item__time">
          {{ formatTime(comment.createdAt) }}
          <template v-if="comment.updatedAt !== comment.createdAt"> · 已编辑</template>
        </span>
      </div>
      <div v-if="!editing" class="comment-item__actions">
        <button v-if="!isReply" type="button" class="comment-item__btn" @click="replying = !replying">
          回复
        </button>
        <template v-if="isOwn">
          <button type="button" class="comment-item__btn" @click="startEdit">编辑</button>
          <button type="button" class="comment-item__btn" @click="removeComment">删除</button>
        </template>
        <button
          v-else-if="canModerate"
          type="button"
          class="comment-item__btn"
          title="平台管理员可删除违规评论"
          @click="removeComment"
        >
          删除（管理员）
        </button>
      </div>
    </header>

    <div v-if="editing" class="comment-item__edit">
      <MentionTextarea v-model="draft" :rows="4" placeholder="支持 Markdown；输入 @ 提及成员" />
      <div class="comment-item__edit-actions">
        <SlButton size="sm" variant="secondary" @click="editing = false">取消</SlButton>
        <SlButton size="sm" :disabled="!draft.trim()" @click="saveEdit">保存</SlButton>
      </div>
    </div>

    <div
      v-else
      ref="bodyRef"
      class="comment-item__body anno-host"
      @mouseup="annotationLayer.onMouseUp"
      @click="onClickBody"
    >
      <SlMarkdownView :content="comment.content" />
    </div>

    <AnnotationNotes
      :annotations="annotations"
      :orphan-ids="annotationLayer.orphanIds.value"
      :can-moderate="canModerate"
      @edit="openAnnotationEditor"
      @remove="(annotation: PageAnnotation) => removeAnnotationById(annotation.id)"
    />

    <AnnotationToolbar
      :state="annotationLayer.toolbar"
      @annotate="annotationLayer.annotateSelection"
      @copy="annotationLayer.copySelection"
      @cut="annotationLayer.cutSelection"
      @remove="annotationLayer.removeAnnotation"
    />

    <AnnotationEditorModal
      v-model="editorOpen"
      :selection="pendingSelection"
      :initial-body="editingAnnotationId ? editingBody : undefined"
      :readonly="Boolean(editingAnnotationId) && !isOwn"
      @submit="submitAnnotation"
    />

    <div v-if="replying && !isReply" class="comment-item__reply-box">
      <MentionTextarea
        v-model="replyDraft"
        :rows="3"
        :placeholder="`回复 ${comment.userName || '匿名'}（支持 Markdown；输入 @ 提及成员）`"
      />
      <div class="comment-item__edit-actions">
        <SlButton size="sm" variant="secondary" @click="replying = false">取消</SlButton>
        <SlButton size="sm" :disabled="!replyDraft.trim() || replySubmitting" @click="submitReply">
          {{ replySubmitting ? '回复中…' : '发表回复' }}
        </SlButton>
      </div>
    </div>

    <div v-if="replies?.length" class="comment-item__replies">
      <CommentItem
        v-for="reply in replies"
        :key="reply.id"
        :comment="reply"
        :page-id="pageId"
        :viewer-id="viewerId"
        :annotations="annotationsByComment?.get(reply.id) ?? EMPTY_ANNOTATIONS"
        :annotations-by-comment="annotationsByComment"
        :can-moderate="canModerate"
        is-reply
        @comment-updated="(updated: PageComment) => emit('comment-updated', updated)"
        @comment-deleted="(id: string) => emit('comment-deleted', id)"
        @annotations-changed="emit('annotations-changed')"
      />
    </div>
  </article>
</template>

<style scoped>
.comment-item {
  padding: 0.85rem 0.9rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  background: var(--iwiki-card);
  /* 从邮件链接跳进来时，避免被吸顶标题栏挡住 */
  scroll-margin-top: 5rem;
}
/* 定位到某条评论时的短暂高亮（由 CommentSidebar 按 ?comment= 添加/移除） */
.comment-item--highlight {
  border-color: var(--iwiki-primary-border);
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.16);
}
.comment-item__head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}
.comment-item__meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.comment-item__name { font-size: 0.84rem; font-weight: 600; color: var(--iwiki-fg); }
.comment-item__time { font-size: 0.72rem; color: var(--iwiki-muted-fg); }
.comment-item__actions { margin-left: auto; display: flex; gap: 0.4rem; }
.comment-item__btn {
  padding: 0.15rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: transparent;
  color: var(--iwiki-muted-fg);
  font: inherit;
  font-size: 0.72rem;
  cursor: pointer;
}
.comment-item__btn:hover { border-color: var(--iwiki-primary-border); color: var(--iwiki-primary); }
.comment-item__body { font-size: 0.86rem; }
.comment-item__edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.4rem;
  margin-top: 0.5rem;
}
.comment-item__reply-box {
  margin-top: 0.6rem;
  padding-top: 0.6rem;
  border-top: 1px dashed var(--iwiki-border-subtle);
}
.comment-item__replies {
  display: grid;
  gap: 0.5rem;
  margin-top: 0.65rem;
  padding-left: 0.9rem;
  border-left: 2px solid var(--iwiki-border-subtle);
}
</style>

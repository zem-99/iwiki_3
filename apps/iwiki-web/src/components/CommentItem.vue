<script setup lang="ts">
import { computed, ref } from 'vue';
import { api } from '@/services/api';
import type { PageComment } from '@/types/comment';
import MentionTextarea from '@/components/MentionTextarea.vue';
import { commentAvatarUrl } from '@/utils/avatar';

const props = defineProps<{
  comment: PageComment;
  pageId: string;
  viewerId: string;
  /** 楼中楼回复（仅顶层评论有） */
  replies?: PageComment[];
  /** 回复层级：true 时不再显示「回复」按钮（最多两级） */
  isReply?: boolean;
  /** 平台管理员：可删除他人评论（编辑仍限本人） */
  canModerate?: boolean;
  /** 回复区由外层（评论栏）折叠渲染时，本组件不再自带展开的回复列表 */
  hideReplies?: boolean;
}>();
const emit = defineEmits<{
  'comment-updated': [PageComment];
  'comment-deleted': [string];
  'reply-created': [PageComment];
}>();

const editing = ref(false);
const draft = ref('');
const replying = ref(false);
const replyDraft = ref('');
const replySubmitting = ref(false);

const isOwn = computed(() => props.comment.userId === props.viewerId);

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
  if (!window.confirm('删除这条评论？')) return;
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
        :src="commentAvatarUrl(comment)"
        size="sm"
      />
      <div class="comment-item__meta">
        <span v-if="comment.commentType === 'question'" class="comment-item__question">提问</span>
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

    <div v-else class="comment-item__body">
      <SlMarkdownView :content="comment.content" />
    </div>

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

    <div v-if="replies?.length && !hideReplies" class="comment-item__replies">
      <CommentItem
        v-for="reply in replies"
        :key="reply.id"
        :comment="reply"
        :page-id="pageId"
        :viewer-id="viewerId"
        :can-moderate="canModerate"
        is-reply
        @comment-updated="(updated: PageComment) => emit('comment-updated', updated)"
        @comment-deleted="(id: string) => emit('comment-deleted', id)"
      />
    </div>
  </article>
</template>

<style scoped>
.comment-item__question { background:#edf2ff; color:#4265c4; border-radius:4px; padding:2px 5px; font-size:11px; }
.comment-item {
  padding: 0.5rem 0.4rem;
  border-radius: 6px;
  background: transparent;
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
  margin-bottom: 0.4rem;
}
.comment-item__meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.comment-item__name { font-size: 0.8rem; font-weight: 600; color: var(--iwiki-fg); }
.comment-item__time { font-size: 0.68rem; color: var(--iwiki-muted-fg); }
.comment-item__actions { margin-left: auto; display: flex; gap: 0.25rem; opacity: 0; transition: opacity 0.12s ease; }
/* 飞书式：悬停评论卡时才浮现操作按钮 */
.comment-item:hover .comment-item__actions { opacity: 1; }
/* 触屏设备没有 hover：操作按钮常显，否则无法回复/删除评论 */
@media (hover: none) and (pointer: coarse) {
  .comment-item__actions { opacity: 1; }
}
.comment-item__btn {
  padding: 0.12rem 0.45rem;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--iwiki-muted-fg);
  font: inherit;
  font-size: 0.7rem;
  cursor: pointer;
}
.comment-item__btn:hover { background: var(--iwiki-primary-soft); color: var(--iwiki-primary); }
.comment-item__body { font-size: 0.8rem; color: var(--iwiki-fg); overflow-wrap: anywhere; }
.comment-item__edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.4rem;
  margin-top: 0.5rem;
}
.comment-item__reply-box {
  margin-top: 0.5rem;
  padding-top: 0.5rem;
  border-top: 1px dashed var(--iwiki-border-subtle);
}
.comment-item__replies {
  display: grid;
  gap: 0.35rem;
  margin-top: 0.5rem;
  padding-left: 0.7rem;
  border-left: 2px solid var(--iwiki-border-subtle);
}

@media(hover:none) and (pointer:coarse){.comment-item__actions{opacity:1;flex-wrap:wrap}.comment-item__btn{min-height:44px;min-width:44px}.comment-item__head{flex-wrap:wrap}}
</style>

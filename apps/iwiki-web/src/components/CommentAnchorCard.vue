<script setup lang="ts">
/**
 * 锚点评论组卡（同一语句的多条评论折叠在一张卡下）。
 *
 * 抽成组件的理由：同一张卡要在评论栏里出现两次——
 * 1) 浮层（与原文行等高、随正文滚动）；
 * 2) 锚点定位不到时的降级区（正文已变更，按列表顺序展示）。
 * 两份渲染共用一套折叠/回复逻辑，复制模板必然埋 bug。
 */
import { computed } from 'vue';
import type { PageAnnotation, PageComment } from '@/types/comment';
import CommentItem from '@/components/CommentItem.vue';

const props = defineProps<{
  group: { key: string; anchor: PageAnnotation; comments: PageComment[] };
  pageId: string;
  /** 当前浏览者（判断是否本人评论、可否删除） */
  viewerId: string;
  canModerate?: boolean;
  /** 回复索引（顶层评论 id → 回复列表） */
  repliesByParent: Map<string, PageComment[]>;
  expandedGroups: Set<string>;
  expandedReplies: Set<string>;
  active?: boolean;
  /** 锚点在正文里已定位不到（内容变更）：提示「原文已变更」 */
  stale?: boolean;
}>();

const emit = defineEmits<{
  'toggle-group': [key: string];
  'toggle-replies': [commentId: string];
  /** 点击引用：回到正文锚点 */
  locate: [commentId: string];
  'comment-updated': [comment: PageComment];
  'comment-deleted': [commentId: string];
  'reply-created': [comment: PageComment];
}>();

const first = computed(() => props.group.comments[0]);
const rest = computed(() => props.group.comments.slice(1));
const replyCount = (id: string) => props.repliesByParent.get(id)?.length ?? 0;
const repliesOf = (id: string) => props.repliesByParent.get(id) ?? [];
</script>

<template>
  <div
    class="cmt-anchor"
    :data-float-group="group.key"
    :class="{ 'cmt-anchor--active': active }"
  >
    <span
      class="cmt-anchor__quote"
      :title="stale ? `${group.anchor.quote}（原文已变更）` : group.anchor.quote"
      @click="emit('locate', first.id)"
    >{{ group.anchor.quote }}</span>
    <span v-if="stale" class="cmt-anchor__stale">原文已变更</span>
    <CommentItem
      :comment="first"
      :page-id="pageId"
      :viewer-id="viewerId"
      :can-moderate="canModerate ?? false"
      :replies="repliesOf(first.id)"
      hide-replies
      @comment-updated="emit('comment-updated', $event)"
      @comment-deleted="emit('comment-deleted', $event)"
      @reply-created="emit('reply-created', $event)"
    />
    <!-- 折叠开关行：查看回复（首条评论的回复）+ 显示更多评论（同句其余评论） -->
    <div
      v-if="replyCount(first.id) > 0 || group.comments.length > 1"
      class="cmt-anchor__toggles"
    >
      <button
        v-if="replyCount(first.id) > 0"
        type="button"
        class="cmt-anchor__toggle"
        @click="emit('toggle-replies', first.id)"
      >
        {{ expandedReplies.has(first.id) ? '收起回复' : `查看回复 (${replyCount(first.id)})` }}
      </button>
      <button
        v-if="group.comments.length > 1"
        type="button"
        class="cmt-anchor__toggle"
        @click="emit('toggle-group', group.key)"
      >
        {{ expandedGroups.has(group.key) ? '收起评论' : `显示更多评论 (${group.comments.length - 1})` }}
      </button>
    </div>
    <div v-show="expandedReplies.has(first.id)" class="cmt-anchor__rest">
      <CommentItem
        v-for="reply in repliesOf(first.id)"
        :key="reply.id"
        :comment="reply"
        :page-id="pageId"
        :viewer-id="viewerId"
        :can-moderate="canModerate ?? false"
        is-reply
        @comment-updated="emit('comment-updated', $event)"
        @comment-deleted="emit('comment-deleted', $event)"
      />
    </div>
    <template v-if="group.comments.length > 1">
      <div v-show="expandedGroups.has(group.key)" class="cmt-anchor__rest">
        <template v-for="comment in rest" :key="comment.id">
          <CommentItem
            :comment="comment"
            :page-id="pageId"
            :viewer-id="viewerId"
            :can-moderate="canModerate ?? false"
            :replies="repliesOf(comment.id)"
            hide-replies
            @comment-updated="emit('comment-updated', $event)"
            @comment-deleted="emit('comment-deleted', $event)"
            @reply-created="emit('reply-created', $event)"
          />
          <template v-if="replyCount(comment.id) > 0">
            <div class="cmt-anchor__toggles">
              <button
                type="button"
                class="cmt-anchor__toggle"
                @click="emit('toggle-replies', comment.id)"
              >
                {{ expandedReplies.has(comment.id) ? '收起回复' : `查看回复 (${replyCount(comment.id)})` }}
              </button>
            </div>
            <div v-show="expandedReplies.has(comment.id)" class="cmt-anchor__rest">
              <CommentItem
                v-for="reply in repliesOf(comment.id)"
                :key="reply.id"
                :comment="reply"
                :page-id="pageId"
                :viewer-id="viewerId"
                :can-moderate="canModerate ?? false"
                is-reply
                @comment-updated="emit('comment-updated', $event)"
                @comment-deleted="emit('comment-deleted', $event)"
              />
            </div>
          </template>
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.cmt-anchor {
  padding: 0.15rem 0;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  transition: background-color 0.15s ease;
}
.cmt-anchor:hover { background: var(--iwiki-muted, #f7f8fa); }
.cmt-anchor--active { background: var(--iwiki-primary-soft); border-radius: 6px; }
.cmt-anchor__quote {
  display: block;
  margin: 0.35rem 0.9rem 0;
  padding: 0.18rem 0.45rem;
  border-left: 2px solid rgba(224, 79, 79, 0.7);
  font-size: 0.72rem;
  color: var(--iwiki-muted-fg);
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow-wrap: anywhere;
}
.cmt-anchor__quote:hover { color: var(--iwiki-fg); }
.cmt-anchor__stale {
  display: inline-block;
  margin: 0.25rem 0.9rem 0;
  padding: 0.05rem 0.4rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  font-size: 0.66rem;
  color: var(--iwiki-muted-fg);
}
.cmt-anchor__toggles {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 0.4rem;
  margin: 0.3rem 0.7rem 0.35rem 0.9rem;
}
.cmt-anchor__toggle {
  padding: 0.12rem 0.55rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: transparent;
  color: var(--iwiki-muted-fg);
  font: inherit;
  font-size: 0.68rem;
  cursor: pointer;
}
.cmt-anchor__toggle:hover { border-color: var(--iwiki-primary-border); color: var(--iwiki-primary); }
@media (hover: none) and (pointer: coarse) {
  .cmt-anchor__toggle { padding: 0.35rem 0.7rem; font-size: 0.75rem; }
}
.cmt-anchor__rest {
  margin-top: 0.4rem;
  padding-top: 0.3rem;
  border-top: 1px dashed var(--iwiki-border-subtle);
  display: grid;
  gap: 0.3rem;
}
</style>

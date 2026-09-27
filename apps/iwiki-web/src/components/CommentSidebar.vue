<script setup lang="ts">
/**
 * 查看页右侧评论栏（对标飞书 / 公众号划线批注）：
 * - 评论全部来自「选中文本 → 气泡评论」：提交/取消在右栏对应行高位置的输入卡上完成
 *   （✅ 发表 / ❌ 取消），没有底部发送框；
 * - 已发表的锚点评论卡浮层定位在右栏中与原文等高的位置，随正文滚动实时同步；
 * - 无锚点的旧评论在列表底部顺序展示；线程渲染复用 CommentItem（回复/编辑/批注保留）。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '@/services/api';
import type { PageAnnotation, PageComment } from '@/types/comment';
import CommentItem from '@/components/CommentItem.vue';
import CommentLimitDialog from '@/components/CommentLimitDialog.vue';
import MentionTextarea from '@/components/MentionTextarea.vue';
import { useWikiStore } from '@/stores/wiki';
import type { PageCommentLimits } from '@/types/comment';

const props = defineProps<{
  pageId: string;
  publisherId?: string;
  /** 正文视口当前命中的锚点评论（scrollspy 写入；卡片高亮） */
  activeCommentId?: string;
  /**
   * 各锚点批注当前的视口 top（px），由 PageView 滚动帧持续刷新；
   * 卡片据此定位（评论栏与原文同步滚动）。
   */
  anchorTops?: Record<string, number>;
  /** 待提交锚点（输入卡）在正文中的视口 top；null=无待提交 */
  pendingTop?: number | null;
  /** 待提交锚点显示的引用文本 */
  pendingQuote?: string;
}>();
const emit = defineEmits<{
  /** 把整份批注回传父组件渲染正文高亮，避免文档页重复请求一次 */
  'annotations-loaded': [PageAnnotation[]];
  /** 用户收起评论栏（右上角 »） */
  collapse: [];
  /** 评论总数变化（供收回后的边缘气泡角标使用：组件卸载后父级仍持有数值） */
  'count-change': [number];
  /** 点击卡片顶部的原文引用：父级滚动正文到锚点位置 */
  'locate-anchor': [commentId: string];
  /** 输入卡 ✅：提交锚点评论 */
  'pending-submit': [content: string];
  /** 输入卡 ❌：放弃本次锚点评论 */
  'pending-cancel': [];
}>();

const wiki = useWikiStore();
const route = useRoute();

const comments = ref<PageComment[]>([]);
const annotations = ref<PageAnnotation[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);
const truncatedComments = ref(false);
const truncatedAnnotations = ref(false);
const limits = ref<PageCommentLimits>({ maxComments: 500, maxAnnotations: 1000 });
const usage = ref({ comments: 0, annotations: 0 });
const limitOpen = ref(false);

const canManageLimits = computed(() => {
  const publisher = props.publisherId ?? '';
  return wiki.isPlatformAdmin || (!!publisher && publisher === wiki.currentUser.id);
});

const topLevelComments = computed(() => comments.value.filter((item) => !item.parentId));
const repliesByParent = computed(() => {
  const map = new Map<string, PageComment[]>();
  for (const item of comments.value) {
    if (!item.parentId) continue;
    const list = map.get(item.parentId) ?? [];
    list.push(item);
    map.set(item.parentId, list);
  }
  return map;
});
/** 每条评论的锚点批注（body 为空）：卡片顶部展示引用文本 + 浮层定位 */
const anchorByComment = computed(() => {
  const map = new Map<string, PageAnnotation>();
  for (const item of annotations.value) {
    if (!item.commentId || item.body.trim()) continue;
    if (!map.has(item.commentId)) map.set(item.commentId, item);
  }
  return map;
});
/** 无锚点评论（旧数据/无锚点批注的评论）：列表底部顺序展示 */
const floatingComments = computed(() =>
  topLevelComments.value.filter((item) => !anchorByComment.value.has(item.id))
);

/* ---------- 同句评论分组：同一语句的多条评论折叠在第一张卡下 ---------- */
/**
 * 组键 = 引用文本 + 位置族。编辑态/查看态创建的锚点编码不同、查看态各次会话的
 * 偏移也不同，但「同一语句」的 quote 相同——用 quote + 位置族（编辑态锚点归 @e，
 * 查看态锚点按偏移区间）保证跨创建方式能并组，同时不同位置的重复短句不误并。
 */
const groupKeyByComment = computed(() => {
  const map = new Map<string, string>();
  for (const [commentId, anchor] of anchorByComment.value) {
    const base = anchor.quote.replace(/\s+/g, '');
    const pos =
      anchor.anchorJson || anchor.startOffset < 0
        ? '@e'
        : `@off:${anchor.startOffset}:${anchor.endOffset}`;
    map.set(commentId, base + pos);
  }
  return map;
});
const replyCount = (commentId: string) => repliesByParent.value.get(commentId)?.length ?? 0;

const anchoredGroups = computed(() => {
  const groups = new Map<string, { key: string; anchor: PageAnnotation; comments: PageComment[] }>();
  for (const comment of topLevelComments.value) {
    const anchor = anchorByComment.value.get(comment.id);
    if (!anchor) continue;
    const key = groupKeyByComment.value.get(comment.id) ?? comment.id;
    const group = groups.get(key);
    if (group) group.comments.push(comment);
    else groups.set(key, { key, anchor, comments: [comment] });
  }
  return [...groups.values()];
});
const expandedGroups = ref(new Set<string>());
function toggleGroup(key: string) {
  const next = new Set(expandedGroups.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expandedGroups.value = next;
}
/** 回复折叠：按顶层评论 id 记录展开状态 */
const expandedReplies = ref(new Set<string>());
function toggleReplies(commentId: string) {
  const next = new Set(expandedReplies.value);
  if (next.has(commentId)) next.delete(commentId);
  else next.add(commentId);
  expandedReplies.value = next;
}
// 展开/收起（分组与回复）改变卡片高度：补测一次再重排
watch(
  [expandedGroups, expandedReplies],
  () => {
    void nextTick(() => {
      measureHeights();
      void nextTick(layout);
    });
  },
  { deep: true }
);

/* ---------- 浮层布局：视口 top → 列表内容坐标 + 简单避让 ---------- */
const listRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLElement | null>(null);
/** 各卡片最终内容坐标（避让后） */
const cardTops = ref<Record<string, number>>({});
const pendingCardTop = ref<number | null>(null);
/** 实测卡片高度（渲染后回填，重算避让） */
const cardHeights = ref<Record<string, number>>({});
const pendingHeight = ref(96);
/** 浮层区域总高（保证列表可滚动到最底部卡片） */
const floatCanvasHeight = ref(0);

const CARD_GAP = 14;

function measureHeights() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const heights: Record<string, number> = {};
  canvas.querySelectorAll<HTMLElement>('[data-float-card]').forEach((el) => {
    const id = el.getAttribute('data-float-card');
    if (id) heights[id] = el.offsetHeight;
  });
  cardHeights.value = heights;
}

/** 依据视口 top 与实测高度计算卡片位置：随锚点滚动（允许滑出屏幕上/下缘）、互相避让 */
function layout() {
  const list = listRef.value;
  if (!list) return;
  const tops = props.anchorTops ?? {};
  const listTop = list.getBoundingClientRect().top;
  const entries: { id: string; top: number; height: number }[] = [];
  for (const [id, viewportTop] of Object.entries(tops)) {
    const contentTop = viewportTop - listTop + list.scrollTop;
    entries.push({ id, top: contentTop, height: cardHeights.value[id] ?? 110 });
  }
  const pendingTop = props.pendingTop;
  if (pendingTop != null) {
    const contentTop = pendingTop - listTop + list.scrollTop;
    entries.push({ id: '__pending', top: contentTop, height: pendingHeight.value });
  }
  entries.sort((a, b) => a.top - b.top);
  const resolved: Record<string, number> = {};
  let prevBottom = -Infinity;
  for (const entry of entries) {
    const top = Math.max(entry.top, prevBottom + CARD_GAP);
    resolved[entry.id] = top;
    prevBottom = top + entry.height;
  }
  cardTops.value = resolved;
  pendingCardTop.value = pendingTop != null ? resolved['__pending'] ?? null : null;
  floatCanvasHeight.value = Math.max(0, prevBottom + 24);
  updateEdgeBubbles();
}

watch(
  () => [props.anchorTops, props.pendingTop, anchoredGroups.value.length],
  () => layout()
);
// 卡片高度是渲染后才知道的：批注/待提交卡出现后补测一次再重排
watch(
  () => [anchoredGroups.value.map((g) => g.anchor.id).join(','), Boolean(props.pendingTop)],
  () => {
    void nextTick(() => {
      measureHeights();
      void nextTick(layout);
    });
  }
);
onMounted(() => {
  void nextTick(() => {
    measureHeights();
    layout();
  });
});

/* ---------- 边缘气泡（飞书式）：评论卡随语句滑出屏幕时的返回入口 ---------- */
/** 滑出视口上/下缘的锚点（视口 top 由 PageView 每帧刷新） */
const offAbove = ref<{ anchorId: string; commentId: string; top: number }[]>([]);
const offBelow = ref<{ anchorId: string; commentId: string; top: number }[]>([]);
/** 锚点批注 id → 所在组首条评论 id（跳转目标） */
const commentIdByAnchor = computed(() => {
  const map = new Map<string, string>();
  for (const group of anchoredGroups.value) map.set(group.anchor.id, group.comments[0].id);
  return map;
});

function updateEdgeBubbles() {
  const list = listRef.value;
  const listRect = list?.getBoundingClientRect();
  if (!list || !listRect) {
    offAbove.value = [];
    offBelow.value = [];
    return;
  }
  const tops = props.anchorTops ?? {};
  const above: { anchorId: string; commentId: string; top: number }[] = [];
  const below: { anchorId: string; commentId: string; top: number }[] = [];
  for (const [anchorId, top] of Object.entries(tops)) {
    const commentId = commentIdByAnchor.value.get(anchorId);
    if (!commentId) continue;
    if (top < listRect.top - 4) above.push({ anchorId, commentId, top });
    else if (top > listRect.bottom + 4) below.push({ anchorId, commentId, top });
  }
  offAbove.value = above;
  offBelow.value = below;
}

/** 点击边缘气泡：跳回最近的一个滑出评论（正文滚回锚点，卡片随之回来） */
function jumpToEdge(direction: 'above' | 'below') {
  const pool = direction === 'above' ? offAbove.value : offBelow.value;
  if (!pool.length) return;
  const nearest = pool.reduce((a, b) => (direction === 'above' ? (a.top > b.top ? a : b) : a.top < b.top ? a : b));
  emit('locate-anchor', nearest.commentId);
}

async function load() {
  loading.value = true;
  error.value = null;
  try {
    const data = await api.getPageComments(props.pageId);
    comments.value = data.comments;
    annotations.value = data.annotations;
    truncatedComments.value = data.truncated?.comments ?? false;
    truncatedAnnotations.value = data.truncated?.annotations ?? false;
    if (data.limits) limits.value = data.limits;
    if (data.usage) usage.value = data.usage;
    emit('annotations-loaded', data.annotations);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载评论失败';
  } finally {
    loading.value = false;
  }
  await focusCommentFromRoute();
}

/** 邮件链接 ?comment=<id>：渲染完成后在栏内定位并短暂高亮 */
async function focusCommentFromRoute() {
  const id = String(route.query.comment ?? '').trim();
  if (!id) return;
  await nextTick();
  focusComment(id);
}

function onLimitsSaved(next: PageCommentLimits) {
  limits.value = next;
  void load();
}

function onReplyCreated(reply: PageComment) {
  comments.value = [...comments.value, reply];
}

function onCommentUpdated(updated: PageComment) {
  comments.value = comments.value.map((item) => (item.id === updated.id ? updated : item));
}

function onCommentDeleted(commentId: string) {
  comments.value = comments.value.filter(
    (item) => item.id !== commentId && item.parentId !== commentId
  );
  annotations.value = annotations.value.filter((item) => item.commentId !== commentId);
}

/* ---------- 卡片定位（只在栏内滚动，绝不带动正文） ---------- */
function scrollCardIntoView(el: HTMLElement, block: 'nearest' | 'center' = 'nearest') {
  const list = listRef.value;
  if (!list) return;
  const listRect = list.getBoundingClientRect();
  const rect = el.getBoundingClientRect();
  const delta = rect.top - listRect.top;
  if (block === 'center') {
    list.scrollTop += delta - list.clientHeight / 2 + rect.height / 2;
    return;
  }
  if (delta < 8) list.scrollTop += delta - 8;
  else if (delta + rect.height > list.clientHeight - 8) {
    list.scrollTop += delta + rect.height - list.clientHeight + 8;
  }
}

/** 短暂高亮一条评论卡（点击正文锚点 / 邮件深链时） */
function flashCard(id: string) {
  const el = listRef.value?.querySelector(`[data-comment-card="${id}"]`) ?? null;
  if (!el) return;
  el.classList.add('cmt-side__card--flash');
  window.setTimeout(() => el.classList.remove('cmt-side__card--flash'), 2400);
}

/** 定位某条评论（正文锚点点击、评论创建后调用）：所在分组/回复展开 + 栏内滚动 + 高亮 */
function focusComment(id: string) {
  // 该评论若是某条的回复：先展开那条评论的回复区
  let replyParentId: string | null = null;
  repliesByParent.value.forEach((replies, pid) => {
    if (replies.some((r) => r.id === id)) replyParentId = pid;
  });
  if (replyParentId && !expandedReplies.value.has(replyParentId)) toggleReplies(replyParentId);
  const key = groupKeyByComment.value.get(id) ?? groupKeyByComment.value.get(replyParentId ?? '');
  if (key && !expandedGroups.value.has(key)) toggleGroup(key);
  void nextTick(() => {
    // 优先精确高亮目标评论本身（回复在分组卡内），否则滚到所在卡片
    const self = listRef.value?.querySelector<HTMLElement>(`#comment-${CSS.escape(id)}`);
    const groupCard = key
      ? listRef.value?.querySelector<HTMLElement>(`[data-float-group="${CSS.escape(key)}"]`)
      : listRef.value?.querySelector<HTMLElement>(`[data-comment-card="${id}"]`);
    const target = self?.offsetParent ? self : groupCard;
    if (!target) return;
    scrollCardIntoView(target, 'center');
    if (self && self.offsetParent) {
      self.classList.add('comment-item--highlight');
      window.setTimeout(() => self.classList.remove('comment-item--highlight'), 2400);
    } else {
      flashCard(id);
    }
  });
}

/** scrollspy：正文滚动 → 高亮命中的评论卡（不抢滚动位置，只做 nearest） */
watch(
  () => props.activeCommentId,
  (id) => {
    if (!id) return;
    const key = groupKeyByComment.value.get(id);
    const selector = key
      ? `[data-float-group="${CSS.escape(key)}"]`
      : `[data-comment-card="${id}"]`;
    const el = listRef.value?.querySelector<HTMLElement>(selector);
    if (el) scrollCardIntoView(el, 'nearest');
  }
);

/** 输入卡打开后聚焦输入框 */
const pendingBoxRef = ref<HTMLElement | null>(null);
const pendingText = ref('');
watch(
  () => props.pendingTop,
  (top, prev) => {
    if (top != null && prev == null) {
      pendingText.value = '';
      void nextTick(() => pendingBoxRef.value?.querySelector('textarea')?.focus());
    }
  }
);

/** 输入卡快捷键：Enter 发表（提及弹层打开时交给弹层）、Esc 取消 */
function onPendingKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    cancelPending();
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    // @ 提及候选弹层打开时 Enter 用于选人，不发表
    if (pendingBoxRef.value?.querySelector('.mention-field__menu')) return;
    event.preventDefault();
    submitPending();
  }
}

function submitPending() {
  const content = pendingText.value.trim();
  if (!content) return;
  emit('pending-submit', content);
  pendingText.value = '';
}

function cancelPending() {
  pendingText.value = '';
  emit('pending-cancel');
}

const count = computed(() => comments.value.length);
watch(count, (n) => emit('count-change', n), { immediate: true });

watch(() => props.pageId, load, { immediate: true });

defineExpose({ reload: load, focusComment, count });
</script>

<template>
  <section class="cmt-side">
    <!-- 边缘气泡（飞书式）：评论卡随语句滑出屏幕上/下缘时的返回入口 -->
    <button
      v-if="offAbove.length"
      type="button"
      class="cmt-side__edge cmt-side__edge--top"
      title="回到滑出屏幕上方的评论"
      @click="jumpToEdge('above')"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
      <span v-if="offAbove.length > 1" class="cmt-side__edge-count">{{ offAbove.length }}</span>
      <svg class="cmt-side__edge-arrow" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true">
        <path d="M18 15l-6-6-6 6" />
      </svg>
    </button>
    <button
      v-if="offBelow.length"
      type="button"
      class="cmt-side__edge cmt-side__edge--bottom"
      title="回到滑出屏幕下方的评论"
      @click="jumpToEdge('below')"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
      <span v-if="offBelow.length > 1" class="cmt-side__edge-count">{{ offBelow.length }}</span>
      <svg class="cmt-side__edge-arrow" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>

    <header class="cmt-side__head">
      <span class="cmt-side__title">评论</span>
      <span v-if="count" class="cmt-side__count">({{ count }})</span>
      <button
        v-if="canManageLimits"
        type="button"
        class="cmt-side__limit-btn"
        title="调整本页评论与批注上限"
        @click="limitOpen = true"
      >
        上限
      </button>
      <button type="button" class="cmt-side__collapse" title="收起评论栏" @click="emit('collapse')">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
    </header>

    <p v-if="truncatedComments" class="cmt-side__hint cmt-side__hint--warn">
      评论较多，仅显示最早的前 {{ limits.maxComments }} 条（共 {{ usage.comments }} 条）。
    </p>
    <p v-if="truncatedAnnotations" class="cmt-side__hint cmt-side__hint--warn">
      批注较多，仅显示前 {{ limits.maxAnnotations }} 条，部分标记可能未渲染。
    </p>

    <div ref="listRef" class="cmt-side__list">
      <div ref="canvasRef" class="cmt-side__canvas">
        <!-- 无锚点评论（旧数据）：顺序展示在顶部，回复同样折叠 -->
        <div v-if="floatingComments.length" class="cmt-side__flow">
          <div
            v-for="comment in floatingComments"
            :key="comment.id"
            class="cmt-side__card"
            :data-comment-card="comment.id"
            :class="{ 'cmt-side__card--active': comment.id === activeCommentId }"
          >
            <CommentItem
              :comment="comment"
              :page-id="pageId"
              :viewer-id="wiki.currentUser.id"
              :replies="repliesByParent.get(comment.id) ?? []"
              hide-replies
              :can-moderate="wiki.isPlatformAdmin"
              @comment-updated="onCommentUpdated"
              @comment-deleted="onCommentDeleted"
              @reply-created="onReplyCreated"
            />
            <template v-if="replyCount(comment.id) > 0">
              <div class="cmt-side__toggles">
                <button
                  type="button"
                  class="cmt-side__group-toggle"
                  @click="toggleReplies(comment.id)"
                >
                  {{ expandedReplies.has(comment.id) ? '收起回复' : `查看回复 (${replyCount(comment.id)})` }}
                </button>
              </div>
              <div v-show="expandedReplies.has(comment.id)" class="cmt-side__group-rest">
                <CommentItem
                  v-for="reply in repliesByParent.get(comment.id) ?? []"
                  :key="reply.id"
                  :comment="reply"
                  :page-id="pageId"
                  :viewer-id="wiki.currentUser.id"
                  :can-moderate="wiki.isPlatformAdmin"
                  is-reply
                  @comment-updated="onCommentUpdated"
                  @comment-deleted="onCommentDeleted"
                />
              </div>
            </template>
          </div>
        </div>

        <p v-if="loading" class="cmt-side__hint">加载评论中…</p>
        <p v-else-if="error" class="cmt-side__error">{{ error }}</p>
        <p v-else-if="!topLevelComments.length && pendingTop == null" class="cmt-side__empty">
          还没有评论。选中正文文字，点击气泡里的「评论」即可针对具体内容发起评论。
        </p>

        <!-- 浮层卡片：与原文行高等高定位，随正文滚动同步（允许滑出屏幕）。
             同一语句的多条评论折叠为一组；回复折叠在「查看回复」里（与「显示更多评论」同行） -->
        <div class="cmt-side__floats" :style="{ minHeight: `${floatCanvasHeight}px` }">
          <div
            v-for="group in anchoredGroups"
            :key="group.key"
            class="cmt-side__card cmt-side__card--float"
            :data-float-group="group.key"
            :data-float-card="group.anchor.id"
            :style="{ top: `${cardTops[group.anchor.id] ?? 0}px` }"
            :class="{ 'cmt-side__card--active': group.comments.some((c) => c.id === activeCommentId) }"
          >
            <span
              class="cmt-side__card-quote"
              :title="group.anchor.quote"
              @click="emit('locate-anchor', group.comments[0].id)"
            >{{ group.anchor.quote }}</span>
            <CommentItem
              :comment="group.comments[0]"
              :page-id="pageId"
              :viewer-id="wiki.currentUser.id"
              :replies="repliesByParent.get(group.comments[0].id) ?? []"
              hide-replies
              :can-moderate="wiki.isPlatformAdmin"
              @comment-updated="onCommentUpdated"
              @comment-deleted="onCommentDeleted"
              @reply-created="onReplyCreated"
            />
            <!-- 折叠开关行：查看回复（首条评论的回复）+ 显示更多评论（同句其余评论） -->
            <div
              v-if="replyCount(group.comments[0].id) > 0 || group.comments.length > 1"
              class="cmt-side__toggles"
            >
              <button
                v-if="replyCount(group.comments[0].id) > 0"
                type="button"
                class="cmt-side__group-toggle"
                @click="toggleReplies(group.comments[0].id)"
              >
                {{ expandedReplies.has(group.comments[0].id) ? '收起回复' : `查看回复 (${replyCount(group.comments[0].id)})` }}
              </button>
              <button
                v-if="group.comments.length > 1"
                type="button"
                class="cmt-side__group-toggle"
                @click="toggleGroup(group.key)"
              >
                {{ expandedGroups.has(group.key) ? '收起评论' : `显示更多评论 (${group.comments.length - 1})` }}
              </button>
            </div>
            <div
              v-show="expandedReplies.has(group.comments[0].id)"
              class="cmt-side__group-rest"
            >
              <CommentItem
                v-for="reply in repliesByParent.get(group.comments[0].id) ?? []"
                :key="reply.id"
                :comment="reply"
                :page-id="pageId"
                :viewer-id="wiki.currentUser.id"
                :can-moderate="wiki.isPlatformAdmin"
                is-reply
                @comment-updated="onCommentUpdated"
                @comment-deleted="onCommentDeleted"
              />
            </div>
            <template v-if="group.comments.length > 1">
              <div v-show="expandedGroups.has(group.key)" class="cmt-side__group-rest">
                <template v-for="comment in group.comments.slice(1)" :key="comment.id">
                  <CommentItem
                    :comment="comment"
                    :page-id="pageId"
                    :viewer-id="wiki.currentUser.id"
                    :replies="repliesByParent.get(comment.id) ?? []"
                    hide-replies
                    :can-moderate="wiki.isPlatformAdmin"
                    @comment-updated="onCommentUpdated"
                    @comment-deleted="onCommentDeleted"
                    @reply-created="onReplyCreated"
                  />
                  <template v-if="replyCount(comment.id) > 0">
                    <div class="cmt-side__toggles">
                      <button
                        type="button"
                        class="cmt-side__group-toggle"
                        @click="toggleReplies(comment.id)"
                      >
                        {{ expandedReplies.has(comment.id) ? '收起回复' : `查看回复 (${replyCount(comment.id)})` }}
                      </button>
                    </div>
                    <div v-show="expandedReplies.has(comment.id)" class="cmt-side__group-rest">
                      <CommentItem
                        v-for="reply in repliesByParent.get(comment.id) ?? []"
                        :key="reply.id"
                        :comment="reply"
                        :page-id="pageId"
                        :viewer-id="wiki.currentUser.id"
                        :can-moderate="wiki.isPlatformAdmin"
                        is-reply
                        @comment-updated="onCommentUpdated"
                        @comment-deleted="onCommentDeleted"
                      />
                    </div>
                  </template>
                </template>
              </div>
            </template>
          </div>

          <!-- 待提交输入卡：出现在锚点文字等高的位置，✅ 发表 / ❌ 取消；@ 提及成员 -->
          <div
            v-if="pendingTop != null"
            class="cmt-side__pending"
            data-float-card="__pending"
            :style="{ top: `${pendingCardTop ?? 0}px` }"
          >
            <p class="cmt-side__pending-quote" :title="pendingQuote">{{ pendingQuote }}</p>
            <div ref="pendingBoxRef" class="cmt-side__pending-box" @keydown="onPendingKeydown">
              <MentionTextarea
                v-model="pendingText"
                :rows="3"
                placeholder="写下你的评论（支持 Markdown；输入 @ 提及成员）"
              />
            </div>
            <div class="cmt-side__pending-actions">
              <button
                type="button"
                class="cmt-side__pending-btn cmt-side__pending-btn--cancel"
                title="取消（Esc）"
                @click="cancelPending"
              >
                ✕
              </button>
              <button
                type="button"
                class="cmt-side__pending-btn cmt-side__pending-btn--confirm"
                :disabled="!pendingText.trim()"
                title="发表评论（Enter）"
                @click="submitPending"
              >
                ✓
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <CommentLimitDialog v-model="limitOpen" :page-id="pageId" :limits="limits" :usage="usage" @saved="onLimitsSaved" />
  </section>
</template>

<style scoped>
.cmt-side {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--iwiki-card);
  font-size: 0.8rem;
  position: relative;
}
/* 边缘气泡：贴评论栏上/下缘的小浮钮（飞书式），点击跳回滑出的评论 */
.cmt-side__edge {
  position: absolute;
  right: 10px;
  z-index: 30;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.3rem 0.5rem;
  border: 1px solid var(--iwiki-border);
  border-radius: 999px;
  background: var(--iwiki-card);
  color: var(--iwiki-muted-fg);
  font: inherit;
  font-size: 0.68rem;
  cursor: pointer;
  box-shadow: var(--iwiki-shadow-md, 0 4px 14px rgba(15, 23, 42, 0.14));
}
.cmt-side__edge:hover {
  border-color: var(--iwiki-primary-border);
  color: var(--iwiki-primary);
}
.cmt-side__edge--top { top: 42px; }
.cmt-side__edge--bottom { bottom: 10px; }
.cmt-side__edge-count { font-weight: 600; color: var(--iwiki-fg); }
.cmt-side__edge-arrow { color: var(--iwiki-fg-secondary); }
.cmt-side__head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.6rem 0.75rem 0.5rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.cmt-side__title {
  font-size: 0.84rem;
  font-weight: 650;
  color: var(--iwiki-fg);
}
.cmt-side__count { font-size: 0.75rem; color: var(--iwiki-muted-fg); }
.cmt-side__limit-btn {
  margin-left: auto;
  padding: 0.1rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: transparent;
  color: var(--iwiki-muted-fg);
  font: inherit;
  font-size: 0.68rem;
  cursor: pointer;
}
.cmt-side__limit-btn:hover { border-color: var(--iwiki-primary-border); color: var(--iwiki-primary); }
.cmt-side__collapse {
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
.cmt-side__collapse:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }

.cmt-side__hint {
  margin: 0.4rem 0.75rem;
  font-size: 0.72rem;
  color: var(--iwiki-muted-fg);
  line-height: 1.5;
  flex: none;
}
.cmt-side__hint--warn { color: var(--iwiki-warning, #b45309); }
.cmt-side__error { color: var(--iwiki-danger, #b91c1c); font-size: 0.75rem; }
.cmt-side__empty {
  margin: 2rem 0.75rem;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
  line-height: 1.6;
  text-align: center;
}

.cmt-side__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.cmt-side__canvas { position: relative; padding: 0.25rem 0.65rem 1rem; }
.cmt-side__flow {
  display: grid;
  gap: 0.4rem;
  padding-bottom: 0.5rem;
}
/* 浮层卡片以整个画布（.cmt-side__canvas）为定位基准：
   top 由视口几何换算成内容坐标，流内容（旧评论）不算进偏移 */
.cmt-side__floats { position: static; }

.cmt-side__card {
  border-bottom: 1px solid var(--iwiki-border-subtle);
  padding: 0.15rem 0;
  transition: background-color 0.15s ease;
}
.cmt-side__card:hover { background: var(--iwiki-muted, #f7f8fa); }
.cmt-side__card--float {
  position: absolute;
  left: 0;
  right: 0;
  padding: 0 0 0.15rem;
  border-bottom: 0;
}
.cmt-side__card--active,
.cmt-side__card--flash {
  background: var(--iwiki-primary-soft);
  border-radius: 6px;
}
/* 卡片顶部：锚定的原文引用（点击 = 跳到正文位置） */
.cmt-side__card-quote {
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
.cmt-side__card-quote:hover { color: var(--iwiki-fg); }

/* 同句分组：展开区与「显示更多评论」入口 */
.cmt-side__group-rest {
  margin-top: 0.4rem;
  padding-top: 0.3rem;
  border-top: 1px dashed var(--iwiki-border-subtle);
  display: grid;
  gap: 0.3rem;
}
/* 折叠开关行（查看回复 / 显示更多评论） */
.cmt-side__toggles {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 0.4rem;
  margin: 0.3rem 0.7rem 0.35rem 0.9rem;
}
.cmt-side__group-toggle {
  padding: 0.12rem 0.55rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: transparent;
  color: var(--iwiki-muted-fg);
  font: inherit;
  font-size: 0.68rem;
  cursor: pointer;
}
.cmt-side__group-toggle:hover { border-color: var(--iwiki-primary-border); color: var(--iwiki-primary); }

/* 待提交输入卡（✅/❌） */
.cmt-side__pending {
  position: absolute;
  left: 0;
  right: 0;
  padding: 0.5rem 0.55rem;
  border: 1px solid var(--iwiki-primary-border);
  border-radius: 8px;
  background: var(--iwiki-card);
  box-shadow: var(--iwiki-shadow-md);
}
.cmt-side__pending-quote {
  margin: 0 0 0.4rem;
  padding: 0.18rem 0.45rem;
  border-left: 2px solid rgba(224, 79, 79, 0.7);
  font-size: 0.72rem;
  color: var(--iwiki-muted-fg);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow-wrap: anywhere;
}
.cmt-side__pending-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.4rem;
  margin-top: 0.4rem;
}
.cmt-side__pending-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 999px;
  background: var(--iwiki-card);
  color: var(--iwiki-muted-fg);
  font-size: 0.8rem;
  line-height: 1;
  cursor: pointer;
}
.cmt-side__pending-btn--cancel:hover { border-color: var(--iwiki-border-strong); color: var(--iwiki-fg); }
.cmt-side__pending-btn--confirm {
  border-color: var(--iwiki-primary-border);
  background: var(--iwiki-primary);
  border: 1px solid var(--iwiki-primary);
  color: #fff;
}
.cmt-side__pending-btn--confirm:hover { filter: brightness(1.06); }
.cmt-side__pending-btn--confirm:disabled {
  background: var(--iwiki-muted);
  border-color: var(--iwiki-border-subtle);
  color: var(--iwiki-muted-fg);
  cursor: not-allowed;
}
</style>

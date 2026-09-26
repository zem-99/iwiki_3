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
/** 锚点评论（有位置度量，浮层展示） */
const anchoredComments = computed(() =>
  topLevelComments.value.filter((item) => anchorByComment.value.has(item.id))
);
/** 无锚点评论（旧数据/无锚点批注的评论）：列表底部顺序展示 */
const floatingComments = computed(() =>
  topLevelComments.value.filter((item) => !anchorByComment.value.has(item.id))
);
/** 挂在评论正文上的批注（body 非空）：交给 CommentItem 原有批注层渲染 */
const notesByComment = computed(() => {
  const map = new Map<string, PageAnnotation[]>();
  for (const item of annotations.value) {
    if (!item.commentId || !item.body.trim()) continue;
    const list = map.get(item.commentId) ?? [];
    list.push(item);
    map.set(item.commentId, list);
  }
  return map;
});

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

/** 依据视口 top 与实测高度计算卡片位置：随锚点滚动、越界时钳制到列表可视区、互相避让 */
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
    // 锚点滚出可视区时钳制到列表上/下缘（飞书语义：卡片贴边可见，不消失）
    const visMin = list.scrollTop + 4;
    const visMax = list.scrollTop + Math.max(4, list.clientHeight - entry.height - 8);
    let top = Math.min(Math.max(entry.top, visMin), visMax);
    // 与上一张卡避让
    top = Math.max(top, prevBottom + CARD_GAP);
    top = Math.max(top, visMin);
    resolved[entry.id] = top;
    prevBottom = top + entry.height;
  }
  cardTops.value = resolved;
  pendingCardTop.value = pendingTop != null ? resolved['__pending'] ?? null : null;
  floatCanvasHeight.value = Math.max(0, prevBottom + 24);
}

watch(
  () => [props.anchorTops, props.pendingTop, anchoredComments.value.length],
  () => layout()
);
// 卡片高度是渲染后才知道的：批注/待提交卡出现后补测一次再重排
watch(
  () => [anchoredComments.value.map((c) => c.id).join(','), Boolean(props.pendingTop)],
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

async function reloadAnnotations() {
  try {
    const data = await api.getPageAnnotations(props.pageId);
    annotations.value = data.annotations;
    truncatedAnnotations.value = data.truncated ?? false;
    emit('annotations-loaded', data.annotations);
  } catch {
    /* 批注是附加能力：失败保留旧数据 */
  }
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

/** 定位某条评论（正文锚点点击、评论创建后调用）：栏内滚动 + 高亮 */
function focusComment(id: string) {
  const el = listRef.value?.querySelector<HTMLElement>(`[data-comment-card="${id}"]`);
  if (!el) return;
  scrollCardIntoView(el, 'center');
  flashCard(id);
}

/** scrollspy：正文滚动 → 高亮命中的评论卡（不抢滚动位置，只做 nearest） */
watch(
  () => props.activeCommentId,
  (id) => {
    if (!id) return;
    const el = listRef.value?.querySelector<HTMLElement>(`[data-comment-card="${id}"]`);
    if (el) scrollCardIntoView(el, 'nearest');
  }
);

/** 输入卡打开后聚焦输入框 */
const pendingInputRef = ref<HTMLTextAreaElement | null>(null);
const pendingText = ref('');
watch(
  () => props.pendingTop,
  (top, prev) => {
    if (top != null && prev == null) {
      pendingText.value = '';
      void nextTick(() => pendingInputRef.value?.focus());
    }
  }
);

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

watch(() => props.pageId, load, { immediate: true });

defineExpose({ reload: load, focusComment });
</script>

<template>
  <section class="cmt-side">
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
        <!-- 无锚点评论（旧数据）：顺序展示在顶部 -->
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
              :annotations="notesByComment.get(comment.id) ?? []"
              :replies="repliesByParent.get(comment.id) ?? []"
              :can-moderate="wiki.isPlatformAdmin"
              @comment-updated="onCommentUpdated"
              @comment-deleted="onCommentDeleted"
              @reply-created="onReplyCreated"
              @annotations-changed="reloadAnnotations"
            />
          </div>
        </div>

        <p v-if="loading" class="cmt-side__hint">加载评论中…</p>
        <p v-else-if="error" class="cmt-side__error">{{ error }}</p>
        <p v-else-if="!topLevelComments.length && pendingTop == null" class="cmt-side__empty">
          还没有评论。选中正文文字，点击气泡里的「评论」即可针对具体内容发起评论。
        </p>

        <!-- 浮层卡片：与原文行高等高定位，随正文滚动同步 -->
        <div class="cmt-side__floats" :style="{ minHeight: `${floatCanvasHeight}px` }">
          <div
            v-for="comment in anchoredComments"
            :key="comment.id"
            class="cmt-side__card cmt-side__card--float"
            :data-comment-card="comment.id"
            :data-float-card="anchorByComment.get(comment.id)?.id"
            :style="{ top: `${cardTops[anchorByComment.get(comment.id)?.id ?? ''] ?? 0}px` }"
            :class="{ 'cmt-side__card--active': comment.id === activeCommentId }"
          >
            <span
              v-if="anchorByComment.get(comment.id)"
              class="cmt-side__card-quote"
              :title="anchorByComment.get(comment.id)!.quote"
              @click="emit('locate-anchor', comment.id)"
            >{{ anchorByComment.get(comment.id)!.quote }}</span>
            <CommentItem
              :comment="comment"
              :page-id="pageId"
              :viewer-id="wiki.currentUser.id"
              :annotations="notesByComment.get(comment.id) ?? []"
              :replies="repliesByParent.get(comment.id) ?? []"
              :can-moderate="wiki.isPlatformAdmin"
              @comment-updated="onCommentUpdated"
              @comment-deleted="onCommentDeleted"
              @reply-created="onReplyCreated"
              @annotations-changed="reloadAnnotations"
            />
          </div>

          <!-- 待提交输入卡：出现在锚点文字等高的位置，✅ 发表 / ❌ 取消 -->
          <div
            v-if="pendingTop != null"
            class="cmt-side__pending"
            data-float-card="__pending"
            :style="{ top: `${pendingCardTop ?? 0}px` }"
          >
            <p class="cmt-side__pending-quote" :title="pendingQuote">{{ pendingQuote }}</p>
            <textarea
              ref="pendingInputRef"
              v-model="pendingText"
              class="cmt-side__pending-input"
              rows="3"
              placeholder="写下你的评论（支持 Markdown；输入 @ 提及成员）"
              @keydown.enter.exact.prevent="submitPending"
              @keydown.esc.prevent="cancelPending"
            />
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
}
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
.cmt-side__pending-input {
  box-sizing: border-box;
  width: 100%;
  padding: 0.35rem 0.45rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 6px;
  background: var(--iwiki-bg, #fff);
  font: inherit;
  font-size: 0.76rem;
  line-height: 1.5;
  color: var(--iwiki-fg);
  resize: none;
  outline: none;
}
.cmt-side__pending-input:focus { border-color: var(--iwiki-primary-border); }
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

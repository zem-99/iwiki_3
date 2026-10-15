<script setup lang="ts">
/**
 * 查看页右侧评论栏（对标飞书 / 公众号划线批注）：
 * - 评论全部来自「选中文本 → 气泡评论」：提交/取消在右栏对应行高位置的输入卡上完成
 *   （✅ 发表 / ❌ 取消），没有底部发送框；
 * - 已发表的锚点评论卡浮层定位在右栏中与原文等高的位置，随正文滚动实时同步；
 * - 无锚点的旧评论在列表底部顺序展示；线程渲染复用 CommentItem（回复/编辑/批注保留）。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useIsTouch } from '@sse/ui';
import { api } from '@/services/api';
import type { PageAnnotation, PageComment } from '@/types/comment';
import CommentItem from '@/components/CommentItem.vue';
import CommentAnchorCard from '@/components/CommentAnchorCard.vue';
import CommentLimitDialog from '@/components/CommentLimitDialog.vue';
import MentionTextarea from '@/components/MentionTextarea.vue';
import { useWikiStore } from '@/stores/wiki';
import { parseEmbedPageAnchor } from '@/utils/embed-page-anchor';
import type { PageCommentLimits } from '@/types/comment';

const props = defineProps<{
  pageId: string;
  publisherId?: string;
  /** 正文视口当前命中的锚点评论（scrollspy 写入；卡片高亮） */
  activeCommentId?: string;
  /**
   * 各锚点批注当前的视口 top（px），由 PageView 滚动帧持续刷新；
   * 卡片据此定位（评论栏与正文同步滚动）。
   */
  anchorTops?: Record<string, number>;
  /**
   * 正文定位器是否就绪（阅读态正文已渲染 / 编辑态编辑器实例可用）。
   * 就绪后即使 anchorTops 整体为空（如页面只有一条定位失败的锚点评论），
   * 也按缺失帧推进失效判定——否则这条卡片会永远钉死在 top:0。
   */
  anchorSpyReady?: boolean;
  /** 待提交锚点（输入卡）在正文中的视口 top；null=无待提交 */
  pendingTop?: number | null;
  /** 待提交锚点显示的引用文本 */
  pendingQuote?: string;
  /**
   * PDF 嵌入块「按页评论」的当前显示页（blockId → 页码）。
   * 传入时页级评论卡只显示「正在查看的那一页」（翻页即切换，没评论自动消失）；
   * 不传（如协同编辑态）则该块的各页评论全部平铺显示。
   */
  embedCurrentPage?: Record<string, number>;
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
  'pending-submit': [content: string, commentType: 'comment' | 'question'];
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
    // 页级评论：按「块 + 页」分组——不同嵌入块的同名文件、同块的不同页都绝不并组
    const embedPage = parseEmbedPageAnchor(anchor.anchorJson);
    if (embedPage) {
      map.set(commentId, `embedpage:${embedPage.blockId}:p${embedPage.page}`);
      continue;
    }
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
/**
 * 页级评论组按「块的当前显示页」过滤：只留正被查看的那一页（没评论的页自然没有组 → 卡消失）。
 * 宿主没传 embedCurrentPage（如协同编辑态）时不过滤，各页评论平铺。
 */
const pageVisibleGroups = computed(() =>
  anchoredGroups.value.filter((group) => {
    const parsed = parseEmbedPageAnchor(group.anchor.anchorJson);
    if (!parsed) return true;
    const current = props.embedCurrentPage?.[parsed.blockId];
    return current === undefined ? true : current === parsed.page;
  })
);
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
/**
 * 锚点连续缺失多少帧才判定「定位不到」。正文重渲染、评论刚创建时会有个别帧
 * 取不到位置，立刻降级会让卡片来回跳；连续几帧都没有才算真的失效。
 */
const MISSING_FRAMES = 3;

/**
 * 锚点在正文里的定位状态（annotation.id → 连续缺失帧数）。
 *
 * 失效锚点**不参与浮层定位**：它们的视口 top 取不到，卡片会被钉死在 top:0，
 * 既不随正文滚动又与顶部卡片重叠（正文变更后必现，如重新生成的 CodeWiki 文档）。
 * 这里把它们划到「原文已变更」降级区，按列表顺序展示。
 */
const missingFrames = ref<Record<string, number>>({});
watch(
  () => props.anchorTops,
  (tops) => {
    // 定位器未就绪（编辑器还没初始化/正文未渲染）：top 全空是常态，不判失效
    if (!props.anchorSpyReady) return;
    const ids = pageVisibleGroups.value.map((group) => group.anchor.id);
    if (!ids.length) return;
    const hasData = Boolean(tops && Object.keys(tops).length);
    const next: Record<string, number> = {};
    for (const id of ids) {
      const missing = hasData ? tops![id] == null : true;
      next[id] = missing ? (missingFrames.value[id] ?? 0) + 1 : 0;
    }
    missingFrames.value = next;
  },
  { deep: true }
);
const isStale = (group: { anchor: PageAnnotation }) =>
  (missingFrames.value[group.anchor.id] ?? 0) >= MISSING_FRAMES;
/** 能在正文里定位到锚点的组：浮层定位，随正文滚动 */
const locatedGroups = computed(() => pageVisibleGroups.value.filter((g) => !isStale(g)));
/** 锚点已失效的组：顺序展示，不再浮层定位 */
const orphanGroups = computed(() => pageVisibleGroups.value.filter((g) => isStale(g)));

function measureHeights() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const heights: Record<string, number> = {};
  canvas.querySelectorAll<HTMLElement>('[data-float-card]').forEach((el) => {
    const id = el.getAttribute('data-float-card');
    if (id) heights[id] = el.offsetHeight;
  });
  cardHeights.value = heights;
  // 输入卡实测高度回填：默认 96 是低估（含类型选择/引用/多行输入约 260px），
  // 不回填会让下方卡按错误高度避让，与输入卡叠在一起。
  const measuredPending = heights['__pending'];
  if (measuredPending) pendingHeight.value = measuredPending;
}

/**
 * 依据视口 top 与实测高度计算卡片位置：随锚点滚动（允许滑出屏幕上/下缘）、互相避让。
 * 按**组**聚合：一个组（同一语句的评论）只占一格，否则组内每条批注都会各占一份
 * 默认高度，卡片之间凭空多出空白。
 */
function layout() {
  const list = listRef.value;
  if (!list) return;
  const tops = props.anchorTops ?? {};
  const listTop = list.getBoundingClientRect().top;
  const entries: { id: string; top: number; height: number }[] = [];
  for (const group of locatedGroups.value) {
    const viewportTop = tops[group.anchor.id];
    if (viewportTop == null) continue;
    const contentTop = viewportTop - listTop + list.scrollTop;
    entries.push({ id: group.key, top: contentTop, height: cardHeights.value[group.key] ?? 110 });
  }
  const pendingTop = props.pendingTop;
  if (pendingTop != null) {
    // 输入卡是用户正在操作的卡，绝不允许被裁：锚点换算出负坐标（页级锚点在
    // 侧栏上方）时钉在列表内容顶部，而不是滑出容器顶被侧栏头部遮住。
    const contentTop = Math.max(pendingTop - listTop + list.scrollTop, 0);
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
}

watch(
  () => [props.anchorTops, props.pendingTop, locatedGroups.value.length],
  () => layout()
);
// 卡片高度是渲染后才知道的：批注/待提交卡出现后补测一次再重排
watch(
  () => [locatedGroups.value.map((g) => g.anchor.id).join(','), Boolean(props.pendingTop)],
  () => {
    void nextTick(() => {
      measureHeights();
      void nextTick(layout);
    });
  }
);
/**
 * 卡片内容高度变化（展开回复/同句评论、图片加载）不一定伴随数据变化，
 * 用 ResizeObserver 兜住，避免按默认高度估算造成卡片互相压叠。
 */
let cardResizeObserver: ResizeObserver | null = null;
onMounted(() => {
  void nextTick(() => {
    measureHeights();
    layout();
  });
  const canvas = canvasRef.value;
  if (canvas && typeof ResizeObserver !== 'undefined') {
    cardResizeObserver = new ResizeObserver(() => {
      const before = JSON.stringify(cardHeights.value);
      measureHeights();
      // 高度没变就不重排：避免「重排改 minHeight → 再次触发观察」的自我循环
      if (JSON.stringify(cardHeights.value) !== before) layout();
    });
    cardResizeObserver.observe(canvas);
  }
});
onBeforeUnmount(() => {
  cardResizeObserver?.disconnect();
  cardResizeObserver = null;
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

const pendingBoxRef = ref<HTMLElement | null>(null);
const pendingText = ref('');
const pendingType = ref<'comment' | 'question'>('comment');
const isTouch = useIsTouch();
/**
 * 输入卡唤起（新开）或换锚点（连续按页评论）：新开清空草稿；
 * 滚动到卡片保证可见（页级锚点坐标可能在列表滚动范围外），然后聚焦输入框。
 * 触屏不自动聚焦——软键盘弹出会压缩视口，把刚滚到中间的输入卡重新顶出屏幕。
 */
watch(
  () => [props.pendingTop, props.pendingQuote] as const,
  ([top], prev) => {
    if (top == null) return;
    if (prev[0] == null) pendingText.value = '';
    void nextTick(() => {
      const box = pendingBoxRef.value;
      if (box) scrollCardIntoView(box, 'center');
      if (!isTouch.value) pendingBoxRef.value?.querySelector('textarea')?.focus();
    });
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
  emit('pending-submit', content, pendingType.value);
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
        <p v-if="loading" class="cmt-side__hint">加载评论中…</p>
        <p v-else-if="error" class="cmt-side__error">{{ error }}</p>
        <p v-else-if="!topLevelComments.length && pendingTop == null" class="cmt-side__empty">
          还没有评论。选中正文文字，点击气泡里的「评论」即可针对具体内容发起评论。
        </p>

        <!-- 浮层卡片：与原文行高等高定位，随正文滚动同步（允许滑出屏幕）。
             同一语句的多条评论折叠为一组；回复折叠在「查看回复」里（与「显示更多评论」同行） -->
        <div class="cmt-side__floats" :style="{ minHeight: `${floatCanvasHeight}px` }">
          <CommentAnchorCard
            v-for="group in locatedGroups"
            :key="group.key"
            class="cmt-side__card--float"
            :data-float-card="group.key"
            :style="{ top: `${cardTops[group.key] ?? 0}px` }"
            :group="group"
            :page-id="pageId"
            :viewer-id="wiki.currentUser.id"
            :can-moderate="wiki.isPlatformAdmin"
            :replies-by-parent="repliesByParent"
            :expanded-groups="expandedGroups"
            :expanded-replies="expandedReplies"
            :active="group.comments.some((c) => c.id === activeCommentId)"
            @locate="emit('locate-anchor', $event)"
            @toggle-group="toggleGroup"
            @toggle-replies="toggleReplies"
            @comment-updated="onCommentUpdated"
            @comment-deleted="onCommentDeleted"
            @reply-created="onReplyCreated"
          />

          <!-- 待提交输入卡：出现在锚点文字等高的位置，✅ 发表 / ❌ 取消；@ 提及成员 -->
          <div
            v-if="pendingTop != null"
            class="cmt-side__pending"
            data-float-card="__pending"
            :style="{ top: `${pendingCardTop ?? 0}px` }"
          >
            <label class="cmt-side__type">评论类型 <select v-model="pendingType" aria-label="评论类型"><option value="comment">普通评论</option><option value="question">提问 · 加入 QA 广场</option></select></label>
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

        <!-- 锚点失效（正文已变更）：不参与浮层定位，按列表顺序展示，
             否则取不到视口 top 的卡片会钉死在 top:0 互相重叠 -->
        <div v-if="orphanGroups.length" class="cmt-side__flow">
          <p class="cmt-side__orphan-hint">以下评论锚定的原文已变更</p>
          <CommentAnchorCard
            v-for="group in orphanGroups"
            :key="group.key"
            :group="group"
            :page-id="pageId"
            :viewer-id="wiki.currentUser.id"
            :can-moderate="wiki.isPlatformAdmin"
            :replies-by-parent="repliesByParent"
            :expanded-groups="expandedGroups"
            :expanded-replies="expandedReplies"
            :active="group.comments.some((c) => c.id === activeCommentId)"
            stale
            @locate="emit('locate-anchor', $event)"
            @toggle-group="toggleGroup"
            @toggle-replies="toggleReplies"
            @comment-updated="onCommentUpdated"
            @comment-deleted="onCommentDeleted"
            @reply-created="onReplyCreated"
          />
        </div>

        <!-- 无锚点评论（旧数据）：顺序展示在最后（浮层锚点评论在前），回复同样折叠 -->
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

      </div>
    </div>

    <CommentLimitDialog v-model="limitOpen" :page-id="pageId" :limits="limits" :usage="usage" @saved="onLimitsSaved" />
  </section>
</template>

<style scoped>
.cmt-side__type { display:flex; align-items:center; gap:8px; font-size:12px; margin-bottom:10px; color:var(--iwiki-fg-secondary); }
.cmt-side__type select { min-width:0; flex:1; padding:6px; border:1px solid var(--iwiki-border); border-radius:6px; color:var(--iwiki-fg); background:var(--iwiki-card); font:inherit; }
.cmt-side {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--iwiki-card);
  font-size: 0.8rem;
  position: relative;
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
/* 锚点失效区的小标题 */
.cmt-side__orphan-hint {
  margin: 0.6rem 0.9rem 0.1rem;
  font-size: 0.68rem;
  color: var(--iwiki-muted-fg);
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

/* 触屏：手机端评论抽屉里的小按钮统一提到可用触点 */
@media (hover: none) and (pointer: coarse) {
  .cmt-side__limit-btn { padding: 0.35rem 0.65rem; font-size: 0.75rem; }
  .cmt-side__group-toggle { padding: 0.35rem 0.7rem; font-size: 0.75rem; }
  .cmt-side__pending-btn { width: 2.25rem; height: 2.25rem; font-size: 0.95rem; }
}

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

<script setup lang="ts">
import { RouterLink, type RouteLocationRaw } from 'vue-router';

/**
 * 专题目录（板块首页的统一内容形态）：
 * 一行（卡）一个专题，点击进入专题文档；无文档的专题显示「共建中」状态。
 * 科研 / 课程 / 成长 / 学生工作各板块的首页目录共用此组件，保证全站同一套内容浏览形态。
 */
export interface TopicDirectoryItem {
  key: string;
  title: string;
  /** 标题上方的小字分类说明（可选） */
  label?: string;
  description?: string;
  /** 单色线性图标（24 viewBox 的 path 集合），可选 */
  icon?: { paths: readonly string[] };
  /** 元信息：贡献者 / 条目数 / 更新时间等 */
  meta?: string;
  /** 状态徽标（如「共建中」） */
  badge?: string;
  /** 跳转目标；无 to 且无 onSelect 时为「共建中」占位卡 */
  to?: RouteLocationRaw;
  /** 无路由目标时的点击动作（渲染为按钮） */
  onSelect?: () => void;
  /** 悬停预热（如 iframe 专题文档的预取） */
  warm?: () => void;
}

defineProps<{ items: TopicDirectoryItem[] }>();

const emit = defineEmits<{ select: [key: string] }>();
</script>

<template>
  <div class="topic-directory">
    <component
      :is="item.to ? RouterLink : item.onSelect ? 'button' : 'div'"
      v-for="item in items"
      :key="item.key"
      class="topic-directory__card"
      :class="{ 'topic-directory__card--pending': !item.to && !item.onSelect }"
      :type="!item.to && item.onSelect ? 'button' : undefined"
      :to="item.to"
      :aria-disabled="!item.to && !item.onSelect ? 'true' : undefined"
      @click="!item.to && item.onSelect && (item.onSelect(), emit('select', item.key))"
      @mouseenter="item.warm?.()"
      @focusin="item.warm?.()"
    >
      <span v-if="item.icon" class="topic-directory__icon" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path v-for="(d, i) in item.icon.paths" :key="i" :d="d" />
        </svg>
      </span>
      <span class="topic-directory__text">
        <span v-if="item.label" class="topic-directory__label">{{ item.label }}</span>
        <span class="topic-directory__title">
          {{ item.title }}
          <span v-if="item.badge" class="topic-directory__badge">{{ item.badge }}</span>
        </span>
        <span v-if="item.description" class="topic-directory__desc">{{ item.description }}</span>
      </span>
      <span v-if="item.meta" class="topic-directory__meta">{{ item.meta }}</span>
      <svg
        v-if="item.to || item.onSelect"
        class="topic-directory__arrow"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M4 12h15m-7-7 7 7-7 7" />
      </svg>
    </component>
  </div>
</template>

<style scoped>
/* 与课程年级入口（grade-card）同一形态：独立卡片、40px 主色图标、标题/描述纵排 */
.topic-directory {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.topic-directory__card {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) minmax(0, 16rem) 18px;
  column-gap: 14px;
  align-items: center;
  min-height: 96px;
  padding: 16px 18px;
  box-sizing: border-box;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  background: #fff;
  color: inherit;
  text-decoration: none;
  font: inherit;
  text-align: left;
  transition: background var(--iwiki-duration) var(--iwiki-ease), border-color var(--iwiki-duration) var(--iwiki-ease);
}
button.topic-directory__card { cursor: pointer; }
.topic-directory__card:hover:not(.topic-directory__card--pending) {
  background: var(--iwiki-muted-hover);
  border-color: var(--iwiki-border);
}
.topic-directory__card--pending { color: var(--iwiki-muted-fg); }
.topic-directory__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  grid-row: 1 / 4;
  align-self: center;
  width: 40px;
  height: 40px;
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
}
.topic-directory__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  grid-column: 2;
  grid-row: 1 / 4;
}
.topic-directory__label {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
  line-height: 1.6;
}
.topic-directory__title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  margin-top: 2px;
  color: var(--iwiki-fg);
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.5;
}
.topic-directory__card--pending .topic-directory__title {
  color: var(--iwiki-fg-secondary);
}
.topic-directory__badge {
  flex-shrink: 0;
  padding: 0 0.4rem;
  border: 1px solid var(--iwiki-border);
  border-radius: 999px;
  color: var(--iwiki-muted-fg);
  font-size: 0.6875rem;
  font-weight: 400;
  line-height: 1.6;
}
.topic-directory__desc {
  margin-top: 3px;
  color: var(--iwiki-muted-fg);
  font-size: 0.75rem;
  line-height: 1.6;
}
.topic-directory__meta {
  grid-column: 3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: right;
  color: var(--iwiki-muted-fg);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
}
.topic-directory__arrow {
  grid-column: 4;
  grid-row: 1 / 4;
  color: var(--iwiki-muted-fg);
}
@media (max-width: 680px) {
  .topic-directory__card {
    grid-template-columns: 38px minmax(0, 1fr);
    min-height: 0;
    padding: 13px 14px;
    column-gap: 12px;
  }
  .topic-directory__icon { width: 38px; height: 38px; }
  .topic-directory__icon svg { width: 18px; height: 18px; }
  .topic-directory__meta, .topic-directory__arrow { display: none; }
}
</style>

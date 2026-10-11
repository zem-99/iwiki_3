<script setup lang="ts">
defineProps<{
  title?: string;
  description?: string;
}>();
</script>

<template>
  <header class="sl-page-header">
    <div class="sl-page-header__main">
      <slot name="breadcrumb" />
      <h1 v-if="title" class="sl-page-header__title">{{ title }}</h1>
      <p v-if="description" class="sl-page-header__desc">{{ description }}</p>
      <slot name="extra" />
    </div>
    <div v-if="$slots.actions" class="sl-page-header__actions">
      <slot name="actions" />
    </div>
  </header>
</template>

<style scoped>
/* 全站唯一页面页头：字阶与知识库首页标题一致（display 斜体 1.375rem/700）。
   token 消费 iwiki 体系（--sl-* 仅作兜底），页面不得再自建标题/描述样式。 */
.sl-page-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}
.sl-page-header__title {
  font-family: var(--iwiki-font-display, var(--sl-font-sans));
  font-size: 1.375rem;
  font-weight: 700;
  font-style: italic;
  font-synthesis: style;
  letter-spacing: -0.025em;
  color: var(--iwiki-fg, var(--sl-text-primary));
  margin: 0;
  line-height: 1.4;
}
.sl-page-header__desc {
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg, var(--sl-text-secondary));
  margin: 6px 0 0;
  line-height: 1.7;
}
.sl-page-header__actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}
</style>

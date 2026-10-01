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
.sl-page-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}
.sl-page-header__title {
  font-size: 20px;
  font-weight: 600;
  margin: 8px 0 0;
  line-height: 1.3;
}
.sl-page-header__desc {
  font-size: 14px;
  color: var(--sl-text-secondary);
  margin: 4px 0 0;
}
.sl-page-header__actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}
</style>

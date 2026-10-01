<script setup lang="ts">
export interface BreadcrumbItem {
  label: string;
  to?: string;
}

defineProps<{ items: BreadcrumbItem[] }>();
</script>

<template>
  <nav class="sl-breadcrumb" aria-label="Breadcrumb">
    <template v-for="(item, i) in items" :key="i">
      <span v-if="i > 0" class="sl-breadcrumb__sep">/</span>
      <span
        class="sl-breadcrumb__item"
        :class="{ 'sl-breadcrumb__item--current': i === items.length - 1 }"
      >{{ item.label }}</span>
    </template>
  </nav>
</template>

<style scoped>
.sl-breadcrumb {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  font-size: 13px;
  color: var(--sl-text-secondary);
}
.sl-breadcrumb__sep { opacity: 0.5; }
.sl-breadcrumb__item--current { color: var(--sl-text-primary); font-weight: 500; }
</style>

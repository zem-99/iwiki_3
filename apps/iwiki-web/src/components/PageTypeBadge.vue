<script setup lang="ts">
import type { PageType } from '@/stores/wiki';
import { PAGE_TYPE_OPTIONS } from '@/types/page-type';

const props = defineProps<{ type?: PageType }>();
const option = () => PAGE_TYPE_OPTIONS.find((item) => item.type === (props.type ?? 'doc')) ?? PAGE_TYPE_OPTIONS[0];
</script>

<template>
  <span class="page-type-badge" :title="option().description">
    <span aria-hidden="true">{{ option().icon }}</span>
    {{ option().label }}
  </span>
</template>

<style scoped>
.page-type-badge { display: inline-flex; align-items: center; gap: .25rem; padding: .15rem .4rem; border-radius: 4px; background: var(--iwiki-muted); color: var(--iwiki-muted-fg); font-size: .68rem; white-space: nowrap; }
</style>

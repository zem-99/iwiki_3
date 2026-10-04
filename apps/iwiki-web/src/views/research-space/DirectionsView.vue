<script setup lang="ts">
import ResearchState from '@/components/research-space/ResearchState.vue';
</script>

<template>
  <div class="research-page">
    <header class="research-page__header">
      <h1>研究方向</h1>
      <p>了解不同研究方向及其对应的导师。</p>
    </header>
    <ResearchState kind="empty" title="研究方向正在整理中" description="方向介绍和关联导师准备完成后会在这里展示。" />
  </div>
</template>

<style scoped>
.research-page { width: min(100%, 76rem); margin: 0 auto; }
.research-page__header { margin: 0 0 1.25rem; }
.research-page__header h1 { margin: 0; color: var(--iwiki-fg); font-size: 1.5rem; }
.research-page__header p { margin: 0.5rem 0 0; color: var(--iwiki-fg-secondary); }
</style>

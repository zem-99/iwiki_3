<script setup lang="ts">
import ResearchState from '@/components/research-space/ResearchState.vue';
</script>

<template>
  <div class="research-page">
    <header class="research-page__header">
      <h1>项目与竞赛</h1>
      <p>集中了解竞赛、近期活动、项目招募与组队信息。</p>
    </header>
    <ResearchState kind="empty" title="项目与竞赛信息正在整理中" description="相关内容准备完成后会在这里展示。" />
  </div>
</template>

<style scoped>
.research-page { width: min(100%, 76rem); margin: 0 auto; }
.research-page__header { margin: 0 0 1.25rem; }
.research-page__header h1 { margin: 0; color: var(--iwiki-fg); font-size: 1.5rem; }
.research-page__header p { margin: 0.5rem 0 0; color: var(--iwiki-fg-secondary); }
</style>

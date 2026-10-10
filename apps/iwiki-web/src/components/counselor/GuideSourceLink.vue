<script setup lang="ts">
import type { GuideSource } from '@/types/counselor-guide';
defineProps<{ source: GuideSource }>();
</script>
<template>
  <a class="guide-source-link" :href="source.url" target="_blank" rel="noopener noreferrer" :title="`${source.label} · ${source.kind === 'post' ? '原帖' : `评论记录 ${source.recordId}`}`">
    {{ source.date }} · {{ source.kind === 'post' ? '查看原帖' : '评论出处' }} ↗
  </a>
</template>
<style scoped>
.guide-source-link{display:inline-block;color:#8a97ab;font-size:11px;line-height:1.6;text-decoration:none;margin-top:7px}.guide-source-link:hover{color:var(--iwiki-primary);text-decoration:underline}.guide-source-link:focus-visible{outline:2px solid var(--iwiki-primary);outline-offset:3px}
</style>

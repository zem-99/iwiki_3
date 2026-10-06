<script setup lang="ts">
import { RouterLink } from 'vue-router';

defineProps<{ topicNotice?: boolean }>();
</script>

<template>
  <nav class="module-return" aria-label="返回首页">
    <RouterLink class="module-return__link" to="/home">← 返回首页</RouterLink>
    <span v-if="topicNotice" class="module-return__notice" title="评论、编辑与收藏为展示交互，仅本次页面有效">评论、编辑与收藏为展示交互，仅本次页面有效</span>
  </nav>
</template>

<style scoped>
.module-return { display: flex; align-items: center; justify-content: space-between; flex: none; gap: 12px; height: 40px; box-sizing: border-box; padding: 10px 20px; border-bottom: 1px solid #e8edf3; background: #fff; font-size: 12px; line-height: 20px; }
.module-return__link { flex: none; color: #3567d5; text-decoration: none; }
.module-return__link:hover { text-decoration: underline; }
.module-return__link:focus-visible { outline: 2px solid #3567d5; outline-offset: 3px; border-radius: 2px; }
.module-return__notice { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--iwiki-fg-secondary); }
@media (max-width: 600px) { .module-return { padding-inline: 14px; }.module-return__notice { font-size: 11px; } }
</style>

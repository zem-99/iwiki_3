<script setup lang="ts">
defineProps<{ rootSpaceId?: string }>();
</script>

<template>
  <RouterLink :to="{ name: 'home' }" class="course-brand" aria-label="iWiki 首页">
    <span class="course-brand__mark" aria-hidden="true">iW</span>
    <span>iWiki</span>
  </RouterLink>
</template>

<style scoped>
.course-brand { display: flex; align-items: center; gap: 10px; color: var(--course-topic-ink); text-decoration: none; white-space: nowrap; font-family: var(--course-topic-font); font-size: 22px; font-weight: 750; line-height: 1; letter-spacing: -.7px; }
.course-brand__mark { flex: none; width: 30px; height: 30px; border-radius: 8px; background: var(--course-topic-blue); color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 14px; font-weight: 800; letter-spacing: -1px; }
.course-brand:focus-visible { outline: 2px solid #789de9; outline-offset: 4px; border-radius: 4px; }
</style>

<script setup lang="ts">
defineProps<{ rootSpaceId?: string }>();
</script>

<template>
  <RouterLink :to="rootSpaceId ? { name: 'space', params: { spaceId: rootSpaceId } } : { name: 'spaces' }" class="course-brand" aria-label="iWiki 首页">
    <svg viewBox="0 0 64 58" fill="none" aria-hidden="true">
      <path d="M3 11v38c11-2 20 1 29 6 9-5 18-8 29-6V11" stroke="#3482ff" stroke-width="2.5"/>
      <path d="M9 5c9 0 17 5 23 12v36c-7-7-14-10-23-10V5Z" fill="#3187ff"/>
      <path d="M55 5c-9 0-17 5-23 12v36c7-7 14-10 23-10V5Z" fill="#0862ee"/>
      <path d="M6 7v39c10-1 18 3 26 8 8-5 16-9 26-8V7M32 18v35" stroke="white" stroke-width="2"/>
    </svg>
    <span>iWiki</span>
  </RouterLink>
</template>

<style scoped>
.course-brand { display: flex; align-items: center; gap: 15px; color: #0757d9; text-decoration: none; white-space: nowrap; font-family: Arial,sans-serif; font-size: 41px; font-weight: 700; line-height: 1; letter-spacing: -.8px; }
.course-brand svg { flex: none; width: 62px; height: 58px; }
.course-brand:focus-visible { outline: 3px solid #087bff; outline-offset: 4px; border-radius: 4px; }
</style>

<script setup lang="ts">
defineProps<{ name: string }>();
const paths: Record<string, string[]> = {
  campus: ['m3 10 9-7 9 7', 'M5 9v12h5v-7h4v7h5V9'],
  study: ['M12 5c-3-2-7-2-10-1v15c3-1 7-1 10 1 3-2 7-2 10-1V4c-3-1-7-1-10 1Z', 'M12 5v15'],
  services: ['M5 3h9l5 5v13H5Z', 'M14 3v6h5', 'M8 13h8M8 17h6'],
  travel: ['M5 16h14V6c0-3-14-3-14 0Z', 'M5 10h14M8 16v4M16 16v4M8 13h.01M16 13h.01'],
  learn: ['M4 6h13v10a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4Z', 'M17 8h2a3 3 0 0 1 0 6h-2M7 2v1M11 2v1'],
  digital: ['M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8 16a6 6 0 0 1 8 0M12 20h.01'],
  semester: ['m2 9 10-5 10 5-10 5Z', 'M6 11v6c4 3 8 3 12 0v-6M22 9v8'],
  sparkle: ['m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z', 'M21 2v4M19 4h4'],
};
</script>
<template>
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path v-for="(path, index) in paths[name] || paths.campus" :key="index" :d="path" /></svg>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ name?: string; size?: number }>(), { name: 'spark', size: 20 });
const paths: Record<string, string[]> = {
  spark: ['m12 3 2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6L12 3Z', 'm20 2 .6 1.4L22 4l-1.4.6L20 6l-.6-1.4L18 4l1.4-.6L20 2Z'],
  book: ['M12 6C9 3 5 3 2 4v15c4-1 7 0 10 2 3-2 6-3 10-2V4c-3-1-7-1-10 2Z', 'M12 6v15M5 8h3M5 12h3M16 8h3M16 12h3'],
  atom: ['M12 12h.01', 'M19 5c3 3 1 8-3 12S7 23 4 20s-1-8 3-12S16 2 19 5Z', 'M5 5C2 8 4 13 8 17s9 6 12 3 1-8-3-12S8 2 5 5Z'],
  sprout: ['M12 22V12C12 5 17 3 22 3c0 6-3 10-10 10', 'M12 17C5 17 2 13 2 7c6 0 10 3 10 10'],
  people: ['M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21v-2a7 7 0 0 1 14 0v2', 'M17 4a4 4 0 0 1 0 8M19 15a5 5 0 0 1 3 5v1'],
  arrow: ['M5 12h14m-6-6 6 6-6 6'], send: ['M12 20V4m-7 7 7-7 7 7'], close: ['m6 6 12 12M6 18 18 6'],
  network: ['M12 4v6m0 4v6M4 12h6m4 0h6', 'm9 9 6 6m0-6-6 6'],
  chevron: ['m9 5 7 7-7 7'], check: ['m5 12 4 4L19 6'], search: ['M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14m5-2 6 6'],
  reset: ['M3 10a9 9 0 1 1 1 8M3 3v7h7'], stop: ['M6 6h12v12H6Z'],
  file: ['M14 2H4v20h16V8l-6-6Z', 'M14 2v6h6M8 13h8M8 17h5'],
  info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20', 'M12 11v6M12 7h.01'],
  bolt: ['m13 2-9 12h7l-1 8 10-13h-7l1-7Z'],
};
</script>
<template><svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path v-for="(d, i) in paths[name] || paths.spark" :key="i" :d="d" /></svg></template>

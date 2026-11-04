<script setup lang="ts">
import { computed } from 'vue';
const props = withDefaults(defineProps<{ name: string; size?: number }>(), { size: 20 });
const icons: Record<string, string[]> = {
  trophy: ['M8 4h8v5a4 4 0 0 1-8 0Z', 'M8 5H5v2a3 3 0 0 0 3 3M16 5h3v2a3 3 0 0 1-3 3', 'M12 13v4M9 21h6M10 17h4'],
  users: ['M17 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2', 'M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7', 'M21 20v-2a4 4 0 0 0-3-3.87', 'M15 3.13a4 4 0 0 1 0 7.75'],
  person: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1'],
  plus: ['M12 5v14M5 12h14'],
  search: ['M21 21l-5-5', 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14'],
  calendar: ['M4 6h16v15H4Z', 'M4 10h16M8 3v4M16 3v4'],
  doc: ['M14 2H4v20h16V8Z', 'M14 2v6h6M8 13h8M8 17h5'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 7v5l3 3'],
  check: ['m5 12 4 4L19 6'],
  edit: ['M4 20h4L20 8l-4-4L4 16Z', 'M14 6l4 4'],
  trash: ['M4 7h16', 'M10 11v6M14 11v6', 'M6 7l1 14h10l1-14', 'M9 7V4h6v3'],
  mail: ['M4 6h16v12H4Z', 'M4 7l8 6 8-6'],
  arrow: ['M7 17 17 7', 'M9 7h8v8'],
  star: ['m12 3 2.7 5.8 6.3.8-4.6 4.3 1.2 6.1-5.6-3.1-5.6 3.1 1.2-6.1L3 9.6l6.3-.8Z'],
  list: ['M8 6h13M8 12h13M8 18h13', 'M3 6h.01M3 12h.01M3 18h.01'],
};
const paths = computed(() => icons[props.name] || icons.doc);
</script>
<template><svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path v-for="(d, i) in paths" :key="i" :d="d" /></svg></template>

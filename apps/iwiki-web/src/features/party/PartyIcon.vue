<script setup lang="ts">
import {computed} from 'vue';
const props=withDefaults(defineProps<{name:string;size?:number}>(),{size:20});
const icons:Record<string,string[]>={
  flag:['M5 3v18','M5 4h13l-2.5 4L18 12H5'],
  people:['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2','M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8','M17 4a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-3.87'],
  trail:['M4 19h4l3-14h4','M13 19h7','M9 9h8'],
  atlas:['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z','M12 3c2.5 2.3 4 5.4 4 9s-1.5 6.7-4 9c-2.5-2.3-4-5.4-4-9s1.5-6.7 4-9Z','M3.5 9h17M3.5 15h17'],
  check:['m5 12 4 4L19 6'],
  summary:['M4 3h16v18H4Z','M8 7v10M12 11v6M16 9v8'],
  mail:['M4 6h16v12H4Z','M4 7l8 6 8-6'],
  plus:['M12 5v14M5 12h14'],
  download:['M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4'],
  file:['M14 2H4v20h16V8Z','M14 2v6h6M8 13h8M8 17h5'],
  close:['M6 6l12 12M6 18 18 6'],
  search:['M21 21l-5-5','M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14'],
  clock:['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z','M12 7v5l3 3'],
  star:['m12 3 2.7 5.8 6.3.8-4.6 4.3 1.2 6.1-5.6-3.1-5.6 3.1 1.2-6.1L3 9.6l6.3-.8Z'],
  doc:['M8 3h8l4 4v14H8Z','M16 3v4h4'],
};
const paths=computed(()=>icons[props.name]||icons.file);
</script>
<template><svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path v-for="(d,i) in paths" :key="i" :d="d"/></svg></template>

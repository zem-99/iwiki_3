<script setup lang="ts">
import {computed} from 'vue';
const props=withDefaults(defineProps<{name:string;size?:number}>(),{size:20});
const icons:Record<string,string[]>={home:['M3 10 12 3l9 7v10H3Z','M9 20v-7h6v7'],people:['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2','M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8','M17 4a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-3.87'],graph:['M12 8v5M4 17v-4h16v4','M9 3h6v5H9ZM1 17h6v5H1ZM9 17h6v5H9ZM17 17h6v5h-6Z'],book:['M12 6C8 3 4 4 2 5v15c4-2 7-1 10 1 3-2 6-3 10-1V5c-2-1-6-2-10 1Z','M12 6v15'],arrow:['M4 12h15M13 6l6 6-6 6'],plus:['M12 5v14M5 12h14'],search:['M21 21l-5-5','M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14'],file:['M14 2H4v20h16V8Z','M14 2v6h6M8 13h8M8 17h5'],close:['M6 6l12 12M6 18 18 6'],check:['m5 12 4 4L19 6'],download:['M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4'],chevron:['m9 5 7 7-7 7'],spark:['m12 2 2.8 7.2L22 12l-7.2 2.8L12 22l-2.8-7.2L2 12l7.2-2.8Z']};
const paths=computed(()=>icons[props.name]||icons.file);
</script>
<template><svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path v-for="(d,i) in paths" :key="i" :d="d"/></svg></template>

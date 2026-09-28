<script setup lang="ts">
import { computed, ref } from 'vue';
import type { SlidesConfig, Slide } from '@/types/slides';
const props = defineProps<{ config?: Record<string, unknown> }>();
const index = ref(0);
const slides = computed<Slide[]>(() => Array.isArray(props.config?.slides) ? props.config!.slides as Slide[] : []);
</script>
<template><div v-if="slides.length" class="slides-viewer"><article class="slides-viewer__slide"><h1>{{ slides[index]?.title }}</h1><div class="slides-viewer__body">{{ slides[index]?.body }}</div><div v-if="slides[index]?.images?.length" class="slides-viewer__images"><img v-for="(url, i) in slides[index]?.images" :key="`${url}-${i}`" :src="url" alt="页面图片" /></div><p v-if="slides[index]?.notes" class="slides-viewer__notes">演讲备注：{{ slides[index]?.notes }}</p></article><nav><button v-for="(_,i) in slides" :key="i" :class="{active:i===index}" @click="index=i">{{ i+1 }}</button></nav></div><p v-else class="slides-viewer__empty">暂无页面</p></template>
<style scoped>.slides-viewer{max-width:1000px;margin:auto}.slides-viewer__slide{aspect-ratio:16/9;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;padding:clamp(1.5rem,6vw,4.5rem);background:#fff;border:1px solid var(--iwiki-border);box-shadow:0 12px 35px #0f172a14}.slides-viewer h1{margin:0 0 1rem;font-size:clamp(1.5rem,3.4vw,2.6rem)}.slides-viewer__body{white-space:pre-wrap;font-size:clamp(1rem,1.6vw,1.25rem);line-height:1.8}.slides-viewer__images{display:flex;flex-wrap:wrap;gap:.75rem;align-items:center;margin-top:.75rem}.slides-viewer__images img{max-height:clamp(5rem,22vh,12rem);width:auto;max-width:100%;border-radius:4px;border:1px solid var(--iwiki-border)}.slides-viewer__notes{margin-top:3rem;color:var(--iwiki-muted-fg);font-size:.85rem}.slides-viewer nav{display:flex;gap:.35rem;justify-content:center;margin:1rem}.slides-viewer nav button{min-width:2rem;border:1px solid var(--iwiki-border);background:var(--iwiki-card);border-radius:4px;padding:.35rem}.slides-viewer nav button.active{background:var(--iwiki-primary);color:#fff}.slides-viewer__empty{color:var(--iwiki-muted-fg)}@media print{.slides-viewer nav,.slides-viewer__notes{display:none}.slides-viewer__slide{box-shadow:none;page-break-after:always}}
/* ---- 移动端：16:9 在手机上是一条 200px 高的横带，正文一多就溢出 ----
 * 改成 4:3 并让正文区域自己滚动；padding 收紧（原先 clamp 下限 24px 吃掉近一半高度）。 */
@media (max-width: 900px) {
  .slides-viewer__slide{aspect-ratio:4/3;padding:1.25rem}
  .slides-viewer h1{font-size:1.35rem}
  .slides-viewer__body{font-size:1rem;overflow:auto;flex:1 1 auto;min-height:0}
  .slides-viewer__images img{max-height:8rem}
  .slides-viewer__notes{margin-top:1.25rem}
}</style>

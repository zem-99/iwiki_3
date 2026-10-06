<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Course } from '@/types/course-resources';
import { appPath } from '@/utils/app-path';

const props = defineProps<{ course: Course; spaceId?: string }>();
defineEmits<{ open: [course: Course] }>();
const imageFailed = ref(false);
watch(() => props.course.coverUrl, () => { imageFailed.value = false; });
const href = computed(() => props.spaceId && props.course.indexPageId
  ? appPath(`/space/${encodeURIComponent(props.spaceId)}/page/${encodeURIComponent(props.course.indexPageId)}`)
  : undefined);
</script>

<template>
  <component :is="href ? 'a' : 'button'" :href="href" :type="href ? undefined : 'button'"
    class="course-card" @click="!href && $emit('open', course)">
    <img v-if="course.coverUrl && !imageFailed" :src="course.coverUrl" alt="" class="course-card__image" @error="imageFailed = true" />
    <span class="course-card__name">{{ course.name }}</span>
  </component>
</template>

<style scoped>
.course-card { box-sizing: border-box; display: flex; align-items: center; gap: 12px; min-width: 0; min-height: 96px; padding: 20px; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); text-align: left; text-decoration: none; color: var(--iwiki-fg); cursor: pointer; font: inherit; transition: border-color var(--iwiki-duration),background var(--iwiki-duration); }.course-card:hover { border-color: var(--iwiki-primary-border); background: var(--iwiki-primary-soft); }.course-card:focus-visible { outline: 2px solid var(--iwiki-primary); outline-offset: 3px; }.course-card__image { flex: none; width: 48px; height: 48px; object-fit: contain; border-radius: var(--iwiki-radius); }.course-card__name { font-size: 16px; font-weight: 600; line-height: 1.5; overflow-wrap: anywhere; }@media(max-width:600px) { .course-card { min-height: 88px; padding: 16px; } }@media(prefers-reduced-motion:reduce) { .course-card { transition: none; } }
</style>

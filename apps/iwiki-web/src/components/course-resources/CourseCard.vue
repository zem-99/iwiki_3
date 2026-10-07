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
.course-card { box-sizing: border-box; display: flex; align-items: center; gap: 11px; min-width: 0; min-height: 98px; padding: 17px; border: 1px solid #e5eaf3; border-radius: 7px; background: #fff; text-align: left; text-decoration: none; color: #566d8e; cursor: pointer; font: inherit; transition: border-color .15s,background .15s; }.course-card:hover { border-color: #b8ccef; background: #fafcff; }.course-card:focus-visible { outline: 2px solid #789de9; outline-offset: 4px; }.course-card__image { flex: none; width: 42px; height: 42px; object-fit: contain; border-radius: 7px; }.course-card__name { font-size: 15px; font-weight: 600; line-height: 1.8; overflow-wrap: anywhere; }
@media(max-width:600px) { .course-card { min-height: 88px; padding: 16px; } }
@media(prefers-reduced-motion:reduce) { .course-card { transition: none; } }
</style>

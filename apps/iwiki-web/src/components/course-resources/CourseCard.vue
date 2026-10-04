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
.course-card { box-sizing: border-box; display: flex; align-items: flex-start; gap: 17px; min-width: 0; min-height: 241px; padding: 30px 20px; border: 1px solid #deedfc; border-radius: 19px; background: linear-gradient(140deg,#fff,#fcfdfe); box-shadow: 0 4px 16px rgb(43 98 158 / 5%); text-align: left; text-decoration: none; color: #052775; cursor: pointer; font: inherit; transition: border-color .15s, box-shadow .15s; }
.course-card:hover { border-color: #9ccaff; box-shadow: 0 6px 20px rgb(43 98 158 / 9%); }
.course-card:focus-visible { outline: 3px solid #087bff; outline-offset: 3px; }
.course-card__image { flex: none; width: 90px; height: 92px; object-fit: contain; border-radius: 13px; }
.course-card__name { padding-top: 7px; font-size: 22px; font-weight: 700; line-height: 1.35; overflow-wrap: anywhere; }
@media (max-width: 600px) { .course-card { min-height: 150px; padding: 23px 18px; } .course-card__name { font-size: 20px; } }
</style>

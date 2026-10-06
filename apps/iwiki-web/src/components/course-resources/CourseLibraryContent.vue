<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Course, Grade } from '@/types/course-resources';
import { appPath } from '@/utils/app-path';
import CourseCard from './CourseCard.vue';

const props = withDefaults(defineProps<{
  courses: Course[]; activeGrade?: Grade | null; gradeSpaceIds?: Partial<Record<Grade, string>>;
  loading?: boolean; error?: string | null; notice?: string | null; canContribute?: boolean; query?: string;
}>(), { activeGrade: null, loading: false, canContribute: false, query: '' });
const emit = defineEmits<{ selectGrade: [grade: Grade | null]; openCourse: [course: Course]; search: [query: string]; contribute: [] }>();
const searchText = ref(props.query);
watch(() => props.query, query => { searchText.value = query; });
const grades = [
  { name: '大一' as const, description: '基础课程与学习资料' },
  { name: '大二' as const, description: '专业课程与学习资料' },
  { name: '大三' as const, description: '进阶课程与学习资料' },
];
const visibleCourses = computed(() => props.courses.filter(course => !props.activeGrade || props.query.trim() || course.grade === props.activeGrade));
const isHome = computed(() => !props.activeGrade && !props.query.trim());
function gradeHref(grade: Grade) {
  const spaceId = props.gradeSpaceIds?.[grade];
  return spaceId ? appPath(`/space/${encodeURIComponent(spaceId)}`) : undefined;
}
</script>

<template>
  <section class="course-library" :class="{ 'course-library--grade': activeGrade, 'course-library--home': isHome }" :aria-busy="loading">
    <div class="course-library__hero">
      <div v-if="activeGrade" class="course-library__breadcrumb"><button type="button" @click="emit('selectGrade', null)">课程资料</button><span>/</span><span>{{ activeGrade }}</span></div>
      <p class="iwiki-eyebrow">课程教学资源库</p>
      <h1 class="iwiki-page-title">{{ activeGrade ? `${activeGrade}课程` : '课程资料' }}</h1>
      <p class="course-library__subtitle">{{ activeGrade ? `探索${activeGrade}课程资源，获取课件、真题与更多学习资料` : '按年级浏览课程、课件、真题和复习资料。' }}</p>
      <div class="course-library__actions">
        <form class="course-library__search" role="search" @submit.prevent="emit('search', searchText.trim())">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
          <input v-model="searchText" type="search" aria-label="搜索课程、教师或资料" placeholder="搜索课程名称、教师姓名或文件标题…" />
          <button type="submit">搜索</button>
        </form>
        <button v-if="canContribute" type="button" class="course-library__contribute" @click="emit('contribute')"><svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 25H8a6 6 0 0 1-1-12 10 10 0 0 1 19 0 6 6 0 0 1-2 12h-2M16 26V14m-5 5 5-5 5 5"/></svg>贡献资料</button>
      </div>
      <div v-if="isHome" class="course-library__status"><p v-if="notice" role="status">{{ notice }}</p></div>
    </div>
    <div class="course-library__body">
      <p v-if="notice && !isHome" class="course-library__notice" role="status">{{ notice }}</p>
      <p v-if="error" class="course-library__notice" role="alert">{{ error }}</p>
      <p v-else-if="loading" class="course-library__notice" role="status">正在加载课程资源…</p>
      <div v-if="!activeGrade && !query.trim()" class="course-library__grades" aria-label="年级入口">
        <component :is="gradeHref(grade.name) ? 'a' : 'button'" v-for="grade in grades" :key="grade.name"
          :href="gradeHref(grade.name)" :type="gradeHref(grade.name) ? undefined : 'button'" class="course-library__grade-card"
          @click="!gradeHref(grade.name) && emit('selectGrade', grade.name)">
          <span class="course-library__grade-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 3h7l1 2 1-2h7v17h-7l-1 1-1-1H4zM12 5v16"/></svg></span>
          <span class="course-library__grade-name">{{ grade.name }}</span>
          <span class="course-library__grade-description">{{ grade.description }}</span>
          <span class="course-library__grade-line" aria-hidden="true" />
          <span class="course-library__grade-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 12h15m-7-7 7 7-7 7"/></svg></span>
        </component>
      </div>
      <template v-else>
        <h2 v-if="query.trim()" class="course-library__results-heading">相关课程</h2>
        <div v-if="visibleCourses.length" class="course-library__courses" aria-label="课程列表">
          <CourseCard v-for="course in visibleCourses" :key="course.id" :course="course" :space-id="gradeSpaceIds?.[course.grade]" @open="emit('openCourse', $event)" />
        </div>
        <p v-else-if="!loading && !error" class="course-library__notice">暂无可显示的课程。</p>
      </template>
      <p v-if="isHome" class="course-library__footer">分享和查找同学上传的资料，请前往左侧资料广场。</p>
    </div>
  </section>
</template>

<style scoped>
.course-library { min-height: 100%; width: 100%; max-width: var(--iwiki-content-wide); margin: 0 auto; background: var(--iwiki-card); color: var(--iwiki-fg); font-family: var(--iwiki-font); }
.course-library__hero { padding: 24px 28px 0; }.course-library h1 { margin: 0 0 10px; }.course-library__subtitle { margin: 0 0 24px; font-size: 14px; line-height: 1.7; color: var(--iwiki-fg-secondary); }
.course-library__actions { display: flex; align-items: center; gap: 12px; }.course-library__search { flex: 1; min-width: 0; max-width: 640px; display: flex; align-items: center; gap: 10px; padding: 4px 6px 4px 12px; background: var(--iwiki-card); border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); height: 38px; box-sizing: border-box; }.course-library__search svg { width: 16px; height: 16px; flex: none; color: var(--iwiki-muted-fg); }.course-library__search input { border: 0; background: none; outline: none; color: inherit; font: inherit; font-size: 13px; flex: 1; min-width: 0; }.course-library__search input::placeholder { color: var(--iwiki-muted-fg); }.course-library__search:focus-within { border-color: var(--iwiki-primary); box-shadow: 0 0 0 2px var(--iwiki-ring); }.course-library__search button { border: 0; background: var(--iwiki-primary-soft); color: var(--iwiki-primary); padding: 5px 12px; border-radius: var(--iwiki-radius-sm); font: inherit; font-size: 13px; cursor: pointer; }
.course-library__contribute { display: flex; align-items: center; gap: 8px; padding: 8px 14px; border: 0; border-radius: var(--iwiki-radius); color: var(--iwiki-primary-fg); background: var(--iwiki-primary); font: inherit; cursor: pointer; }.course-library__contribute svg { width: 18px; height: 18px; }
.course-library__status { min-height: 20px; padding-top: 8px; }.course-library__status p { margin: 0; color: var(--iwiki-fg-secondary); font-size: 13px; line-height: 1.6; }.course-library__body { padding: 12px 28px 88px; }.course-library__grades { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 16px; }
.course-library__grade-card { position: relative; display: flex; flex-direction: column; align-items: flex-start; padding: 24px; min-height: 180px; box-sizing: border-box; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); color: var(--iwiki-fg); text-decoration: none; text-align: left; font: inherit; cursor: pointer; transition: border-color var(--iwiki-duration),background var(--iwiki-duration); }.course-library__grade-icon { display: grid; place-items: center; width: 32px; height: 32px; border-radius: var(--iwiki-radius); background: var(--iwiki-primary-soft); color: var(--iwiki-primary); }.course-library__grade-icon svg { width: 20px; height: 20px; }.course-library__grade-name { font-size: 20px; font-weight: 600; line-height: 1.4; margin-top: 16px; }.course-library__grade-description { margin-top: 8px; color: var(--iwiki-fg-secondary); font-size: 13px; line-height: 1.6; }.course-library__grade-line { display: none; }.course-library__grade-arrow { position: absolute; right: 24px; bottom: 24px; color: var(--iwiki-muted-fg); }.course-library__grade-arrow svg { width: 18px; height: 18px; }.course-library__grade-card:hover { border-color: var(--iwiki-primary-border); background: var(--iwiki-primary-soft); }.course-library__grade-card:hover .course-library__grade-arrow { color: var(--iwiki-primary); }.course-library__footer { margin: 20px 0 0; color: var(--iwiki-muted-fg); font-size: 12px; line-height: 1.8; }
.course-library__breadcrumb { display: flex; align-items: center; gap: 10px; margin-bottom: 20px; color: var(--iwiki-fg-secondary); font-size: 13px; }.course-library__breadcrumb button { padding: 0; background: none; border: 0; color: inherit; font: inherit; cursor: pointer; }.course-library--grade .course-library__body { padding-top: 24px; }.course-library__courses { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 16px; }.course-library__results-heading { margin: 0 0 20px; font-size: 18px; }.course-library__notice { color: var(--iwiki-fg-secondary); font-size: 14px; line-height: 1.8; padding: 16px 0; }.course-library :focus-visible { outline: 2px solid var(--iwiki-primary); outline-offset: 3px; }
@media(max-width:1100px) { .course-library__grades,.course-library__courses { gap: 12px; }.course-library__grade-card { padding: 20px; }.course-library__grade-arrow { right: 16px; bottom: 18px; } }
@media(max-width:650px) { .course-library__hero { padding: 20px 16px 0; }.course-library__body { padding: 12px 16px 88px; }.course-library__grades,.course-library__courses { grid-template-columns: 1fr; }.course-library__grade-card { min-height: 140px; }.course-library__grade-name { margin-top: 12px; }.course-library__grade-icon { position: absolute; right: 20px; top: 20px; }.course-library__search { gap: 8px; }.course-library__search button { padding-inline: 10px; } }
@media(prefers-reduced-motion:reduce) { .course-library__grade-card { transition: none; } }
</style>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Course, Grade } from '@/types/course-resources';
import { appPath } from '@/utils/app-path';
import CourseCard from './CourseCard.vue';
import firstCampus from '@/assets/course-resources/grade-first-campus.png';
import secondCampus from '@/assets/course-resources/grade-second-campus.png';
import thirdCampus from '@/assets/course-resources/grade-third-campus.png';
import banner from '@/assets/course-resources/campus-grade-banner.png';

const props = withDefaults(defineProps<{
  courses: Course[]; activeGrade?: Grade | null; gradeSpaceIds?: Partial<Record<Grade, string>>;
  loading?: boolean; error?: string | null; notice?: string | null; canContribute?: boolean; query?: string;
}>(), { activeGrade: null, loading: false, canContribute: false, query: '' });
const emit = defineEmits<{ selectGrade: [grade: Grade | null]; openCourse: [course: Course]; search: [query: string]; contribute: [] }>();
const searchText = ref(props.query);
watch(() => props.query, query => { searchText.value = query; });
const grades = [
  { name: '大一' as const, description: '夯实基础 · 开启新篇', image: firstCampus },
  { name: '大二' as const, description: '深化专业 · 拓展视野', image: secondCampus },
  { name: '大三' as const, description: '聚焦方向 · 提升能力', image: thirdCampus },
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
    <div class="course-library__hero" :style="{ '--campus-banner': `url(${banner})` }">
      <div v-if="activeGrade" class="course-library__breadcrumb"><button type="button" @click="emit('selectGrade', null)">课程资源</button><span>/</span><span>{{ activeGrade }}</span></div>
      <p class="course-library__eyebrow">COURSE LIBRARY</p>
      <h1>{{ activeGrade ? `${activeGrade}课程` : '课程资料' }}</h1>
      <p class="course-library__subtitle">{{ activeGrade ? `探索${activeGrade}课程资源，获取课件、真题与更多学习资料` : '按年级找到你的课程，让每一次复习更从容' }}</p>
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
        <component :is="gradeHref(grade.name) ? 'a' : 'button'" v-for="(grade, index) in grades" :key="grade.name"
          :href="gradeHref(grade.name)" :type="gradeHref(grade.name) ? undefined : 'button'" class="course-library__grade-card"
          @click="!gradeHref(grade.name) && emit('selectGrade', grade.name)">
          <span class="course-library__grade-index" aria-hidden="true">0{{ index + 1 }}</span>
          <span class="course-library__grade-name">{{ grade.name }}</span>
          <span class="course-library__grade-description">{{ grade.description }}</span>
          <span class="course-library__grade-line" aria-hidden="true" />
          <img :src="grade.image" alt="" />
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
      <p v-if="isHome" class="course-library__footer">从基础到专业，记录你的学习进阶。更多共享资料，请前往左侧资料广场。</p>
    </div>
  </section>
</template>

<style scoped>
.course-library { min-height: 100%; background: #f7faff; color: #163052; font-family: 'PingFang SC','Microsoft YaHei','Noto Sans SC',sans-serif; }
.course-library__hero { position: relative; isolation: isolate; padding: 52px 48px 0; }
.course-library__hero::before { content: ''; position: absolute; z-index: -1; inset: 0 0 0 40%; background: linear-gradient(90deg,#f7faff,transparent),var(--campus-banner) right top / auto 230px no-repeat; opacity: .32; }
.course-library__eyebrow { margin: 0 0 13px; color: #6386b2; font-size: 11px; font-weight: 650; letter-spacing: 2px; }
.course-library h1 { font-size: 38px; letter-spacing: -1px; font-weight: 700; line-height: 1.2; margin: 0 0 14px; }
.course-library__subtitle { margin: 0 0 30px; font-size: 16px; line-height: 1.7; color: #6d819b; }
.course-library__actions { display: flex; align-items: center; gap: 16px; }
.course-library__search { flex: 1; min-width: 0; max-width: 720px; display: flex; align-items: center; gap: 12px; padding: 6px 8px 6px 16px; background: #fff; border: 1px solid #dce6f3; border-radius: 10px; height: 49px; box-sizing: border-box; }
.course-library__search svg { width: 20px; height: 20px; flex: none; color: #8294aa; }.course-library__search input { border: 0; background: none; outline: none; color: inherit; font: inherit; font-size: 14px; flex: 1; min-width: 0; }.course-library__search input::placeholder { color: #8294aa; }
.course-library__search:focus-within { outline: 2px solid #1969dc; }.course-library__search button { border: 0; background: #eef4fc; color: #1969dc; padding: 8px 16px; border-radius: 6px; font: inherit; font-size: 13px; cursor: pointer; }
.course-library__contribute { display: flex; align-items: center; gap: 8px; padding: 12px 18px; border: 0; border-radius: 10px; color: #fff; background: #1969dc; font: inherit; cursor: pointer; }.course-library__contribute svg { width: 24px; height: 24px; }
.course-library__status { min-height: 30px; padding-top: 12px; }.course-library__status p { margin: 0; color: #6d819b; font-size: 13px; line-height: 1.6; }
.course-library__body { padding: 12px 48px 88px; }.course-library__grades { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 22px; max-width: 1060px; }
.course-library__grade-card { position: relative; display: flex; flex-direction: column; align-items: flex-start; padding: 30px; min-height: 318px; box-sizing: border-box; overflow: hidden; border: 1px solid #dce8f6; border-radius: 18px; background: linear-gradient(135deg,#fff 10%,#edf5ff); color: #163a6d; text-decoration: none; text-align: left; font: inherit; cursor: pointer; transition: transform .2s,border-color .2s,box-shadow .2s; }
.course-library__grade-card:nth-child(2) { background: linear-gradient(135deg,#fff 10%,#eef6f6); color: #286366; border-color: #dce9e9; }.course-library__grade-card:nth-child(3) { background: linear-gradient(135deg,#fff 10%,#f4f1fa); color: #625382; border-color: #e6e1ee; }
.course-library__grade-index { position: absolute; right: 26px; top: 22px; font-size: 40px; font-weight: 700; color: currentColor; opacity: .12; }.course-library__grade-name { font-size: 32px; font-weight: 650; line-height: 1.2; margin-top: 10px; }.course-library__grade-description { margin-top: 14px; color: #7b8ca3; font-size: 14px; line-height: 1.6; }.course-library__grade-line { width: 24px; height: 2px; background: currentColor; opacity: .4; margin-top: 20px; }
.course-library__grade-card img { position: absolute; left: 10%; bottom: 23px; width: 80%; height: 142px; object-fit: contain; }.course-library__grade-arrow { position: absolute; right: 24px; bottom: 22px; display: grid; place-items: center; width: 38px; height: 38px; background: #ffffffeb; border: 1px solid #dbe6f1; border-radius: 50%; }.course-library__grade-arrow svg { width: 20px; height: 20px; }
.course-library__grade-card:hover { transform: translateY(-4px); border-color: #99bde9; box-shadow: 0 12px 28px #1630520a; }.course-library__footer { margin: 24px 0 0; color: #8a9bb0; font-size: 12px; line-height: 1.8; }
.course-library__breadcrumb { display: flex; align-items: center; gap: 12px; margin-bottom: 22px; color: #6d819b; font-size: 14px; }.course-library__breadcrumb button { padding: 0; background: none; border: 0; color: inherit; font: inherit; cursor: pointer; }
.course-library--grade .course-library__body { padding-top: 30px; }.course-library__courses { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 16px; }.course-library__results-heading { margin: 0 0 20px; font-size: 20px; }.course-library__notice { color: #6d819b; font-size: 14px; line-height: 1.8; padding: 16px; }
.course-library :focus-visible { outline: 3px solid #1969dc; outline-offset: 4px; }
@media(max-width:1200px) { .course-library__hero { padding: 36px 28px 0; }.course-library__body { padding: 12px 28px 88px; }.course-library__grades { gap: 16px; }.course-library__grade-card { padding: 22px; }.course-library__grade-description { font-size: 13px; }.course-library__courses { grid-template-columns: repeat(2,minmax(0,1fr)); } }
@media(max-width:650px) { .course-library__hero { padding: 28px 18px 0; }.course-library h1 { font-size: 30px; }.course-library__subtitle { font-size: 14px; margin-bottom: 24px; }.course-library__body { padding: 12px 18px 72px; }.course-library__grades { grid-template-columns: 1fr; }.course-library__grade-card { min-height: 204px; padding: 24px; }.course-library__grade-name { font-size: 29px; }.course-library__grade-description { font-size: 14px; }.course-library__grade-index { font-size: 32px; }.course-library__grade-card img { left: auto; right: 8px; bottom: 16px; width: 42%; height: 120px; opacity: .85; }.course-library__grade-arrow { right: 18px; bottom: 18px; }.course-library__search input { font-size: 13px; }.course-library__search { gap: 8px; padding-left: 12px; }.course-library__search button { padding-inline: 12px; }.course-library__courses { grid-template-columns: 1fr; } }
@media(prefers-reduced-motion:reduce) { .course-library__grade-card { transition: none; }.course-library__grade-card:hover { transform: none; } }
</style>

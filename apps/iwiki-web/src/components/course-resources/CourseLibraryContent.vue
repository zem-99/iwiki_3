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
      <h1>{{ activeGrade ? `${activeGrade}课程` : '课程教学资源库' }}</h1>
      <p class="course-library__subtitle">{{ activeGrade ? `探索${activeGrade}课程资源，获取课件、真题与更多学习资料` : '汇聚优质课程资料，助力高效学习与教学成长' }}</p>
      <div class="course-library__actions">
        <form class="course-library__search" role="search" @submit.prevent="emit('search', searchText.trim())">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
          <input v-model="searchText" type="search" aria-label="搜索课程、教师或资料" placeholder="搜索课程名称、教师姓名或文件标题…" />
          <button v-if="activeGrade" type="submit">搜索</button>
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
    </div>
  </section>
</template>

<style scoped>
.course-library { color: #0a1e41; background: linear-gradient(#eff8ff,#fbfdfd); min-height: 100%; font-family: 'PingFang SC','Microsoft YaHei','Noto Sans SC',sans-serif; }
.course-library__hero { position: relative; isolation: isolate; padding: 94px 35px 35px; }
.course-library--home .course-library__hero { padding-bottom: 9px; }
.course-library__status { min-height: 32px; padding-top: 12px; }
.course-library__status p { margin: 0; padding: 0; color: #52688f; font-size: 14px; line-height: 20px; }
.course-library__hero::before { content: ''; position: absolute; inset: 0 0 0 27%; z-index: -1; background-image: linear-gradient(90deg,#eff8ff 25%,rgb(239 248 255 / 0) 75%),var(--campus-banner); background-repeat: no-repeat; background-position: right top; background-size: 100% 100%,auto 295px; mask-image: linear-gradient(90deg,transparent,#000 40%); -webkit-mask-image: linear-gradient(90deg,transparent,#000 40%); }
.course-library__hero::after { content: ''; position: absolute; inset: 180px 0 0; z-index: -1; background: linear-gradient(transparent,#f8fcff 90%); }
.course-library h1 { margin: 0 0 17px 20px; color: #052775; font-size: 60px; font-weight: 800; line-height: 1.2; letter-spacing: 1px; }
.course-library__subtitle { margin: 0 0 68px 20px; color: #7183a7; font-size: 24px; line-height: 1.5; }
.course-library__actions { display: flex; gap: 15px; align-items: center; }
.course-library__search { display: flex; align-items: center; gap: 16px; flex: 1; min-width: 0; padding: 6px 8px 6px 23px; height: 68px; box-sizing: border-box; border: 3px solid #b7d9ff; border-radius: 34px; background: rgb(255 255 255 / 92%); }
.course-library__search svg { width: 28px; height: 28px; flex: none; color: #52688f; }
.course-library__search input { flex: 1; min-width: 0; background: transparent; border: 0; outline: none; font: inherit; color: #173968; font-size: 20px; }
.course-library__search input::placeholder { color: #8294b3; }
.course-library__search:focus-within { border-color: #087bff; }
.course-library__search button,.course-library__contribute { color: #fff; background: #046af8; border: 0; border-radius: 28px; font: inherit; font-size: 20px; font-weight: 600; cursor: pointer; }
.course-library__search button { padding: 12px 32px; }
.course-library__contribute { height: 59px; min-width: 196px; justify-content: center; padding: 0 29px; display: flex; gap: 10px; align-items: center; box-shadow: 0 0 0 5px rgb(255 255 255 / 65%); }
.course-library__contribute svg { width: 34px; height: 34px; flex: none; }
.course-library__body { padding: 10px 34px 70px; }
.course-library__grades { display: flex; gap: 20px; justify-content: flex-start; flex-wrap: wrap; }
.course-library__grade-card { display: flex; position: relative; flex-direction: column; box-sizing: border-box; width: 256px; height: 362px; padding: 36px 35px; border: 1px solid #deedfc; border-radius: 19px; background: linear-gradient(130deg,#fff,#eaf7ff 60%,#fcfdfe 82%); box-shadow: 0 4px 16px rgb(43 98 158 / 5%); text-align: left; text-decoration: none; cursor: pointer; font: inherit; color: #052775; overflow: hidden; }
.course-library__grade-name { font-size: 46px; font-weight: 700; line-height: 1.2; }
.course-library__grade-description { margin-top: 15px; color: #7d90b3; white-space: nowrap; font-size: 19px; }
.course-library__grade-line { width: 32px; height: 3px; background: #72a7fc; border-radius: 3px; margin-top: 17px; }
.course-library__grade-card img { position: absolute; width: calc(100% - 10px); height: 138px; object-fit: contain; left: 5px; top: 158px; }
.course-library__grade-arrow { position: absolute; right: 25px; bottom: 25px; display: grid; place-items: center; width: 48px; height: 48px; box-sizing: border-box; border: 2px solid #77aaff; background: #fff; border-radius: 50%; color: #3b81ee; font-size: 31px; }
.course-library__grade-arrow svg { width: 28px; height: 28px; }
.course-library__grade-card:hover { border-color: #9bc8ff; }
.course-library button:focus-visible,.course-library a:focus-visible { outline: 3px solid #087bff; outline-offset: 3px; }
.course-library__breadcrumb { display: flex; align-items: center; gap: 17px; margin: 0 0 26px 20px; color: #526b95; font-size: 18px; }
.course-library__breadcrumb button { color: inherit; border: 0; background: none; font: inherit; cursor: pointer; padding: 0; }
.course-library--grade .course-library__hero { padding-top: 35px; padding-bottom: 18px; }
.course-library--grade .course-library__subtitle { margin-bottom: 25px; font-size: 21px; }
.course-library--grade .course-library__search { max-width: 940px; }
.course-library__courses { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 20px 14px; }
.course-library__results-heading { font-size: 23px; margin: 0 0 18px; color: #173968; }
.course-library__notice { color: #52688f; padding: 22px; font-size: 17px; }
@media (max-width: 1200px) { .course-library__courses { grid-template-columns: repeat(2,minmax(0,1fr)); } }
@media (max-width: 900px) { .course-library__hero { padding: 60px 24px 25px; } .course-library h1 { margin-left: 0; font-size: 44px; } .course-library__subtitle { margin-left: 0; font-size: 20px; margin-bottom: 44px; } .course-library__body { padding: 10px 24px 40px; } .course-library__grades { gap: 20px; justify-content: center; } .course-library__grade-card { width: 220px; } .course-library__grade-card img { object-fit: cover; } .course-library__grade-description { font-size: 16px; } .course-library__search input { font-size: 17px; } .course-library__search button { padding: 11px 22px; font-size: 17px; } .course-library__contribute { padding: 0 18px; font-size: 17px; } }
@media (max-width: 600px) { .course-library__hero,.course-library--grade .course-library__hero { padding: 35px 18px 22px; } .course-library h1 { font-size: 34px; } .course-library__subtitle { font-size: 17px; margin-bottom: 34px; } .course-library__hero::before { left: 0; background-size: auto 230px; opacity: .65; } .course-library__actions { flex-wrap: wrap; } .course-library__search { flex-basis: 100%; height: 55px; padding-left: 14px; gap: 8px; } .course-library__search svg { width: 22px; } .course-library__search input { font-size: 15px; } .course-library__search button { padding: 9px 15px; font-size: 15px; } .course-library__contribute { height: 44px; margin-left: auto; } .course-library__body { padding: 10px 18px 35px; } .course-library__grade-card { width: 256px; } .course-library__grade-description { font-size: 19px; } .course-library__courses { grid-template-columns: minmax(0,1fr); gap: 16px; } .course-library__breadcrumb { margin-left: 0; font-size: 16px; } }
</style>

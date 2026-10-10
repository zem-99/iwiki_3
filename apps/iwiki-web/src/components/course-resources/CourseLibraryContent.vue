<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import type { Course, Grade } from '@/types/course-resources';
import { appPath } from '@/utils/app-path';
import { interceptAppLink } from '@/utils/app-link';
import CourseCard from './CourseCard.vue';

const props = withDefaults(defineProps<{
  courses: Course[]; activeGrade?: Grade | null; gradeSpaceIds?: Partial<Record<Grade, string>>;
  loading?: boolean; error?: string | null; notice?: string | null; canContribute?: boolean; query?: string;
  /** 预热目标空间的课程上下文（由容器注入，避免卡片组件直接依赖数据层） */
  warmGrade?: (spaceId: string) => void;
  /** 预热某门课程的文档页上下文（悬停课程卡时触发） */
  warmCourse?: (course: Course) => void;
}>(), { activeGrade: null, loading: false, canContribute: false, query: '' });
const emit = defineEmits<{ selectGrade: [grade: Grade | null]; openCourse: [course: Course]; search: [query: string]; contribute: [] }>();
const router = useRouter();
const searchText = ref(props.query);
watch(() => props.query, query => { searchText.value = query; });
const grades = [
  { name: '大一' as const, description: '基础课程与学习资料' },
  { name: '大二' as const, description: '专业课程与学习资料' },
  { name: '大三' as const, description: '进阶课程与学习资料' },
];
const visibleCourses = computed(() => props.courses.filter(course => !props.activeGrade || props.query.trim() || course.grade === props.activeGrade));
const isHome = computed(() => !props.activeGrade && !props.query.trim());
/** 军理学习卡片：仅在「大一课程」非搜索态置顶展示，点击进入军理学习模块 */
const showMilitaryCard = computed(() => props.activeGrade === '大一' && !props.query.trim());
function gradeHref(grade: Grade) {
  const spaceId = props.gradeSpaceIds?.[grade];
  return spaceId ? appPath(`/space/${encodeURIComponent(spaceId)}`) : undefined;
}
/** 年级卡片：href 保留真实地址，普通左键点击走路由内跳转，避免整页刷新重新拉一遍数据 */
function openGrade(event: MouseEvent, grade: Grade) {
  const spaceId = props.gradeSpaceIds?.[grade];
  if (!spaceId) { emit('selectGrade', grade); return; }
  interceptAppLink(event, () => router.push({ name: 'space', params: { spaceId } }));
}
/** 悬停 / 聚焦即预热目标空间的课程上下文，点击后无需等待“正在确认空间内容” */
function warmGradeIntent(grade: Grade) {
  const spaceId = props.gradeSpaceIds?.[grade];
  if (spaceId) props.warmGrade?.(spaceId);
}
</script>

<template>
  <section class="course-library" :class="{ 'course-library--grade': activeGrade, 'course-library--home': isHome, 'course-library--search': Boolean(query.trim()) }" :aria-busy="loading">
    <div class="course-library__hero">
      <div v-if="activeGrade" class="course-library__breadcrumb"><button type="button" @click="emit('selectGrade', null)">课程资源</button><span>/</span><span>{{ activeGrade }}</span></div>
      <p class="course-library__eyebrow">COURSES &amp; RESOURCES</p>
      <h1>{{ activeGrade ? `${activeGrade}课程` : '课程资料' }}</h1>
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
      <!-- 根空间只渲染年级入口与页脚，不依赖课程列表，因此这里不等数据、也不显示加载提示 -->
      <p v-else-if="loading && !isHome" class="course-library__notice" role="status">正在加载课程资源…</p>
      <div v-if="!activeGrade && !query.trim()" class="course-library__grades" aria-label="年级入口">
        <component :is="gradeHref(grade.name) ? 'a' : 'button'" v-for="grade in grades" :key="grade.name"
          :href="gradeHref(grade.name)" :type="gradeHref(grade.name) ? undefined : 'button'" class="course-library__grade-card"
          @click="openGrade($event, grade.name)" @mouseenter="warmGradeIntent(grade.name)" @focusin="warmGradeIntent(grade.name)">
          <span class="course-library__grade-symbol" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 5h6a3 3 0 0 1 3 3v13a4 4 0 0 0-4-3H4V5Zm9 3a3 3 0 0 1 3-3h5v13h-4a4 4 0 0 0-4 3" /></svg></span>
          <span class="course-library__grade-category">课程与复习资料</span>
          <span class="course-library__grade-name">{{ grade.name }}</span>
          <span class="course-library__grade-description">{{ grade.description }}</span>

          <span class="course-library__grade-link">浏览课程</span>
          <span class="course-library__grade-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 12h15m-7-7 7 7-7 7"/></svg></span>
        </component>
      </div>
      <template v-else>
        <h2 v-if="query.trim()" class="course-library__results-heading">相关课程</h2>
        <RouterLink v-if="showMilitaryCard" class="course-library__military" to="/military">
          <span class="course-library__military-symbol" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 20 6v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z" /><path d="m12 7 1.3 2.8 3.1.4-2.2 2.1.5 3-2.7-1.4-2.7 1.4.5-3-2.2-2.1 3.1-.4L12 7Z" /></svg></span>
          <span class="course-library__military-name">军理学习</span>
          <span class="course-library__military-arrow" aria-hidden="true">→</span>
        </RouterLink>
        <div v-if="visibleCourses.length" class="course-library__courses" aria-label="课程列表">
          <CourseCard v-for="course in visibleCourses" :key="course.id" :course="course" :space-id="gradeSpaceIds?.[course.grade]" :warm="warmCourse ? () => warmCourse!(course) : undefined" @open="emit('openCourse', $event)" />
        </div>
        <p v-if="!visibleCourses.length && !loading && !error" class="course-library__notice">暂无可显示的课程。</p>
      </template>
      <p v-if="isHome" class="course-library__footer">更多共享资料与上传入口，请前往左侧资料广场。</p>
    </div>
  </section>
</template>

<style scoped>
.course-library { min-height: 100%; width: 100%; max-width: 1020px; margin: 0 auto; background: #fff; color: var(--course-topic-ink); font-family: var(--course-topic-font); box-sizing: border-box; }
.course-library__hero { padding: 32px clamp(28px,4vw,68px) 0; }.course-library__eyebrow { margin: 0 0 13px; color: #8495ae; font-size: 10px; font-weight: 500; letter-spacing: 1.1px; }.course-library h1 { font-size: clamp(28px,2.8vw,40px); font-weight: 750; font-style: normal; letter-spacing: -1.3px; line-height: 1.5; margin: 0; color: #23324b; }
.course-library__actions { display: flex; align-items: center; gap: 12px; }.course-library__search { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 4px 6px 4px 12px; background: #fff; border: 1px solid var(--course-topic-line); border-radius: 6px; height: 40px; box-sizing: border-box; }.course-library__search svg { width: 15px; height: 15px; flex: none; color: #94a0b1; }.course-library__search input { border: 0; background: none; outline: none; color: var(--course-topic-ink); font: inherit; font-size: 12px; flex: 1; min-width: 0; }.course-library__search input::placeholder { color: #a2acba; }.course-library__search:focus-within { outline: 2px solid #789de9; outline-offset: 2px; }.course-library__search button { border: 0; background: #f1f5fc; color: var(--course-topic-blue); padding: 6px 12px; border-radius: 4px; font: inherit; font-size: 11px; cursor: pointer; }
.course-library__contribute { display: flex; align-items: center; gap: 7px; padding: 9px 14px; border: 0; border-radius: 5px; color: #fff; background: var(--course-topic-blue); font: inherit; font-size: 12px; cursor: pointer; }.course-library__contribute svg { width: 17px; height: 17px; }.course-library__status { min-height: 20px; padding-top: 10px; }.course-library__status p { margin: 0; color: var(--course-topic-muted); font-size: 12px; line-height: 1.8; }
.course-library__body { padding: 12px clamp(28px,4vw,68px) 65px; }.course-library__grades { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 12px; border-top: 1px solid var(--course-topic-line); padding-top: 28px; }.course-library__grade-card { position: relative; display: flex; flex-direction: column; align-items: flex-start; padding: 20px; min-height: 172px; box-sizing: border-box; border: 1px solid #e4eaf3; border-radius: 7px; background: #f8faff; color: #465f82; text-decoration: none; text-align: left; font: inherit; cursor: pointer; transition: border-color .15s,background .15s; }.course-library__grade-category { color: #a2adbd; font-size: 10px; }.course-library__grade-name { margin-top: 12px; font-size: 21px; font-weight: 680; line-height: 1.6; letter-spacing: -.6px; }.course-library__grade-description { margin-top: 5px; color: #8291a7; font-size: 12px; line-height: 1.9; }.course-library__grade-link { margin-top: 20px; color: #6c87b0; font-size: 11px; }.course-library__grade-arrow { position: absolute; right: 20px; bottom: 20px; color: #a7b7cf; }.course-library__grade-arrow svg { width: 15px; height: 15px; }.course-library__grade-card:hover { border-color: #b8ccef; background: #eef4ff; }.course-library__footer { margin: 22px 0 0; color: #a3b0c3; font-size: 10px; line-height: 1.9; }
.course-library__breadcrumb { display: flex; align-items: center; gap: 10px; margin-bottom: 18px; color: #96a0ae; font-size: 12px; }.course-library__breadcrumb button { padding: 0; background: none; border: 0; color: #5f6e85; font: inherit; cursor: pointer; }.course-library__grade .course-library__body { padding-top: 26px; }.course-library__courses { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 12px; }.course-library__results-heading { margin: 0 0 20px; font-size: 21px; font-weight: 680; color: #2e3e56; }.course-library__notice { color: #8390a4; font-size: 13px; line-height: 2; padding: 16px 0; }.course-library :focus-visible { outline: 2px solid #789de9; outline-offset: 4px; }
/* 搜索结果页只有课程卡片 + 后续的「相关资料」，min-height:100% 会把自身撑满宿主容器，在读屏顺序上把「相关资料」推到视口外很远；搜索态收紧为内容高度。 */
.course-library--search { min-height: 0; }
@media(max-width:1200px) { .course-library__hero { padding: 28px 28px 0; }.course-library__body { padding: 12px 28px 65px; }.course-library__grade-card { padding: 17px; }.course-library__grade-arrow { right: 17px; bottom: 20px; }.course-library__courses { grid-template-columns: repeat(2,minmax(0,1fr)); } }
@media(max-width:650px) { .course-library__hero { padding: 24px 23px 0; }.course-library h1 { font-size: 27px; letter-spacing: -.7px; }.course-library__body { padding: 12px 23px 65px; }.course-library__grades,.course-library__courses { grid-template-columns: 1fr; }.course-library__grade-card { min-height: 144px; }.course-library__grade-name { font-size: 20px; }.course-library__grade-description { font-size: 12px; }.course-library__grade-link { margin-top: 14px; }.course-library__search input { font-size: 12px; }.course-library__search { gap: 8px; } }
@media(prefers-reduced-motion:reduce) { .course-library__grade-card { transition: none; } }
/* Directory layout follows the research portal. */
.course-library { max-width: 1080px; }
.course-library__hero { padding: 48px clamp(24px,5vw,68px) 0; }
.course-library__body { padding: 12px clamp(24px,5vw,68px) 64px; }
.course-library__eyebrow { margin: 0; color: #8399ba; font-size: 10px; letter-spacing: .15em; }
.course-library h1 { margin: 12px 0 0; font-size: 32px; line-height: 1.5; letter-spacing: -.03em; color: var(--course-topic-ink); }
.course-library__actions { margin-bottom: 26px; }
.course-library__search { flex: 0 1 410px; height: 42px; border-color: #e0e7f1; border-radius: 9px; }
.course-library__courses { grid-template-columns: minmax(0,1fr); }
.course-library__grades { grid-template-columns: minmax(0,1fr); padding-top: 0; border-top: 0; gap: 12px; }
.course-library__grade-card { display: grid; grid-template-columns: 48px minmax(0,1fr) 18px; column-gap: 18px; min-height: 116px; padding: 22px; border: 1px solid #e2e9f2; border-radius: 12px; background: #fff; }
.course-library__grade-card:hover { background: #fff; border-color: #9eb9e0; box-shadow: 0 5px 18px rgb(47 77 119 / 6%); }
.course-library__grade-symbol { display: grid; place-items: center; grid-row: 1/4; align-self: center; width: 48px; height: 48px; border-radius: 11px; background: #edf3fd; color: var(--course-topic-blue); }
.course-library__grade-symbol svg { width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.course-library__grade-category { grid-column: 2; font-size: 10px; color: #91a0b4; }
.course-library__grade-name { grid-column: 2; font-size: 16px; font-weight: 650; margin-top: 4px; color: #314563; }
.course-library__grade-description { grid-column: 2; margin-top: 4px; font-size: 12px; color: #73839a; line-height: 1.75; }
.course-library__grade-link { display: none; }
.course-library__grade-arrow { position: static; grid-column: 3; grid-row: 1/4; align-self: center; color: #7e9dc8; }
/* 军理学习卡片：形态与课程卡（CourseCard）一致，置顶于「大一课程」列表 */
.course-library__military { display: flex; align-items: center; gap: 18px; box-sizing: border-box; min-width: 0; margin-bottom: 12px; padding: 22px; border: 1px solid #e2e9f2; border-radius: 12px; background: #fff; text-decoration: none; transition: border-color .15s, box-shadow .15s; }
.course-library__military:hover { border-color: #9eb9e0; box-shadow: 0 5px 18px rgb(47 77 119 / 6%); }
.course-library__military-symbol { display: grid; place-items: center; flex: 0 0 48px; height: 48px; border-radius: 11px; color: var(--course-topic-blue); background: #edf3fd; }
.course-library__military-symbol svg { width: 24px; height: 24px; }
.course-library__military-name { flex: 1; min-width: 0; color: #314563; font-size: 16px; line-height: 1.5; }
.course-library__military-arrow { color: #7e9dc8; font-size: 20px; }
@media(max-width:680px) { .course-library__hero { padding: 26px 18px 0; } .course-library__body { padding: 12px 18px 40px; } .course-library h1 { font-size: 27px; } .course-library__grade-card { padding: 16px 13px; gap: 0 12px; grid-template-columns: 38px minmax(0,1fr); } .course-library__grade-symbol { width: 38px; height: 38px; } .course-library__grade-symbol svg { width: 20px; height: 20px; } .course-library__grade-name { font-size: 14px; } .course-library__grade-arrow { display: none; } .course-library__military { padding: 16px 13px; gap: 12px; } .course-library__military-symbol { flex-basis: 38px; height: 38px; } .course-library__military-symbol svg { width: 20px; height: 20px; } .course-library__military-name { font-size: 14px; } .course-library__military-arrow { display: none; } }
@media(prefers-reduced-motion:reduce) { .course-library__grade-card { transition: none; } }
</style>

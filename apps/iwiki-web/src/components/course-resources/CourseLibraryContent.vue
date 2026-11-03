<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Course, Grade, CourseCategory } from '@/types/course-resources';
import CourseCard from './CourseCard.vue';
import TopicDirectory, { type TopicDirectoryItem } from '@/components/TopicDirectory.vue';

const props = withDefaults(defineProps<{
  courses: Course[]; savedCourseIds?:string[]; activeGrade?: Grade | null; gradeSpaceIds?: Partial<Record<Grade, string>>;
  loading?: boolean; error?: string | null; notice?: string | null; canContribute?: boolean; query?: string;
  /** 预热目标空间的课程上下文（由容器注入，避免卡片组件直接依赖数据层） */
  warmGrade?: (spaceId: string) => void;
  /** 预热某门课程的文档页上下文（悬停课程卡时触发） */
  warmCourse?: (course: Course) => void;
}>(), { activeGrade: null, loading: false, canContribute: false, query: '' });
const emit = defineEmits<{ selectGrade: [grade: Grade | null]; openCourse: [course: Course]; search: [query: string]; contribute: [] }>();
const searchText = ref(props.query);
const category=ref<CourseCategory|''>('');
const saved=computed(()=>props.courses.filter(c=>props.savedCourseIds?.includes(c.id)));
const recent=computed(()=>props.courses.filter(c=>c.updatedAt).sort((a,b)=>(b.updatedAt??'').localeCompare(a.updatedAt??'')).slice(0,4));
const recommended=computed(()=>[...props.courses].sort((a,b)=>(b.resourceCount??0)-(a.resourceCount??0)).slice(0,4));
watch(() => props.query, query => { searchText.value = query; });
const grades = [
  { name: '大一' as const, description: '基础课程与学习资料' },
  { name: '大二' as const, description: '专业课程与学习资料' },
  { name: '大三' as const, description: '进阶课程与学习资料' },
  { name: '大四' as const, description: '高年级课程与学习资料' },
];
const visibleCourses = computed(() => props.courses.filter(course => (!props.activeGrade || props.query.trim() || course.grade === props.activeGrade)&&(!category.value||(course.category??'其他')===category.value)));
const isHome = computed(() => !props.activeGrade && !props.query.trim());
/** 年级入口与全站专题目录同一组件：RouterLink 保留真实地址（可新开标签），悬停预热课程上下文 */
const gradeItems = computed<TopicDirectoryItem[]>(() =>
  grades.map((grade) => {
    const spaceId = props.gradeSpaceIds?.[grade.name];
    return {
      key: grade.name,
      title: grade.name,
      label: '课程与复习资料',
      description: grade.description,
      icon: { paths: ['M4 5h6a3 3 0 0 1 3 3v13a4 4 0 0 0-4-3H4V5Zm9 3a3 3 0 0 1 3-3h5v13h-4a4 4 0 0 0-4 3'] },
      to: spaceId ? { name: 'space', params: { spaceId } } : undefined,
      onSelect: spaceId ? undefined : () => emit('selectGrade', grade.name),
      warm: () => warmGradeIntent(grade.name),
    };
  })
);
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
      <h1>{{ activeGrade ? `${activeGrade}课程` : '课程资料' }}</h1>
      <p class="course-library__subtitle">{{ activeGrade ? `探索${activeGrade}课程资源，获取课件、真题与更多学习资料` : '按年级浏览课程，查找课件、真题与复习资料。' }}</p>
      <div class="course-library__actions">
        <form class="course-library__search" role="search" @submit.prevent="emit('search', searchText.trim())">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
          <input v-model="searchText" type="search" aria-label="搜索课程、教师或资料" placeholder="搜索课程名称、教师姓名或文件标题…" />
          <button type="submit">搜索</button>
        </form>
        <button v-if="canContribute" type="button" class="course-library__contribute" @click="emit('contribute')"><svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 25H8a6 6 0 0 1-1-12 10 10 0 0 1 19 0 6 6 0 0 1-2 12h-2M16 26V14m-5 5 5-5 5 5"/></svg>上传资料</button>
      </div>
      <div v-if="isHome" class="course-library__status"><p v-if="notice" role="status">{{ notice }}</p></div>
    </div>
    <div class="course-library__body">
      <p v-if="notice && !isHome" class="course-library__notice" role="status">{{ notice }}</p>
      <p v-if="error" class="course-library__notice" role="alert">{{ error }}</p>
      <!-- 根空间只渲染年级入口与页脚，不依赖课程列表，因此这里不等数据、也不显示加载提示 -->
      <p v-else-if="loading && !isHome" class="course-library__notice" role="status">正在加载课程资源…</p>
      <!-- 年级入口：与成长板块专题目录同一组件（全站统一内容形态） -->
      <TopicDirectory v-if="!activeGrade && !query.trim()" :items="gradeItems" aria-label="年级入口" />
      <div v-if="isHome" class="course-home-sections">
        <section v-for="section in [{title:'我的课程',items:saved},{title:'最近更新',items:recent},{title:'课程推荐',items:recommended}]" :key="section.title"><h2>{{section.title}}</h2><div v-if="section.items.length" class="course-library__courses"><CourseCard v-for="course in section.items" :key="course.id" :course="course" :space-id="gradeSpaceIds?.[course.grade]" @open="emit('openCourse',$event)"/></div><p v-else class="course-library__notice">{{section.title==='我的课程'?'在侧边栏“我的”中添加常用课程，方便下次继续学习。':'暂无课程资料。'}}</p></section>
      </div>
      <template v-if="!isHome">
        <div class="course-category" aria-label="课程类别"><button v-for="c in ['', '专必','专选','公必','其他']" :key="c" :aria-pressed="category===c" @click="category=c as CourseCategory|''">{{c||'全部课程'}}</button></div>
        <h2 v-if="query.trim()" class="course-library__results-heading">相关课程</h2>
        <!-- 军理学习卡片：仅「大一课程」非搜索态置顶展示，形态与年级入口（TopicDirectory 卡）一致 -->
        <RouterLink v-if="activeGrade === '大一' && !query.trim()" class="course-library__military" to="/military">
          <span class="course-library__military-symbol" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 20 6v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z" /><path d="m12 7 1.3 2.8 3.1.4-2.2 2.1.5 3-2.7-1.4-2.7 1.4.5-3-2.2-2.1 3.1-.4L12 7Z" /></svg></span>
          <span class="course-library__military-name">军理学习</span>
          <span class="course-library__military-arrow" aria-hidden="true">→</span>
        </RouterLink>
        <div v-if="visibleCourses.length" class="course-library__courses" aria-label="课程列表">
          <CourseCard v-for="course in visibleCourses" :key="course.id" :course="course" :space-id="gradeSpaceIds?.[course.grade]" :warm="warmCourse ? () => warmCourse!(course) : undefined" @open="emit('openCourse', $event)" />
        </div>
        <p v-else-if="!loading && !error" class="course-library__notice">暂无可显示的课程。</p>
      </template>
      <p v-if="isHome" class="course-library__footer">更多共享资料可前往左侧资料广场浏览；个人操作与权限申请在“我的”中。</p>
    </div>
  </section>
</template>

<style scoped>
.course-library { min-height: 100%; width: 100%; max-width: 1020px; margin: 0 auto; background: #fff; color: var(--course-topic-ink); font-family: var(--course-topic-font); box-sizing: border-box; }
.course-library__hero { padding: 32px clamp(28px,4vw,68px) 0; }.course-library h1 { font-size: 24px; font-weight: 600; font-style: normal; letter-spacing: -0.02em; line-height: 1.4; margin: 0; color: var(--iwiki-fg, #1f2329); }.course-library__subtitle { margin: 8px 0 20px; font-size: 13px; line-height: 1.7; color: var(--iwiki-muted-fg, #8f959e); }
.course-library__actions { display: flex; align-items: center; gap: 12px; }.course-library__search { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 4px 6px 4px 12px; background: #fff; border: 1px solid var(--course-topic-line); border-radius: 6px; height: 40px; box-sizing: border-box; }.course-library__search svg { width: 15px; height: 15px; flex: none; color: #94a0b1; }.course-library__search input { border: 0; background: none; outline: none; color: var(--course-topic-ink); font: inherit; font-size: 12px; flex: 1; min-width: 0; }.course-library__search input::placeholder { color: #a2acba; }.course-library__search:focus-within { outline: 2px solid #789de9; outline-offset: 2px; }.course-library__search button { border: 0; background: #f1f5fc; color: var(--course-topic-blue); padding: 6px 12px; border-radius: 4px; font: inherit; font-size: 11px; cursor: pointer; }
.course-library__contribute { display: flex; align-items: center; gap: 7px; padding: 9px 14px; border: 0; border-radius: 5px; color: #fff; background: var(--course-topic-blue); font: inherit; font-size: 12px; cursor: pointer; }.course-library__contribute svg { width: 17px; height: 17px; }.course-library__status { min-height: 20px; padding-top: 10px; }.course-library__status p { margin: 0; color: var(--course-topic-muted); font-size: 12px; line-height: 1.8; }
.course-library__body { padding: 12px clamp(28px,4vw,68px) 65px; }.course-library__footer { margin: 22px 0 0; color: var(--iwiki-muted-fg); font-size: 12px; line-height: 1.7; }
.course-library__breadcrumb { display: flex; align-items: center; gap: 10px; margin-bottom: 18px; color: #96a0ae; font-size: 12px; }.course-library__breadcrumb button { padding: 0; background: none; border: 0; color: #5f6e85; font: inherit; cursor: pointer; }.course-library__grade .course-library__body { padding-top: 26px; }.course-library__courses { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 12px; }.course-library__results-heading { margin: 0 0 20px; font-size: 21px; font-weight: 680; color: #2e3e56; }.course-library__notice { color: #8390a4; font-size: 13px; line-height: 2; padding: 16px 0; }.course-library :focus-visible { outline: 2px solid #789de9; outline-offset: 4px; }
/* 搜索结果页只有课程卡片 + 后续的「相关资料」，min-height:100% 会把自身撑满宿主容器，在读屏顺序上把「相关资料」推到视口外很远；搜索态收紧为内容高度。 */
.course-library--search { min-height: 0; }
@media(max-width:1200px) { .course-library__hero { padding: 28px 28px 0; }.course-library__body { padding: 12px 28px 65px; }.course-library__courses { grid-template-columns: repeat(2,minmax(0,1fr)); } }
@media(max-width:650px) { .course-library__hero { padding: 24px 23px 0; }.course-library h1 { font-size: 24px; letter-spacing: -.02em; }.course-library__subtitle { font-size: 12px; }.course-library__body { padding: 12px 23px 65px; }.course-library__courses { grid-template-columns: 1fr; }.course-library__search input { font-size: 12px; }.course-library__search { gap: 8px; } }

/* Directory layout follows the research portal. */
.course-library { max-width: 1080px; }
.course-library__hero { padding: 48px clamp(24px,5vw,68px) 0; }
.course-library__body { padding: 12px clamp(24px,5vw,68px) 64px; }
.course-library h1 { margin: 0; font-size: 24px; font-weight: 600; line-height: 1.4; letter-spacing: -0.02em; color: var(--iwiki-fg, #1f2329); }
.course-library__subtitle { margin: 0 0 24px; color: var(--iwiki-muted-fg, #8f959e); font-size: 13px; line-height: 1.7; }
.course-library__search { flex: 0 1 410px; height: 40px; border-color: var(--iwiki-border, #dee0e3); border-radius: 6px; }
.course-library__courses { grid-template-columns: minmax(0,1fr); }
@media(max-width:680px) { .course-library__hero { padding: 26px 18px 0; } .course-library__body { padding: 12px 18px 40px; } }


/* 军理学习卡片：形态与年级入口（TopicDirectory 卡）一致 */
.course-library__military { display: flex; align-items: center; gap: 18px; box-sizing: border-box; min-width: 0; margin-bottom: 12px; padding: 22px; border: 1px solid #e2e9f2; border-radius: 12px; background: #fff; color: inherit; text-decoration: none; transition: border-color .15s, box-shadow .15s; }
.course-library__military:hover { border-color: #9eb9e0; box-shadow: 0 5px 18px rgb(47 77 119 / 6%); }
.course-library__military-symbol { display: grid; place-items: center; flex: 0 0 48px; height: 48px; border-radius: 11px; color: var(--course-topic-blue); background: #edf3fd; }
.course-library__military-symbol svg { width: 24px; height: 24px; }
.course-library__military-name { flex: 1; min-width: 0; color: #314563; font-size: 16px; line-height: 1.5; }
.course-library__military-arrow { color: #7e9dc8; font-size: 20px; }
@media(max-width:680px) { .course-library__military { padding: 16px 13px; gap: 12px; } .course-library__military-symbol { flex-basis: 38px; height: 38px; } .course-library__military-symbol svg { width: 20px; height: 20px; } .course-library__military-name { font-size: 14px; } .course-library__military-arrow { display: none; } }
.course-home-sections section{margin-top:30px}.course-home-sections h2{font-size:17px;font-weight:600;color:#314563;margin:0 0 14px}.course-category{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 18px}.course-category button{padding:6px 12px;border:1px solid #dce5f0;background:#fff;border-radius:5px;color:#697d99;font:inherit;font-size:12px;cursor:pointer}.course-category [aria-pressed=true]{color:#3262ae;background:#edf3ff;border-color:#a7c0e6}
</style>

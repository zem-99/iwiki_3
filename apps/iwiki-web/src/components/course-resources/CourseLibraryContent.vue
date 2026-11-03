<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import type { Course, Grade, CourseCategory } from '@/types/course-resources';
import CourseCard from './CourseCard.vue';

const props = withDefaults(defineProps<{
  courses: Course[]; savedCourseIds?: string[]; activeGrade?: Grade | null; gradeSpaceIds?: Partial<Record<Grade, string>>;
  loading?: boolean; error?: string | null; notice?: string | null; canContribute?: boolean; query?: string;
  warmGrade?: (spaceId: string) => void;
  warmCourse?: (course: Course) => void;
}>(), { activeGrade: null, loading: false, canContribute: false, query: '' });
const emit = defineEmits<{ selectGrade: [grade: Grade | null]; openCourse: [course: Course]; search: [query: string]; contribute: [] }>();
const searchText = ref(props.query);
const category = ref<CourseCategory | ''>('');
const browseAll = ref(false);
const saved = computed(() => props.courses.filter(c => props.savedCourseIds?.includes(c.id)).slice(0, 3));
const recent = computed(() => props.courses.filter(c => c.updatedAt).sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')).slice(0, 6));
const recommended = computed(() => [...props.courses].sort((a, b) => (b.resourceCount ?? 0) - (a.resourceCount ?? 0)).slice(0, 5));
const visibleCourses = computed(() => props.courses.filter(c => (!props.activeGrade || props.query.trim() || c.grade === props.activeGrade) && (!category.value || (c.category ?? '其他') === category.value)));
const isHome = computed(() => !props.activeGrade && !props.query.trim());
const categories = [{ value: '专必' as const, label: '专业必修', icon: 'M3 9 12 4l9 5-9 5-9-5Zm4 3v6c3 2 7 2 10 0v-6M21 9v7' }, { value: '专选' as const, label: '专业选修', icon: 'M12 5C9 3 5 3 3 4v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-2-1-6-1-9 1Zm0 0v15' }, { value: '公必' as const, label: '公共必修', icon: 'm3 8 9-5 9 5H3Zm2 3v8m5-8v8m4-8v8m5-8v8M3 21h18' }];
const categoryLabel = computed(() => categories.find(c => c.value === category.value)?.label ?? '全部');
const gradeItems = computed(() => (['大一', '大二', '大三', '大四'] as const).map(grade => ({
  title: grade, to: props.gradeSpaceIds?.[grade] ? { name: 'space', params: { spaceId: props.gradeSpaceIds[grade] } } : undefined,
})));
watch(() => props.query, q => { searchText.value = q; });
watch(() => props.activeGrade, () => { category.value = ''; browseAll.value = false; });
function warmGradeIntent(grade: Grade) { const id = props.gradeSpaceIds?.[grade]; if (id) props.warmGrade?.(id); }
function warmCourseIntent(course: Course) { props.warmCourse?.(course); }
</script>

<template>
  <section class="course-library" :class="{ 'course-library--grade': activeGrade, 'course-library--home': isHome, 'course-library--search': Boolean(query.trim()) }" :aria-busy="loading">
    <div class="course-library__layout">
      <div class="course-library__main">
        <header class="course-library__hero">
          <div v-if="activeGrade" class="course-library__breadcrumb"><button type="button" @click="emit('selectGrade', null)">课程资料</button><span>/</span><span>{{ activeGrade }}</span></div>
          <div class="course-library__hero-copy"><h1>{{ activeGrade ? `${activeGrade}课程` : '课程资料' }}</h1><p class="course-library__subtitle">{{ activeGrade ? `探索${activeGrade}课程，查找课件、真题与复习资料` : '汇聚课程课件、实验指导、复习资料，助力高效学习' }}</p></div>
          <svg v-if="isHome" class="course-library__hero-art" viewBox="0 0 300 125" fill="none" aria-hidden="true">
            <path d="M0 116c32-32 64-24 95-5 32-32 72-32 110-8 30-17 55-18 95-4v26H0Z" fill="#aecbff" opacity=".5"/>
            <rect x="37" y="79" width="89" height="18" rx="6" fill="#3278ff"/><path d="M55 83h72v10H55c-6-1-6-9 0-10Z" fill="#f5f9ff"/>
            <rect x="26" y="98" width="103" height="17" rx="6" fill="#81b0ff"/><path d="M45 102h83v9H45c-6-1-6-8 0-9Z" fill="#f5f9ff"/>
            <path d="m151 29 101-3-15 81H137l14-78Z" fill="#1a62f3"/><path d="m156 34 88-2-12 69h-88l12-67Z" fill="#e9f2ff"/><path d="m163 44 65-1-2 14h-65l2-13Z" fill="#9dc0ff"/><path d="m160 64 24-1-3 27h-25l4-26Z" fill="#c8ddff"/><path d="m192 65 29-1m-31 10h27m-29 10h21" stroke="#9ebff7" stroke-width="5" stroke-linecap="round"/><path d="M133 106h109l14 7c1 3-5 5-11 5H127c-5 0-7-3-4-5l10-7Z" fill="#3f81ff"/>
            <rect x="88" y="28" width="27" height="32" rx="5" fill="white" opacity=".3"/>
          </svg>
        </header>
        <div v-if="isHome && notice" class="course-library__status"><p role="status">{{ notice }}</p></div>
        <div class="course-library__body">
          <p v-if="notice && !isHome" class="course-library__notice" role="status">{{ notice }}</p>
          <p v-if="error" class="course-library__notice" role="alert">{{ error }}</p>
          <section class="course-library__finder" :class="{ 'course-library__panel': isHome }" aria-label="快速查找课程">
            <h2 v-if="isHome" class="course-library__section-title">快速查找课程</h2>
            <div class="course-library__actions">
              <form class="course-library__search" role="search" @submit.prevent="emit('search', searchText.trim())">
                <span class="course-library__search-field"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><input v-model="searchText" type="search" aria-label="搜索课程、教师或资料" placeholder="输入课程名称、教师或资料标题…" /></span>
                <button type="submit">搜索</button>
              </form>
              <button v-if="canContribute" type="button" class="course-library__contribute" @click="emit('contribute')">上传资料</button>
            </div>
            <template v-if="isHome">
              <h3 class="course-library__browse-title"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2 9 10-5 10 5-10 5-10-5Zm5 3v6c3 2 7 2 10 0v-6M22 9v7"/></svg>按年级浏览</h3>
              <div class="course-library__grades" aria-label="年级入口">
                <component :is="item.to ? RouterLink : 'button'" v-for="item in gradeItems" :key="item.title" :to="item.to" :type="item.to ? undefined : 'button'" class="course-grade" :aria-label="`浏览${item.title}课程`" @click="!item.to && emit('selectGrade', item.title)" @mouseenter="warmGradeIntent(item.title)" @focusin="warmGradeIntent(item.title)">
                  <span class="topic-directory__title">{{ item.title }}</span><span class="course-grade__arrow" aria-hidden="true">›</span><svg class="course-grade__books" viewBox="0 0 50 42" aria-hidden="true"><path d="m5 13 20-9 20 9-20 9-20-9Z" fill="#82adff"/><path d="m5 21 20 9 20-9m-40 8 20 9 20-9" fill="none" stroke="#aecaff" stroke-width="4" stroke-linejoin="round"/></svg>
                </component>
              </div>
              <h3 class="course-library__browse-title"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>按课程类型浏览</h3>
              <div class="course-library__types">
                <button v-for="item in categories" :key="item.value" type="button" :class="`course-type course-type--${item.value}`" :aria-pressed="category === item.value" @click="category = item.value; browseAll = true"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="item.icon"/></svg><span>{{ item.label }}</span><span aria-hidden="true">›</span></button>
              </div>
            </template>
          </section>
          <p v-if="loading" class="course-library__notice" role="status">正在加载课程资源…</p>
          <template v-if="isHome && !browseAll && !category">
            <section class="course-library__panel course-library__collection" aria-label="我的课程">
              <div class="course-library__section-head"><h2 class="course-library__section-title">我的课程</h2><button type="button" class="course-library__text-button" @click="browseAll = true">查看全部课程<span aria-hidden="true"> ›</span></button></div>
              <div v-if="saved.length" class="course-library__courses"><CourseCard v-for="course in saved" :key="course.id" :course="course" tile :space-id="gradeSpaceIds?.[course.grade]" :warm="() => warmCourseIntent(course)" @open="emit('openCourse', $event)" /></div>
              <p v-else-if="!loading" class="course-library__empty">还没有添加课程。前往侧栏“我的”，收藏本学期的常用课程。</p>
            </section>
            <section v-if="recent.length" class="course-library__panel course-library__collection"><div class="course-library__section-head"><h2 class="course-library__section-title">最近更新</h2><span class="course-library__caption">继续发现新的学习资料</span></div><div class="course-library__courses"><CourseCard v-for="course in recent" :key="course.id" :course="course" tile :space-id="gradeSpaceIds?.[course.grade]" :warm="() => warmCourseIntent(course)" @open="emit('openCourse', $event)" /></div></section>
          </template>
          <section v-else class="course-library__panel course-library__collection">
            <div class="course-library__section-head"><h2 class="course-library__section-title">{{ query.trim() ? '相关课程' : category ? `${categoryLabel}课程` : '全部课程' }}</h2><button v-if="isHome" type="button" class="course-library__text-button" @click="category = ''; browseAll = true">全部课程</button></div>
            <div v-if="!isHome" class="course-category" aria-label="课程类别"><button v-for="c in ['', '专必', '专选', '公必', '其他']" :key="c" type="button" :aria-pressed="category === c" @click="category = c as CourseCategory | ''">{{ c || '全部课程' }}</button></div>
            <RouterLink v-if="activeGrade === '大一' && !query.trim()" class="course-library__military" to="/military"><span aria-hidden="true">◇</span><span>军理学习</span><span aria-hidden="true">→</span></RouterLink>
            <div v-if="visibleCourses.length" class="course-library__courses" aria-label="课程列表"><CourseCard v-for="course in visibleCourses" :key="course.id" :course="course" tile :space-id="gradeSpaceIds?.[course.grade]" :warm="() => warmCourseIntent(course)" @open="emit('openCourse', $event)" /></div>
            <p v-else-if="!loading && !error" class="course-library__empty">暂无可显示的课程。</p>
          </section>
          <p v-if="isHome" class="course-library__footer">更多共享资料可前往资料广场；上传、权限申请与个人记录在“我的”中。</p>
        </div>
      </div>
      <aside v-if="isHome" class="course-library__recommendations course-library__panel" aria-label="课程推荐">
        <h2><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2c2 6-3 6-1 10 2-1 3-3 3-5 5 4 6 8 3 12-3 4-10 4-13-1-3-5 1-8 3-10-1 4 1 5 2 5-1-5 4-6 3-11Z" fill="currentColor"/></svg>课程推荐</h2>
        <p class="course-library__caption">按资料数量推荐</p>
        <ol v-if="recommended.length"><li v-for="(course, index) in recommended" :key="course.id"><span class="course-library__rank" :class="`course-library__rank--${index + 1}`">{{ index + 1 }}</span><CourseCard :course="course" compact :space-id="gradeSpaceIds?.[course.grade]" :warm="() => warmCourseIntent(course)" @open="emit('openCourse', $event)" /></li></ol>
        <p v-else class="course-library__empty">{{ loading ? '正在加载课程…' : '暂无推荐课程。' }}</p>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.course-library{--course-home-blue:#1556ff;--course-home-ink:#162451;--course-home-muted:#7182a6;--course-home-line:#e9eefb;--course-home-wash:#f5f7ff;box-sizing:border-box;min-height:100%;width:100%;color:var(--course-home-ink);font-family:var(--course-topic-font);background:var(--course-home-wash);padding:24px clamp(16px,2.3vw,32px) 40px}
.course-library__layout{display:grid;grid-template-columns:minmax(0,1fr) 280px;align-items:start;gap:20px;max-width:1320px;margin:0 auto}.course-library__main{min-width:0}.course-library__hero{position:relative;isolation:isolate;display:flex;align-items:center;overflow:hidden;min-height:108px;padding:18px 24px;border-radius:12px;background:linear-gradient(112deg,#e9efff 6%,#dbe7ff 54%,#b6ceff);box-sizing:border-box}.course-library__hero-copy{position:relative;z-index:1;max-width:78%}.course-library h1{margin:0 0 8px;font-size:26px;line-height:1.3;letter-spacing:-.04em;font-weight:750;color:#111c49}.course-library__subtitle{margin:0;font-size:13px;line-height:1.8;color:#344c80}.course-library__hero-art{position:absolute;right:3px;bottom:0;width:42%;max-width:300px;height:100%;opacity:.95}.course-library__status p{margin:12px 0 0;color:#647594;font-size:12px;line-height:1.8}.course-library__body{padding-top:16px}.course-library__panel{box-sizing:border-box;background:#fff;border:1px solid var(--course-home-line);border-radius:12px;box-shadow:0 2px 6px #244ca003}.course-library__finder{padding:16px 18px 18px}.course-library__section-title{display:flex;align-items:center;gap:8px;margin:0;font-size:16px;font-weight:700;line-height:1.5;color:var(--course-home-ink)}.course-library__section-title:before{content:'';height:16px;width:3px;border-radius:2px;background:var(--course-home-blue);flex:none}.course-library__actions{display:flex;align-items:center;gap:10px;margin-top:14px}.course-library__search{display:flex;gap:10px;flex:1;min-width:0}.course-library__search-field{display:flex;align-items:center;gap:9px;flex:1;min-width:0;height:40px;box-sizing:border-box;padding:0 12px;background:#fbfcff;border:1px solid #d8e2ff;border-radius:7px}.course-library__search svg{width:17px;height:17px;flex:none;color:#4d6395}.course-library__search input{min-width:0;width:100%;border:0;outline:none;background:transparent;color:var(--course-home-ink);font:inherit;font-size:12px}.course-library__search input::placeholder{color:#7788ac}.course-library__search-field:focus-within{outline:2px solid #739aff;outline-offset:2px}.course-library__search button,.course-library__contribute{height:40px;flex:none;border:0;border-radius:7px;padding:0 22px;color:#fff;background:var(--course-home-blue);font:inherit;font-size:13px;cursor:pointer}.course-library__browse-title{display:flex;gap:10px;align-items:center;margin:16px 0 10px;font-size:13px;font-weight:650}.course-library__browse-title svg{width:20px;height:20px;fill:none;stroke:var(--course-home-blue);stroke-width:1.7;stroke-linejoin:round;stroke-linecap:round}.course-library__grades{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-left:30px}.course-grade{position:relative;min-width:0;display:flex;align-items:center;gap:12px;padding:9px 13px;border:1px solid transparent;border-radius:8px;background:linear-gradient(105deg,#eeefff,#edf3ff);font:inherit;font-size:14px;font-weight:650;color:#243768;text-decoration:none;text-align:left;cursor:pointer}.course-grade:hover{border-color:#b7cbff;background:#e6edff}.course-grade__arrow{font-size:20px;font-weight:400}.course-grade__books{position:absolute;right:7px;width:42px;height:34px}.course-library__types{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-left:30px}.course-type{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;min-height:46px;border:1px solid transparent;border-radius:8px;background:#eaf0ff;color:#243e7b;font:inherit;font-size:13px;font-weight:650;padding:8px 15px;cursor:pointer}.course-type svg{width:25px;height:25px;fill:none;stroke:#3972ff;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}.course-type--专选{background:#f0ecff}.course-type--专选 svg{stroke:#8970ef}.course-type--公必{background:#e6f8ef}.course-type--公必 svg{stroke:#20b478}.course-type[aria-pressed=true]{border-color:var(--course-home-blue);box-shadow:0 0 0 1px var(--course-home-blue)}.course-library__collection{padding:18px 20px 20px;margin-top:16px}.course-library__section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:15px}.course-library__text-button{border:0;padding:4px 0;background:transparent;color:var(--course-home-blue);font:inherit;font-size:12px;cursor:pointer}.course-library__courses{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}.course-library__caption{color:var(--course-home-muted);font-size:11px;line-height:1.7}.course-library__empty,.course-library__notice{margin:0;padding:18px 0;color:var(--course-home-muted);font-size:13px;line-height:1.9}.course-library__notice[role=alert]{color:#b34444}.course-library__footer{margin:18px 3px 0;color:var(--course-home-muted);font-size:11px;line-height:1.8}.course-library__recommendations{padding:19px 18px}.course-library__recommendations h2{display:flex;align-items:center;gap:7px;margin:0;font-size:16px;font-weight:700}.course-library__recommendations h2 svg{width:20px;height:20px;color:#ff4f63}.course-library__recommendations>p{margin:7px 0 0 27px}.course-library__recommendations ol{list-style:none;margin:18px 0 0;padding:0}.course-library__recommendations li{display:flex;align-items:flex-start;gap:10px;margin-top:18px}.course-library__recommendations li:first-child{margin-top:0}.course-library__rank{display:grid;place-items:center;flex:0 0 21px;height:21px;border-radius:5px;background:#edf1fc;color:#6a7da9;font-size:12px;font-weight:700}.course-library__rank--1{background:#ff4960;color:#fff}.course-library__rank--2{background:#ff972e;color:#fff}.course-library__rank--3{background:#ffc44a;color:#fff}.course-library__breadcrumb{display:flex;align-items:center;gap:9px;margin:0 20px 0 0;color:#7185b1;font-size:12px}.course-library__breadcrumb button{padding:0;border:0;background:none;color:#4260a1;font:inherit;cursor:pointer}.course-category{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 18px}.course-category button{border:1px solid #e0e7f7;background:#fff;border-radius:6px;padding:7px 12px;font:inherit;font-size:12px;color:#6479a2;cursor:pointer}.course-category [aria-pressed=true]{color:var(--course-home-blue);background:#edf2ff;border-color:#adc4ff}.course-library__military{display:flex;align-items:center;gap:12px;padding:14px 16px;margin-bottom:16px;border:1px solid #dce6fb;border-radius:8px;background:#f3f7ff;color:#3461af;text-decoration:none;font-size:14px}.course-library__military span:last-child{margin-left:auto}.course-library :focus-visible{outline:2px solid #739aff;outline-offset:3px}.course-library--grade .course-library__layout,.course-library--search .course-library__layout{grid-template-columns:minmax(0,1fr);max-width:1040px}.course-library--search{min-height:0}.course-library--grade .course-library__hero{flex-wrap:wrap;gap:14px}.course-library--grade .course-library__breadcrumb{flex-basis:100%}.course-library--search .course-library__finder,.course-library--grade .course-library__finder{padding:0}.course-library--search .course-library__actions,.course-library--grade .course-library__actions{margin-top:0}
@media(min-width:1500px){.course-library__layout{grid-template-columns:minmax(0,1fr) 300px;gap:24px}}
@media(max-width:1200px){.course-library__layout{grid-template-columns:minmax(0,1fr) 240px;gap:16px}.course-library__hero{padding:20px;min-height:118px}.course-library__grades,.course-library__types{margin-left:0;gap:9px}.course-grade__books{width:30px;right:4px}.course-grade{padding-left:10px;gap:6px}.course-type{padding:8px 10px}.course-library__courses{gap:10px}.course-library__finder,.course-library__collection{padding:16px}.course-library__hero-art{opacity:.7}.course-library__subtitle{max-width:83%}}
@media(max-width:1050px){.course-library__layout{grid-template-columns:minmax(0,1fr)}.course-library__recommendations{display:block}.course-library__recommendations ol{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}.course-library__recommendations li{margin-top:0}.course-library__hero-art{width:38%;opacity:.9}.course-library__subtitle{max-width:none}}
@media(max-width:600px){.course-library{padding:14px 12px 28px}.course-library__hero{min-height:116px;padding:18px}.course-library h1{font-size:25px}.course-library__subtitle{font-size:11px;max-width:88%}.course-library__hero-copy{max-width:83%}.course-library__hero-art{width:40%;opacity:.45;right:-20px}.course-library__finder,.course-library__collection{padding:15px 12px}.course-library__section-title{font-size:15px}.course-library__grades{grid-template-columns:repeat(2,minmax(0,1fr))}.course-grade{min-height:44px;padding:6px 12px}.course-grade__books{width:40px;right:10px}.course-library__types{gap:6px}.course-type{flex-wrap:wrap;justify-content:center;font-size:12px;padding:10px 5px}.course-type svg{width:22px;height:22px}.course-type>span:last-child{display:none}.course-library__search-field,.course-library__search button,.course-library__contribute{height:44px}.course-library__search button{padding:0 17px}.course-library__search{gap:8px}.course-library__courses{grid-template-columns:repeat(2,minmax(0,1fr))}.course-library__collection .course-library__caption{display:none}.course-library__recommendations ol{grid-template-columns:minmax(0,1fr)}.course-library__section-head{gap:7px}.course-library__text-button{font-size:11px}.course-library__browse-title{margin-top:18px}}
@media(prefers-reduced-motion:reduce){.course-library *{scroll-behavior:auto;transition:none}}
</style>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import CourseBrand from './CourseBrand.vue';

/**
 * `warm` 由宿主层注入（对标 useCourseNavigationContext 的依赖注入风格）：
 * 侧栏只负责汇报「用户正在靠近哪个入口」，预取要用哪个 client、怎么串联，
 * 属于数据层的事。这样本组件保持零数据依赖，纯渲染的单元测试不必编译 api/UI。
 */
const props = defineProps<{ rootSpaceId?: string; open?: boolean; warm?: (target: 'courses' | 'plaza') => void }>();
const route = useRoute();
const plazaActive = computed(() => route.name === 'space' && route.params.spaceId === props.rootSpaceId && route.query.view === 'plaza');
defineEmits<{ close: [] }>();

/** 悬停/聚焦即预热目标页；重复触发是幂等的（两级都做了请求合并）。 */
function warm(target: 'courses' | 'plaza') { props.warm?.(target); }
</script>

<template>
  <aside id="course-navigation" class="course-navigation" :class="{ 'course-navigation--open': open }" @keydown.esc="$emit('close')">
    <div class="course-navigation__brand">
      <CourseBrand :root-space-id="rootSpaceId" />
      <button type="button" class="course-navigation__close" aria-label="关闭课程导航" @click="$emit('close')">×</button>
    </div>
    <div class="course-navigation__space"><span class="course-navigation__space-icon" aria-hidden="true">▤</span><div><strong>课程教学资源库</strong><small>课程与共享资料</small></div></div>
    <nav class="course-navigation__items" aria-label="课程资源导航">
      <RouterLink :to="{ name: 'space', params: { spaceId: rootSpaceId } }" class="course-navigation__item" :class="{ 'course-navigation__item--active': !plazaActive }" :aria-current="!plazaActive ? 'page' : undefined" aria-current-value="false" @click="$emit('close')" @mouseenter="warm('courses')" @focusin="warm('courses')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5C9 2 5 2 2 3v17c4-1 7 0 10 2 3-2 6-3 10-2V3c-3-1-7-1-10 2Zm0 0v17" /></svg>
        <span class="course-navigation__label">课程资料</span>
      </RouterLink>
      <RouterLink :to="{ name: 'space', params: { spaceId: rootSpaceId }, query: { view: 'plaza' } }" class="course-navigation__item" :class="{ 'course-navigation__item--active': plazaActive }" :aria-current="plazaActive ? 'page' : undefined" aria-current-value="false" @click="$emit('close')" @mouseenter="warm('plaza')" @focusin="warm('plaza')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
        <span class="course-navigation__label">资料广场</span>
      </RouterLink>
    </nav>
  </aside>
</template>

<style scoped>
.course-navigation { display: flex; flex-direction: column; flex: none; width: 224px; height: 100vh; height: 100dvh; position: sticky; top: 0; align-self: flex-start; box-sizing: border-box; background: #fafbfd; border-right: 1px solid var(--course-topic-line); z-index: 41; font-family: var(--course-topic-font); }
.course-navigation__brand { display: flex; align-items: center; flex: none; height: 62px; padding: 0 25px; box-sizing: border-box; border-bottom: 1px solid var(--course-topic-line); background: #fff; }
.course-navigation__space { display: flex; align-items: center; gap: 12px; padding: 27px 25px 22px; }.course-navigation__space-icon { display: grid; place-items: center; width: 33px; height: 33px; flex: none; border: 1px solid #e2e9f6; border-radius: 8px; background: #eff4ff; color: #5679bc; font-size: 17px; }.course-navigation__space strong { display: block; color: var(--course-topic-ink); font-size: 13px; font-weight: 650; }.course-navigation__space small { display: block; color: #9ca6b4; font-size: 10px; margin-top: 5px; }
.course-navigation__items { display: flex; flex-direction: column; gap: 5px; padding: 0 17px 24px; }.course-navigation__item { display: flex; align-items: center; gap: 10px; min-height: 42px; box-sizing: border-box; padding: 11px 10px; color: #6c7d94; border-radius: 6px; text-decoration: none; font-size: 12px; font-weight: 500; line-height: 1.6; }.course-navigation__item svg { width: 15px; height: 15px; flex: none; }.course-navigation__item:hover { background: #edf2fa; }.course-navigation__item--active,.course-navigation__item--active:hover { color: var(--course-topic-blue); background: var(--course-topic-soft); font-weight: 550; }.course-navigation__label { white-space: nowrap; }.course-navigation__close { display: none; }
.course-navigation a:focus-visible,.course-navigation button:focus-visible { outline: 2px solid #789de9; outline-offset: 4px; }
@media(max-width:900px) { .course-navigation { display: none; position: fixed; inset: 0 auto 0 0; width: min(224px,85vw); overflow-y: auto; z-index: 50; box-shadow: 10px 0 35px #243b5917; }.course-navigation--open { display: flex; }.course-navigation__brand { padding: 0 17px; height: 53px; }.course-navigation__close { display: block; margin-left: auto; padding: 4px 6px; border: 0; background: none; color: var(--course-topic-muted); font-size: 24px; cursor: pointer; } }
</style>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';

/**
 * `warm` 由宿主层注入（对标 useCourseNavigationContext 的依赖注入风格）：
 * 侧栏只负责汇报「用户正在靠近哪个入口」，预取要用哪个 client、怎么串联，
 * 属于数据层的事。这样本组件保持零数据依赖，纯渲染的单元测试不必编译 api/UI。
 */
const props = defineProps<{ rootSpaceId?: string; open?: boolean; warm?: (target: 'courses' | 'plaza') => void }>();
const route = useRoute();
const mineActive=computed(()=>route.name==='space'&&route.params.spaceId===props.rootSpaceId&&route.query.view==='mine');
const plazaActive = computed(() => route.name === 'space' && route.params.spaceId === props.rootSpaceId && route.query.view === 'plaza');
defineEmits<{ close: [] }>();

/** 悬停/聚焦即预热目标页；重复触发是幂等的（两级都做了请求合并）。 */
function warm(target: 'courses' | 'plaza') { props.warm?.(target); }
</script>

<template>
  <aside id="course-navigation" class="course-navigation topic-navigation" :class="{ 'course-navigation--open': open, 'is-open': open }" @keydown.esc="$emit('close')">
    <button type="button" class="topic-navigation__close" aria-label="关闭课程导航" @click="$emit('close')">×</button>
    <div class="topic-navigation__heading"><span class="topic-navigation__icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 3h16v18H4zM8 7h8M8 11h8M8 15h6" /></svg></span><div><strong>课程教学资源库</strong><small>课程与共享资料</small></div></div>
    <nav class="course-navigation__items" aria-label="课程资源导航">
      <RouterLink :to="{ name: 'space', params: { spaceId: rootSpaceId } }" class="course-navigation__item" :class="{ 'course-navigation__item--active': !plazaActive && !mineActive }" :aria-current="!plazaActive && !mineActive ? 'page' : undefined" aria-current-value="false" @click="$emit('close')" @mouseenter="warm('courses')" @focusin="warm('courses')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5C9 2 5 2 2 3v17c4-1 7 0 10 2 3-2 6-3 10-2V3c-3-1-7-1-10 2Zm0 0v17" /></svg>
        <span class="course-navigation__label">课程资料</span>
      </RouterLink>
      <RouterLink :to="{ name: 'space', params: { spaceId: rootSpaceId }, query: { view: 'plaza' } }" class="course-navigation__item" :class="{ 'course-navigation__item--active': plazaActive }" :aria-current="plazaActive ? 'page' : undefined" aria-current-value="false" @click="$emit('close')" @mouseenter="warm('plaza')" @focusin="warm('plaza')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
        <span class="course-navigation__label">资料广场</span>
      </RouterLink>
      <RouterLink :to="{name:'space',params:{spaceId:rootSpaceId},query:{view:'mine'}}" class="course-navigation__item" :class="{'course-navigation__item--active':mineActive}" :aria-current="mineActive?'page':undefined" @click="$emit('close')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 22v-3a8 8 0 0 1 16 0v3"/></svg><span class="course-navigation__label">我的</span>
      </RouterLink>
    </nav>
  </aside>
</template>

<style scoped>
.course-navigation__label { white-space: nowrap; }

.course-navigation.topic-navigation{flex-basis:156px;width:156px;padding:18px 10px;background:#f4f7ff;border-right-color:#e7edfc}.course-navigation .topic-navigation__heading{display:none}.course-navigation.topic-navigation nav>a{position:relative;gap:10px;padding:11px 13px;color:#566789;font-size:13px;border-radius:7px}.course-navigation.topic-navigation nav>a[aria-current=page]{color:#1556ff;background:#e4ecff;font-weight:650}.course-navigation.topic-navigation nav>a[aria-current=page]:before{content:'';position:absolute;left:-5px;top:9px;bottom:9px;width:3px;border-radius:2px;background:#1556ff}.course-navigation.topic-navigation nav>a:hover{background:#eaf0ff}
@media(max-width:900px){.course-navigation.topic-navigation{width:min(260px,85vw);padding-top:48px}.course-navigation .topic-navigation__heading{display:flex;padding:10px 8px 22px}}
</style>

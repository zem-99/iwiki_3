<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';

const props = defineProps<{ rootSpaceId?: string; open?: boolean }>();
const route = useRoute();
const plazaActive = computed(() => route.name === 'space' && route.params.spaceId === props.rootSpaceId && route.query.view === 'plaza');
defineEmits<{ close: [] }>();
</script>

<template>
  <aside id="course-navigation" class="course-navigation" :class="{ 'course-navigation--open': open }" @keydown.esc="$emit('close')">
    <div class="course-navigation__brand">
      <div class="course-navigation__heading"><span>课程教学资源库</span><small>课程与共享资料</small></div>
      <button type="button" class="course-navigation__close" aria-label="关闭课程导航" @click="$emit('close')">×</button>
    </div>
    <nav class="course-navigation__items" aria-label="课程资源导航">
      <RouterLink :to="{ name: 'space', params: { spaceId: rootSpaceId } }" class="course-navigation__item" :class="{ 'course-navigation__item--active': !plazaActive }" :aria-current="!plazaActive ? 'page' : undefined" aria-current-value="false" @click="$emit('close')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5C9 2 5 2 2 3v17c4-1 7 0 10 2 3-2 6-3 10-2V3c-3-1-7-1-10 2Zm0 0v17" /></svg>
        <span class="course-navigation__label">课程资料</span>
      </RouterLink>
      <RouterLink :to="{ name: 'space', params: { spaceId: rootSpaceId }, query: { view: 'plaza' } }" class="course-navigation__item" :class="{ 'course-navigation__item--active': plazaActive }" :aria-current="plazaActive ? 'page' : undefined" aria-current-value="false" @click="$emit('close')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
        <span class="course-navigation__label">资料广场</span>
      </RouterLink>
    </nav>
    <RouterLink :to="{ name: 'home' }" class="course-navigation__home" @click="$emit('close')">← 四大板块首页</RouterLink>
  </aside>
</template>

<style scoped>
.course-navigation { display: flex; flex-direction: column; flex: none; width: var(--iwiki-sidebar-w); height: 100vh; height: 100dvh; position: sticky; top: 0; align-self: flex-start; box-sizing: border-box; background: var(--iwiki-card); border-right: 1px solid var(--iwiki-border-subtle); z-index: 40; font-family: var(--iwiki-font-sidebar); }
.course-navigation__brand { display: flex; align-items: center; gap: 8px; padding: 14px 12px 10px; }.course-navigation__heading { display: flex; flex-direction: column; gap: 4px; min-width: 0; }.course-navigation__heading>span { color: var(--iwiki-fg); font-family: var(--iwiki-font-display); font-size: 15px; font-weight: 700; font-style: italic; }.course-navigation__heading small { font-size: 11px; color: var(--iwiki-muted-fg); }
.course-navigation__items { display: flex; flex-direction: column; gap: 4px; padding: 4px 8px 24px; }.course-navigation__item { display: flex; align-items: center; gap: 10px; min-height: 36px; box-sizing: border-box; padding: 8px 10px; color: var(--iwiki-fg-secondary); border-radius: var(--iwiki-radius); text-decoration: none; font-size: 14px; font-weight: 500; line-height: 1.4; }.course-navigation__item svg { width: 18px; height: 18px; flex: none; }.course-navigation__item--active { color: var(--iwiki-primary); background: var(--iwiki-primary-soft); }a.course-navigation__item:hover { background: var(--iwiki-muted); }.course-navigation__item--active:hover { background: var(--iwiki-primary-soft-hover); }.course-navigation__home { margin-top: auto; padding: 12px 18px; color: var(--iwiki-muted-fg); font-size: 12px; text-decoration: none; }.course-navigation__close { display: none; }
.course-navigation a:focus-visible,.course-navigation button:focus-visible { outline: 2px solid var(--iwiki-primary); outline-offset: 2px; }
@media(max-width:900px) { .course-navigation { display: none; position: fixed; inset: 0 auto 0 0; overflow-y: auto; z-index: 50; box-shadow: var(--iwiki-shadow-lg); }.course-navigation--open { display: flex; }.course-navigation__close { display: block; margin-left: auto; padding: 4px 8px; border: 0; background: none; color: var(--iwiki-fg-secondary); font-size: 24px; cursor: pointer; } }
</style>

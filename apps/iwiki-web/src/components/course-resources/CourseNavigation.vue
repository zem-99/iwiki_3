<script setup lang="ts">
import CourseBrand from './CourseBrand.vue';

defineProps<{ rootSpaceId?: string; open?: boolean }>();
defineEmits<{ close: [] }>();
</script>

<template>
  <aside id="course-navigation" class="course-navigation" :class="{ 'course-navigation--open': open }" @keydown.esc="$emit('close')">
    <div class="course-navigation__brand">
      <CourseBrand :root-space-id="rootSpaceId" />
      <button type="button" class="course-navigation__close" aria-label="关闭课程导航" @click="$emit('close')">×</button>
    </div>
    <nav class="course-navigation__items" aria-label="课程资源导航">
      <RouterLink :to="{ name: 'space', params: { spaceId: rootSpaceId } }" class="course-navigation__item course-navigation__item--active" aria-current="page" @click="$emit('close')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5C9 2 5 2 2 3v17c4-1 7 0 10 2 3-2 6-3 10-2V3c-3-1-7-1-10 2Zm0 0v17" /></svg>
        <span class="course-navigation__label">课程资源库</span>
      </RouterLink>
      <RouterLink :to="{ name: 'spaces' }" class="course-navigation__item" @click="$emit('close')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10 5-7 7 7 7M3 12h18" /></svg>
        <span class="course-navigation__label">返回主页</span>
      </RouterLink>
    </nav>
  </aside>
</template>

<style scoped>
.course-navigation { flex: none; width: 244px; height: 100vh; height: 100dvh; position: sticky; top: 0; align-self: flex-start; box-sizing: border-box; background: linear-gradient(110deg,#fbfdff,#f6fbff); border-right: 1px solid #e5f0fb; z-index: 41; font-family: 'PingFang SC','Microsoft YaHei','Noto Sans SC',sans-serif; }
.course-navigation__brand { display: flex; align-items: center; height: 80px; padding-left: 43px; box-sizing: border-box; background: #fff; }
.course-navigation__items { display: flex; flex-direction: column; gap: 16px; padding: 47px 7px 32px 18px; }
.course-navigation__item { display: flex; align-items: center; gap: 18px; height: 64px; box-sizing: border-box; padding: 0 22px; color: #4d5d80; border-radius: 16px; text-decoration: none; font-size: 20px; font-weight: 500; line-height: 1.25; }
.course-navigation__item svg { width: 28px; height: 28px; flex: none; }
.course-navigation__item--active { color: #0057e7; background: linear-gradient(100deg,#e2efff,#d6e8ff); font-weight: 600; }
a.course-navigation__item:hover { background: #e6f1ff; }
.course-navigation__label { position: relative; white-space: nowrap; }
.course-navigation__close { display: none; }
.course-navigation a:focus-visible,.course-navigation button:focus-visible { outline: 3px solid #087bff; outline-offset: 3px; }
@media (max-width: 900px) {
  .course-navigation { display: none; position: fixed; inset: 0 auto 0 0; overflow-y: auto; z-index: 50; box-shadow: 8px 0 24px rgb(30 61 104 / 14%); }
  .course-navigation--open { display: block; }
  .course-navigation__brand { padding-left: 18px; }
  .course-navigation__brand :deep(.course-brand) { gap: 8px; font-size: 32px; }
  .course-navigation__brand :deep(.course-brand svg) { width: 46px; height: 46px; }
  .course-navigation__close { display: block; margin-left: auto; margin-right: 10px; padding: 4px 8px; border: 0; background: none; color: #4d5d80; font-size: 30px; line-height: 1; cursor: pointer; }
  .course-navigation__items { padding-top: 24px; }
}
</style>

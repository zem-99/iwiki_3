<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { IWIKI_LOGO_URL } from '@/config/brand';

defineProps<{ onBlue?: boolean }>();
</script>

<template>
  <RouterLink
    to="/spaces"
    class="iwiki-brand"
    :class="{ 'iwiki-brand--on-blue': onBlue }"
    aria-label="iWiki 首页"
  >
    <img :src="IWIKI_LOGO_URL" alt="iWiki" class="iwiki-brand__logo" />
    <span class="iwiki-brand__name" aria-hidden="true">
      <span class="iwiki-brand__i">i</span><span class="iwiki-brand__wiki">Wiki</span>
    </span>
  </RouterLink>
</template>

<style scoped>
.iwiki-brand {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  text-decoration: none;
  flex-shrink: 0;
  min-width: 0;
}
.iwiki-brand__logo {
  width: 2rem;
  height: 2rem;
  object-fit: contain;
  flex-shrink: 0;
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.15));
}
.iwiki-brand__name {
  display: flex;
  align-items: baseline;
  font-family: 'Plus Jakarta Sans', 'Noto Sans SC', sans-serif;
  line-height: 1;
  letter-spacing: -0.04em;
  white-space: nowrap;
}
/*
 * background-clip: text 只在元素自身盒子内绘制背景，
 * 斜体 i 的字形会外扩超出 inline box，超出部分没有渐变可显示，
 * 视觉上像被 logo / 后面的 "Wiki" 遮挡。
 * 用 padding 把绘制区域撑大到覆盖字形，再用负 margin 收回占位。
 */
.iwiki-brand__i {
  font-size: 1.375rem;
  font-weight: 800;
  font-style: italic;
  background: linear-gradient(165deg, #7dd3fc 0%, #38bdf8 45%, #2563eb 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  padding: 0.1em 0.16em 0.1em 0.06em;
  margin: -0.1em -0.14em -0.1em -0.06em;
}
.iwiki-brand__wiki {
  font-size: 1.25rem;
  font-weight: 700;
  background: linear-gradient(165deg, #60a5fa 0%, #3b82f6 50%, #1d4ed8 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  padding: 0.1em 0.08em 0.1em 0.04em;
  margin: -0.1em -0.08em -0.1em -0.04em;
}
.iwiki-brand--on-blue .iwiki-brand__i,
.iwiki-brand--on-blue .iwiki-brand__wiki {
  background: linear-gradient(165deg, #ffffff 0%, #e0f2fe 55%, #bae6fd 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.iwiki-brand--on-blue .iwiki-brand__logo {
  filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.2));
}
</style>

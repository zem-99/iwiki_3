<script setup lang="ts">
import { appPath } from "@/utils/app-path";
defineProps<{ compact?: boolean }>();
</script>

<template>
  <header class="exhibition-header" :class="{ 'exhibition-header--compact': compact }">
    <div class="exhibition-header__logo-wrap">
      <img class="exhibition-header__logo" :src="appPath('/hackathon-assets/sse-college-logo.png')" alt="中山大学软件工程学院" width="3508" height="731" />
    </div>
    <h1 id="exhibition-title" class="exhibition-header__title">优秀赛事作品展</h1>
    <span aria-hidden="true"></span>
  </header>
</template>

<style scoped>
.exhibition-header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  min-height: 84px;
  border-bottom: 1px solid #edf0f2;
  background: #fff;
}
.exhibition-header__logo-wrap {
  position: relative;
  width: 196px;
  max-width: 100%;
  aspect-ratio: 2043 / 303;
  overflow: hidden;
}
/* The official PNG has a large transparent canvas; crop it only in layout. */
.exhibition-header__logo {
  position: absolute;
  display: block;
  width: 171.708%;
  max-width: none;
  height: auto;
  left: -1.713%;
  top: -70.627%;
  filter: brightness(0);
  opacity: .88;
}
.exhibition-header .exhibition-header__title {
  margin: 0;
  color: #253244;
  font-family: var(--iwiki-font);
  font-size: 24px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: .04em;
  white-space: nowrap;
}
.exhibition-header--compact { min-height: 56px; }
.exhibition-header--compact .exhibition-header__logo-wrap { width: 160px; }
.exhibition-header--compact .exhibition-header__title { font-size: 20px; }
@media (max-width: 640px) {
  .exhibition-header { min-height: 64px; gap: 8px; }
  .exhibition-header__logo-wrap { width: 108px; }
  .exhibition-header .exhibition-header__title { font-size: 16px; letter-spacing: 0; }
  .exhibition-header--compact { min-height: 48px; }
  .exhibition-header--compact .exhibition-header__logo-wrap { width: 100px; }
}
</style>

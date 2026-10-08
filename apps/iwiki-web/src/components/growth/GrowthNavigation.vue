<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { growthHomeLocation } from '@/utils/growth-home';
const route = useRoute();
const featured = computed(() => route.query.tab === 'featured');
</script>

<template>
  <aside class="growth-navigation">
    <p class="growth-navigation__caption">学习与成长</p>
    <h2>学生成长经验库</h2>
    <nav aria-label="成长经验功能区">
      <RouterLink :to="growthHomeLocation(route.query.space)" :aria-current="!featured ? 'page' : undefined" :class="{ active: !featured }">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5h6a3 3 0 0 1 3 3v13a4 4 0 0 0-4-3H4V5Zm9 3a3 3 0 0 1 3-3h5v13h-4a4 4 0 0 0-4 3" /></svg>
        成长经验
      </RouterLink>
      <RouterLink :to="growthHomeLocation(route.query.space, 'featured')" :aria-current="featured ? 'page' : undefined" :class="{ active: featured }">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z" /></svg>
        精华帖子
      </RouterLink>
    </nav>
    <p class="growth-navigation__note">看见同学们走过的路，找到自己的下一步。</p>
  </aside>
</template>

<style scoped>
.growth-navigation { flex: 0 0 224px; padding: 28px 16px; border-right: 1px solid #e4e9f0; background: #f8faff; }
.growth-navigation__caption { margin: 0 12px 8px; color: #7a8aa4; font-size: 11px; letter-spacing: .12em; }
.growth-navigation h2 { margin: 0 12px 26px; color: #283c5b; font-size: 16px; font-weight: 650; }
.growth-navigation nav { display: grid; gap: 6px; }
.growth-navigation a { display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 7px; color: #61718a; text-decoration: none; font-size: 14px; }
.growth-navigation a:hover { background: #eef3fc; }
.growth-navigation a.active { background: #eaf1ff; color: #3567d5; font-weight: 600; }
.growth-navigation a:focus-visible { outline: 2px solid #3567d5; outline-offset: 2px; }
.growth-navigation svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linejoin: round; }
.growth-navigation__note { margin: 28px 12px 0; color: #8491a6; font-size: 12px; line-height: 1.9; }
@media (max-width: 760px) { .growth-navigation { padding: 18px 20px; border-right: 0; border-bottom: 1px solid #e4e9f0; flex: none; } .growth-navigation h2 { margin-bottom: 14px; } .growth-navigation nav { grid-template-columns: 1fr 1fr; } .growth-navigation__note { display: none; } }
</style>

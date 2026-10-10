<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { growthHomeLocation } from '@/utils/growth-home';
defineProps<{ open?: boolean }>();
defineEmits<{ close: [] }>();
const route = useRoute();
const featured = computed(() => route.query.tab === 'featured');
</script>

<template>
  <aside id="growth-navigation" class="growth-navigation topic-navigation" :class="{ 'is-open': open }" @keydown.esc="$emit('close')">
    <button class="topic-navigation__close" aria-label="关闭成长经验导航" @click="$emit('close')">×</button>
    <div class="topic-navigation__heading"><span class="topic-navigation__icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m3 8 9-5 9 5-9 5-9-5Zm4 3.2V16c2.8 2.2 7.2 2.2 10 0v-4.8M21 9v6" /></svg></span><div><strong>学生成长经验库</strong><small>学习与成长</small></div></div>
    <nav aria-label="成长经验功能区">
      <RouterLink @click="$emit('close')" :to="growthHomeLocation(route.query.space)" :aria-current="!featured ? 'page' : undefined" :class="{ active: !featured }">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5h6a3 3 0 0 1 3 3v13a4 4 0 0 0-4-3H4V5Zm9 3a3 3 0 0 1 3-3h5v13h-4a4 4 0 0 0-4 3" /></svg>
        成长经验
      </RouterLink>
      <RouterLink @click="$emit('close')" :to="growthHomeLocation(route.query.space, 'featured')" :aria-current="featured ? 'page' : undefined" :class="{ active: featured }">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z" /></svg>
        精华帖子
      </RouterLink>
    </nav>
    <p class="topic-navigation__note">看见同学们走过的路，找到自己的下一步。</p>
  </aside>
</template>

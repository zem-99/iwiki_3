<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import OrganizationAdminPanel from '@/components/organization/OrganizationAdminPanel.vue';

const route = useRoute();
const router = useRouter();
const orgId = computed(() => String(route.params.orgId || ''));

function goBack() {
  if (window.history.length > 1) router.back();
  else void router.push({ name: 'profile' });
}
</script>

<template>
  <div class="iwiki-container iwiki-container--narrow org-settings-page iwiki-animate-in">
    <header class="org-settings-page__head">
      <button type="button" class="org-settings-page__back" @click="goBack">← 返回</button>
      <div>
        <h1 class="org-settings-page__title">组织管理</h1>
        <p class="org-settings-page__desc">配置组织主页、根页面与成员，所有内容按组织隔离。</p>
      </div>
    </header>

    <div class="iwiki-surface org-settings-page__body">
      <OrganizationAdminPanel
        :org-id="orgId"
        @deleted="router.push({ name: 'profile' })"
      />
    </div>
  </div>
</template>

<style scoped>
.org-settings-page { padding-top: 1rem; padding-bottom: 3rem; }
.org-settings-page__head {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  margin-bottom: 1rem;
}
.org-settings-page__back {
  font: inherit;
  font-size: 0.8125rem;
  border: 1px solid var(--iwiki-border-subtle);
  background: var(--iwiki-surface);
  color: var(--iwiki-muted-fg);
  border-radius: 7px;
  padding: 0.375rem 0.625rem;
  cursor: pointer;
  flex-shrink: 0;
}
.org-settings-page__title { margin: 0; font-size: 1.25rem; font-weight: 700; }
.org-settings-page__desc { margin: 0.25rem 0 0; font-size: 0.8125rem; color: var(--iwiki-muted-fg); }
.org-settings-page__body { padding: 1.125rem; border-radius: var(--iwiki-radius); }
</style>
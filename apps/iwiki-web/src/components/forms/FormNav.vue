<script setup lang="ts">
defineProps<{ active: 'forms' | 'approvals' | 'applications' }>();
</script>

<template>
  <nav class="form-nav" aria-label="表单功能导航">
    <RouterLink :class="{ active: active === 'forms' }" :to="{ name: 'forms' }">我的表单</RouterLink>
    <RouterLink :class="{ active: active === 'approvals' }" :to="{ name: 'form-approvals' }">审批任务</RouterLink>
    <RouterLink :class="{ active: active === 'applications' }" :to="{ name: 'form-applications' }">我的申请</RouterLink>
  </nav>
</template>

<style scoped>
.form-nav { display: flex; gap: .25rem; margin-bottom: 1.25rem; padding-bottom: .75rem; border-bottom: 1px solid var(--iwiki-border-subtle); }
.form-nav a { padding: .45rem .75rem; border-radius: var(--iwiki-radius); color: var(--iwiki-fg-secondary); text-decoration: none; font-size: .8125rem; }
.form-nav a:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }
.form-nav a.active { background: var(--iwiki-primary-soft); color: var(--iwiki-primary); font-weight: 600; }
</style>

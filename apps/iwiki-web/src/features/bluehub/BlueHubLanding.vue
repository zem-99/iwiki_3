<script setup lang="ts">
import { computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useHeritageSession } from './store';

const session = useHeritageSession();
const router = useRouter();

const hasMembership = computed(() => session.state.memberships.some(item => !item.endedAt));

/** 按角色着陆：教师默认“所有组织”，无任职的平台管理员进角色引导，其余进传承书房（PRD）。 */
function landingPath(): string {
  if (session.state.isTeacher) return '/bluehub/organizations';
  if (session.state.isPlatformAdmin && !hasMembership.value) return '/bluehub/admin-roles';
  return '/bluehub/library';
}

watch(() => session.state.loaded, loaded => {
  if (loaded) void router.replace(landingPath());
}, { immediate: true });
</script>

<template>
  <div v-if="session.state.error && !session.state.loading" class="bh-empty landing-state">
    <h2>传承库暂时无法载入</h2>
    <p>{{ session.state.error }}</p>
    <button class="bh-button is-soft" @click="session.loadSession()">重试</button>
  </div>
  <div v-else class="bh-empty landing-state" role="status">
    <h2>正在进入传承库…</h2>
    <p>正在按你的组织身份选择落脚页。</p>
  </div>
</template>

<style scoped>
.landing-state{max-width:640px;margin:60px auto}
</style>

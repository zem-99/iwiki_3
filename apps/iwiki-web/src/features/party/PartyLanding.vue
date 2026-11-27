<script setup lang="ts">
import { watch } from 'vue';
import { useRouter } from 'vue-router';
import { usePartySession } from './store';

const session = usePartySession();
const router = useRouter();

/** 按角色着陆：老师/团支书 → 党团组织；成员 → 我的足迹；访客 → 申请加入。 */
function landingPath(): string {
  if (session.state.role === 'guest') return '/party/apply';
  if (session.state.role === 'member') return `/party/members/${session.state.user.id}`;
  return '/party/organization';
}

watch(() => session.state.loaded, loaded => {
  if (loaded) void router.replace(landingPath());
}, { immediate: true });
</script>

<template>
  <div class="pa-empty landing-state" role="status">
    <h2>正在进入党务板块…</h2>
    <p>正在按你的组织身份选择落脚页。</p>
  </div>
</template>

<style scoped>
.landing-state{max-width:640px;margin:60px auto}
</style>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError, type TeamInvitePreview } from '@/services/api';
import { useWikiStore } from '@/stores/wiki';

const route = useRoute();
const router = useRouter();
const wiki = useWikiStore();

const code = String(route.params.code ?? '');
const invite = ref<TeamInvitePreview | null>(null);
const loading = ref(true);
const accepting = ref(false);
const error = ref('');
const done = ref<'joined' | 'already-member' | null>(null);

function message(e: unknown) {
  return e instanceof ApiError || e instanceof Error ? e.message : '操作失败';
}

async function accept() {
  accepting.value = true;
  error.value = '';
  try {
    const result = await api.acceptTeamInvite(code);
    done.value = result.outcome;
    await wiki.bootstrap();
    window.setTimeout(() => {
      router.push({ name: 'teams', query: { team: result.teamId } });
    }, 900);
  } catch (e) {
    error.value = message(e);
  } finally {
    accepting.value = false;
  }
}

onMounted(async () => {
  try {
    invite.value = (await api.getTeamInvite(code)).invite;
    if (invite.value.alreadyMember) done.value = 'already-member';
  } catch (e) {
    error.value = message(e);
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="join-page iwiki-animate-in">
    <div class="join-card iwiki-surface">
      <div class="join-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7">
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M19 8v6M22 11h-6" />
        </svg>
      </div>

      <template v-if="loading">
        <h1>正在读取邀请…</h1>
      </template>

      <template v-else-if="error && !invite">
        <h1>邀请不可用</h1>
        <p class="join-desc">{{ error }}</p>
        <SlButton size="sm" variant="secondary" @click="router.push({ name: 'teams' })">返回团队列表</SlButton>
      </template>

      <template v-else-if="invite">
        <h1 v-if="done === 'joined'">已加入「{{ invite.teamName }}」</h1>
        <h1 v-else-if="done === 'already-member'">你已是「{{ invite.teamName }}」成员</h1>
        <h1 v-else>{{ invite.teamName }} 邀请你加入</h1>

        <p class="join-desc">
          <template v-if="invite.expired">该邀请链接已失效（过期、用尽或已被撤销）。</template>
          <template v-else-if="done">正在跳转到团队页面…</template>
          <template v-else>接受邀请后，你将以「{{ invite.roleLabel }}」身份加入该团队，获得其名下空间的访问权限。</template>
        </p>

        <p v-if="error" class="join-error">{{ error }}</p>

        <div v-if="!done && !invite.expired" class="join-actions">
          <SlButton size="sm" :disabled="accepting" @click="accept">接受邀请</SlButton>
          <SlButton size="sm" variant="secondary" @click="router.push({ name: 'teams' })">暂不加入</SlButton>
        </div>
        <div v-else-if="invite.expired" class="join-actions">
          <SlButton size="sm" variant="secondary" @click="router.push({ name: 'teams' })">返回团队列表</SlButton>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.join-page{display:grid;place-items:center;min-height:70vh;padding:2rem 1rem}
.join-card{width:100%;max-width:420px;padding:2rem 1.75rem;border:1px solid var(--iwiki-border-subtle);border-radius:var(--iwiki-radius-lg);text-align:center}
.join-icon{display:inline-flex;align-items:center;justify-content:center;width:52px;height:52px;border-radius:50%;background:var(--iwiki-primary-soft);color:var(--iwiki-primary);margin-bottom:.85rem}
.join-card h1{margin:0 0 .6rem;font-size:1.05rem}
.join-desc{margin:0 0 1.25rem;font-size:.8125rem;line-height:1.7;color:var(--iwiki-fg-secondary)}
.join-error{margin:0 0 1rem;font-size:.78rem;color:#b42318}
.join-actions{display:flex;justify-content:center;gap:.5rem}
</style>

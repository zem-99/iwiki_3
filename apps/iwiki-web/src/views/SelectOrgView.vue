<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useWikiStore } from '@/stores/wiki';
import { getToken } from '@/services/auth-token';
import {
  clearPendingOrgLogin,
  loadPendingOrgLogin,
  type PendingOrgLogin,
} from '@/composables/auth/oauth-session';
import { consumeOAuthRedirect } from '@/composables/auth/oauth-redirect';
import type { OrganizationSummary } from '@/services/api';

const router = useRouter();
const auth = useAuthStore();
const wiki = useWikiStore();

const pending = ref<PendingOrgLogin | null>(null);
const error = ref('');
const choosingId = ref('');

onMounted(async () => {
  // 已登录（比如刷新页面）就直接回工作区，不再重复选择
  if (getToken()) {
    await router.replace(consumeOAuthRedirect());
    return;
  }
  const stored = loadPendingOrgLogin();
  if (!stored) {
    await router.replace({ name: 'login', query: { from: 'callback' } });
    return;
  }
  pending.value = stored;
});

async function choose(org: OrganizationSummary) {
  if (!pending.value || choosingId.value) return;
  choosingId.value = org.id;
  error.value = '';
  try {
    await auth.selectOrganization(pending.value.pendingToken, org.id);
    clearPendingOrgLogin();
    await wiki.bootstrap();
    await router.replace(consumeOAuthRedirect());
  } catch (e) {
    error.value = e instanceof Error ? e.message : '进入组织失败，请重新登录';
  } finally {
    choosingId.value = '';
  }
}

async function backToLogin() {
  clearPendingOrgLogin();
  await router.replace({ name: 'login', query: { from: 'callback' } });
}
</script>

<template>
  <div class="select-org">
    <div class="select-org__card iwiki-surface iwiki-animate-in">
      <h1 class="select-org__title">选择要进入的组织</h1>
      <p class="select-org__desc">
        你属于多个组织。不同组织的知识库、用户组和首页相互独立，进入后可随时在「我的」页面切换。
      </p>

      <div v-if="pending?.profile" class="select-org__profile">
        <SlAvatar :name="pending.profile.name" :src="pending.profile.avatarUrl" size="lg" />
        <div>
          <p class="select-org__name">{{ pending.profile.name }}</p>
          <p v-if="pending.profile.email" class="select-org__email">{{ pending.profile.email }}</p>
        </div>
      </div>

      <SlAlert v-if="error" variant="error">{{ error }}</SlAlert>

      <ul v-if="pending" class="select-org__list">
        <li v-for="org in pending.organizations" :key="org.id">
          <button
            type="button"
            class="select-org__item"
            :disabled="Boolean(choosingId)"
            @click="choose(org)"
          >
            <span class="select-org__dot" :style="{ background: org.themeColor }" aria-hidden="true" />
            <span class="select-org__item-main">
              <span class="select-org__item-name">{{ org.name }}</span>
              <span class="select-org__item-meta">
                {{ org.role === 'owner' ? '所有者' : org.role === 'admin' ? '管理员' : '成员' }}
                <template v-if="org.description"> · {{ org.description }}</template>
              </span>
            </span>
            <span class="select-org__enter">{{ choosingId === org.id ? '进入中…' : '进入 →' }}</span>
          </button>
        </li>
      </ul>

      <p v-else class="select-org__loading">正在读取组织信息…</p>

      <button type="button" class="select-org__back" @click="backToLogin">返回重新登录</button>
    </div>
  </div>
</template>

<style scoped>
.select-org {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2rem 1.25rem;
  background: var(--iwiki-bg);
}
.select-org__card {
  width: 100%;
  max-width: 34rem;
  padding: 2rem 1.75rem;
}
.select-org__title {
  margin: 0 0 0.5rem;
  font-size: 1.25rem;
  font-weight: 700;
  color: var(--iwiki-fg);
}
.select-org__desc {
  margin: 0 0 1.25rem;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--iwiki-muted-fg);
}
.select-org__profile {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem 0.875rem;
  margin-bottom: 1rem;
  background: var(--iwiki-muted);
  border-radius: var(--iwiki-radius);
}
.select-org__name {
  margin: 0;
  font-weight: 600;
}
.select-org__email {
  margin: 0.125rem 0 0;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.select-org__list {
  list-style: none;
  margin: 1rem 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}
.select-org__item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.875rem 1rem;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-surface);
  color: var(--iwiki-fg);
  text-align: left;
  cursor: pointer;
}
.select-org__item:hover:not(:disabled) {
  border-color: var(--iwiki-primary);
}
.select-org__item:disabled {
  cursor: progress;
  opacity: 0.7;
}
.select-org__dot {
  width: 0.75rem;
  height: 0.75rem;
  border-radius: 50%;
  flex-shrink: 0;
}
.select-org__item-main {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  flex: 1;
  min-width: 0;
}
.select-org__item-name {
  font-weight: 600;
}
.select-org__item-meta {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.select-org__enter {
  font-size: 0.8125rem;
  color: var(--iwiki-primary);
  flex-shrink: 0;
}
.select-org__loading {
  margin: 1rem 0;
  color: var(--iwiki-muted-fg);
  font-size: 0.875rem;
}
.select-org__back {
  margin-top: 0.5rem;
  border: 0;
  background: none;
  padding: 0;
  color: var(--iwiki-muted-fg);
  font-size: 0.8125rem;
  cursor: pointer;
  text-decoration: underline;
}
</style>
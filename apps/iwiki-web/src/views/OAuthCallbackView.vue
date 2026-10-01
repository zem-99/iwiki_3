<script setup lang="ts">
import { computed } from 'vue';
import { IWIKI_LOGO_URL } from '@/config/brand';
import { useOAuthCallback, type OAuthCallbackStep } from '@/composables/auth/useOAuthCallback';

const { error, step, statusText, profile, finished, goLogin } = useOAuthCallback();

const steps: { key: OAuthCallbackStep; label: string }[] = [
  { key: 'token', label: '换取 access_token' },
  { key: 'userinfo', label: '获取用户信息' },
  { key: 'bootstrap', label: '加载工作区' },
  { key: 'done', label: '登录完成' },
];

const stepOrder: OAuthCallbackStep[] = ['token', 'userinfo', 'bootstrap', 'done'];

function stepIndex(key: OAuthCallbackStep) {
  return stepOrder.indexOf(key);
}

const currentIndex = computed(() => stepIndex(step.value));

function stepClass(key: OAuthCallbackStep) {
  const idx = stepIndex(key);
  if (step.value === 'error') return 'oauth-callback__step';
  if (idx < currentIndex.value) return 'oauth-callback__step oauth-callback__step--done';
  if (idx === currentIndex.value) return 'oauth-callback__step oauth-callback__step--active';
  return 'oauth-callback__step';
}
</script>

<template>
  <div class="oauth-callback">
    <div class="oauth-callback__card iwiki-surface iwiki-animate-in">
      <img :src="IWIKI_LOGO_URL" alt="iWiki" class="oauth-callback__logo" />
      <h1 class="oauth-callback__title">正在完成登录</h1>

      <div v-if="error" class="oauth-callback__error-box">
        <SlAlert variant="error">{{ error }}</SlAlert>
        <p class="oauth-callback__error-hint">请确认 iwiki-api 已在 3001 端口运行，然后重新授权</p>
        <SlButton class="oauth-callback__retry" @click="goLogin">返回重新登录</SlButton>
      </div>

      <div v-else class="oauth-callback__body">
        <div v-if="!finished" class="oauth-callback__spinner" aria-hidden="true">
          <div class="oauth-callback__ring" />
        </div>
        <div v-else class="oauth-callback__success">✓</div>

        <p class="oauth-callback__status">{{ statusText }}</p>

        <div v-if="profile" class="oauth-callback__profile">
          <SlAvatar :name="profile.name" :src="profile.avatarUrl" size="lg" />
          <div class="oauth-callback__profile-info">
            <p class="oauth-callback__profile-name">{{ profile.name }}</p>
            <p v-if="profile.email" class="oauth-callback__profile-meta">{{ profile.email }}</p>
          </div>
        </div>

        <ol class="oauth-callback__steps">
          <li v-for="item in steps" :key="item.key" :class="stepClass(item.key)">
            <span class="oauth-callback__step-dot" />
            <span>{{ item.label }}</span>
          </li>
        </ol>
      </div>
    </div>
  </div>
</template>

<style scoped>
.oauth-callback {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2rem 1.25rem;
  background: var(--iwiki-bg);
}
.oauth-callback__card {
  width: 100%;
  max-width: 32rem;
  padding: 2rem 1.75rem 1.75rem;
  text-align: center;
}
.oauth-callback__logo {
  width: 3.5rem;
  height: 3.5rem;
  object-fit: contain;
  margin: 0 auto 0.75rem;
  display: block;
}
.oauth-callback__title {
  margin: 0 0 1.5rem;
  font-size: 1.125rem;
  font-weight: 700;
  color: var(--iwiki-fg);
}
.oauth-callback__body {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
}
.oauth-callback__spinner {
  width: 2.5rem;
  height: 2.5rem;
}
.oauth-callback__ring {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  border: 3px solid var(--iwiki-border-subtle);
  border-top-color: var(--iwiki-primary);
  animation: oauth-spin 0.9s linear infinite;
}
.oauth-callback__success {
  width: 2.5rem;
  height: 2.5rem;
  border-radius: 50%;
  background: #ecfdf5;
  color: #059669;
  font-size: 1.25rem;
  line-height: 2.5rem;
  font-weight: 700;
}
.oauth-callback__status {
  margin: 0;
  font-size: 0.875rem;
  color: var(--iwiki-fg-secondary);
}
.oauth-callback__profile {
  display: flex;
  align-items: center;
  gap: 0.875rem;
  width: 100%;
  padding: 0.875rem 1rem;
  background: var(--iwiki-muted);
  border-radius: var(--iwiki-radius);
  text-align: left;
}
.oauth-callback__profile-name {
  margin: 0 0 0.125rem;
  font-size: 0.9375rem;
  font-weight: 600;
}
.oauth-callback__profile-meta {
  margin: 0;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.oauth-callback__steps {
  list-style: none;
  margin: 0.5rem 0 0;
  padding: 0;
  width: 100%;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.oauth-callback__step {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.oauth-callback__step-dot {
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 50%;
  background: var(--iwiki-border);
  flex-shrink: 0;
}
.oauth-callback__step--active {
  color: var(--iwiki-fg);
  font-weight: 500;
}
.oauth-callback__step--active .oauth-callback__step-dot {
  background: var(--iwiki-primary);
}
.oauth-callback__step--done {
  color: var(--iwiki-fg-secondary);
}
.oauth-callback__step--done .oauth-callback__step-dot {
  background: #059669;
}
.oauth-callback__error-box {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  text-align: left;
}
.oauth-callback__error-hint {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.oauth-callback__retry {
  width: 100%;
}
@keyframes oauth-spin {
  to { transform: rotate(360deg); }
}
</style>

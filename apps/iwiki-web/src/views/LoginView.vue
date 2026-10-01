<script setup lang="ts">
import IWikiBrand from '@/components/IWikiBrand.vue';
import { useRoute } from 'vue-router';
import { useLoginFlow } from '@/composables/auth/useLoginFlow';

const route = useRoute();
const { error, loading, startLogin } = useLoginFlow();
const fromCallback = route.query.from === 'callback';
</script>

<template>
  <div class="login-page">
    <div class="login-card iwiki-surface iwiki-animate-in">
      <IWikiBrand class="login-card__brand" />

      <div v-if="error" class="login-card__body">
        <SlAlert variant="error">{{ error }}</SlAlert>
        <SlButton class="login-card__action" :disabled="loading" @click="startLogin">
          重试
        </SlButton>
      </div>

      <div v-else-if="fromCallback" class="login-card__body">
        <p class="login-card__hint">授权未完成，请重新登录</p>
        <SlButton class="login-card__action" :disabled="loading" @click="startLogin">
          {{ loading ? '正在跳转…' : '重新授权登录' }}
        </SlButton>
      </div>

      <div v-else class="login-page__loading">
        <SlSpinner size="lg" />
        <p>正在跳转 SSE Market 授权…</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2rem 1.25rem;
  background: var(--iwiki-bg);
}
.login-page__loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  color: var(--iwiki-muted-fg);
  font-size: 0.875rem;
}
.login-card {
  width: 100%;
  max-width: 32rem;
  padding: 2rem 1.75rem;
  text-align: center;
}
.login-card__brand {
  justify-content: center;
  margin-bottom: 1.25rem;
}
.login-card__body {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
.login-card__hint {
  margin: 0;
  font-size: 0.875rem;
  color: var(--iwiki-muted-fg);
}
.login-card__action {
  width: 100%;
}
</style>

<script setup lang="ts">
import IWikiBrand from '@/components/IWikiBrand.vue';
import { usePasswordLogin } from '@/composables/auth/usePasswordLogin';

const {
  email,
  password,
  error,
  loading,
  ssoTrying,
  submit,
} = usePasswordLogin();
</script>

<template>
  <div class="login-page">
    <div class="login-card iwiki-surface iwiki-animate-in">
      <IWikiBrand class="login-card__brand" />

      <div v-if="ssoTrying" class="login-card__body">
        <p class="login-card__hint">正在检查统一登录状态…</p>
      </div>

      <form v-else class="login-card__body" @submit.prevent="submit">
        <p class="login-card__hint">
          使用 UniSSO 统一身份（邮箱 + 密码）登录，与集市账号相同。
        </p>
        <label class="login-field">
          <span>邮箱</span>
          <input
            v-model="email"
            type="email"
            autocomplete="username"
            placeholder="注册邮箱"
            class="login-field__input"
          />
        </label>
        <label class="login-field">
          <span>密码</span>
          <input
            v-model="password"
            type="password"
            autocomplete="current-password"
            placeholder="密码"
            class="login-field__input"
          />
        </label>
        <SlAlert v-if="error" variant="error">{{ error }}</SlAlert>
        <SlButton class="login-card__action" :disabled="loading" @click="submit">
          {{ loading ? '登录中…' : '登录' }}
        </SlButton>
      </form>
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
  text-align: left;
}
.login-card__hint {
  margin: 0;
  font-size: 0.875rem;
  color: var(--iwiki-muted-fg);
  text-align: center;
}
.login-card__action {
  width: 100%;
}
.login-field {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  font-size: 0.875rem;
  color: var(--iwiki-fg);
}
.login-field__input {
  width: 100%;
  padding: 0.55rem 0.75rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  background: var(--iwiki-surface-raised, var(--iwiki-bg));
  color: var(--iwiki-fg);
  font-size: 0.9rem;
  box-sizing: border-box;
}
.login-field__input:focus {
  outline: 2px solid var(--iwiki-primary);
  outline-offset: 1px;
}
</style>

<script setup lang="ts">
defineProps<{
  visible: boolean;
}>();

const emit = defineEmits<{
  reload: [];
  dismiss: [];
}>();
</script>

<template>
  <Transition name="stale-banner">
    <div v-if="visible" class="stale-banner" role="status">
      <span class="stale-banner__text">文档有更新</span>
      <button type="button" class="stale-banner__action" @click="emit('reload')">
        重新加载
      </button>
      <button type="button" class="stale-banner__close" aria-label="关闭" @click="emit('dismiss')">
        ×
      </button>
    </div>
  </Transition>
</template>

<style scoped>
.stale-banner {
  position: fixed;
  top: 1rem;
  right: 1rem;
  z-index: 1200;
  display: flex;
  align-items: center;
  gap: 0.65rem;
  padding: 0.65rem 0.85rem;
  border-radius: 10px;
  background: var(--iwiki-fg);
  color: var(--iwiki-card);
  box-shadow: 0 10px 30px rgba(15, 23, 42, 0.22);
  font-size: 0.8125rem;
  max-width: min(22rem, calc(100vw - 2rem));
}
.stale-banner__text {
  font-weight: 600;
}
.stale-banner__action {
  border: 0;
  border-radius: 6px;
  padding: 0.25rem 0.55rem;
  background: #14b8a6;
  color: #042f2e;
  font-weight: 650;
  cursor: pointer;
}
.stale-banner__action:hover {
  filter: brightness(1.05);
}
.stale-banner__close {
  border: 0;
  background: transparent;
  color: var(--iwiki-muted-fg);
  font-size: 1rem;
  line-height: 1;
  cursor: pointer;
  padding: 0 0.15rem;
}
.stale-banner-enter-active,
.stale-banner-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}
.stale-banner-enter-from,
.stale-banner-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}
</style>

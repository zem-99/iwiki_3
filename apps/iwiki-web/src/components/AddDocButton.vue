<script setup lang="ts">
defineEmits<{ click: [] }>();
</script>

<template>
  <button
    type="button"
    class="add-doc-btn"
    title="添加一个文档"
    aria-label="添加一个文档"
    @click="$emit('click')"
  >
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M12 5v14M5 12h14"/>
    </svg>
  </button>
</template>

<style scoped>
.add-doc-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  padding: 0;
  border: none;
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-primary);
  color: var(--iwiki-primary-fg);
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              transform var(--iwiki-duration) var(--iwiki-ease),
              box-shadow var(--iwiki-duration) var(--iwiki-ease);
}
.add-doc-btn:hover {
  background: var(--iwiki-primary-hover);
  transform: translateY(-1px);
  box-shadow: 0 4px 12px var(--iwiki-primary-shadow);
}
@media (max-width: 640px) {
  .add-doc-btn { width: 2.25rem; height: 2.25rem; }
}
</style>

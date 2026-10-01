<script setup lang="ts">
import { computed } from 'vue';
import { useCollabModeChoice } from '@/composables/wiki/useCollabModeChoice';

const { visible, docKind, pick, cancel } = useCollabModeChoice();

const model = computed({
  get: () => visible.value,
  set: (v: boolean) => {
    if (!v) cancel();
  },
});
</script>

<template>
  <SlModal v-model="model" title="选择文档类型" width="520px">
    <p class="collab-mode__hint">
      即将新建一个{{ docKind }}文档，请选择协作方式（创建后不可更改）：
    </p>
    <div class="collab-mode__options">
      <button type="button" class="collab-mode__option" @click="pick('collab')">
        <span class="collab-mode__icon" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
        </span>
        <span class="collab-mode__copy">
          <span class="collab-mode__title">共享在线文档</span>
          <span class="collab-mode__desc">
            多人同时在线编辑，内容实时同步；发布时以最后发布的内容为准，无需手动合并。
          </span>
        </span>
      </button>
      <button type="button" class="collab-mode__option" @click="pick('normal')">
        <span class="collab-mode__icon" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <path d="M14 2v6h6" />
          </svg>
        </span>
        <span class="collab-mode__copy">
          <span class="collab-mode__title">普通文档</span>
          <span class="collab-mode__desc">
            同一时间一人编辑；多人保存时自动三路合并，冲突时可手动处理。
          </span>
        </span>
      </button>
    </div>
    <template #footer>
      <SlButton variant="secondary" @click="cancel">取消</SlButton>
    </template>
  </SlModal>
</template>

<style scoped>
.collab-mode__hint {
  margin: 0 0 0.875rem;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
  line-height: 1.5;
}
.collab-mode__options {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}
.collab-mode__option {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 0.875rem 1rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  background: transparent;
  text-align: left;
  font: inherit;
  cursor: pointer;
  transition: border-color var(--iwiki-duration) var(--iwiki-ease),
              background var(--iwiki-duration) var(--iwiki-ease);
}
.collab-mode__option:hover {
  border-color: var(--iwiki-primary);
  background: var(--iwiki-muted);
}
.collab-mode__icon {
  display: flex;
  flex-shrink: 0;
  color: var(--iwiki-primary);
  margin-top: 0.1rem;
}
.collab-mode__copy {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 0;
}
.collab-mode__title {
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--iwiki-fg);
}
.collab-mode__desc {
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
  line-height: 1.5;
}
</style>

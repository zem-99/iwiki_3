<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { api } from '@/services/api';

export interface SelectedUser {
  id: string;
  name: string;
  avatarUrl?: string;
}

const props = defineProps<{
  modelValue: SelectedUser[];
  label?: string;
  placeholder?: string;
  /** 不可移除的用户 ID（如文档创建者） */
  lockedIds?: string[];
}>();

const emit = defineEmits<{ 'update:modelValue': [v: SelectedUser[]] }>();

const query = ref('');
const results = ref<SelectedUser[]>([]);
const open = ref(false);
const searching = ref(false);
const rootEl = ref<HTMLElement | null>(null);

let searchTimer: ReturnType<typeof setTimeout> | null = null;

watch(query, (q) => {
  if (searchTimer) clearTimeout(searchTimer);
  if (!q.trim()) {
    results.value = [];
    open.value = false;
    return;
  }
  searchTimer = setTimeout(async () => {
    searching.value = true;
    try {
      const { users } = await api.searchUsers(q.trim());
      results.value = users.filter((u) => !props.modelValue.some((s) => s.id === u.id));
      open.value = true;
    } catch {
      results.value = [];
    } finally {
      searching.value = false;
    }
  }, 300);
});

function addUser(user: SelectedUser) {
  if (props.modelValue.some((s) => s.id === user.id)) return;
  emit('update:modelValue', [...props.modelValue, user]);
  query.value = '';
  results.value = [];
  open.value = false;
}

function removeUser(id: string) {
  if (props.lockedIds?.includes(id)) return;
  emit('update:modelValue', props.modelValue.filter((u) => u.id !== id));
}

function onClickOutside(e: MouseEvent) {
  if (rootEl.value && !rootEl.value.contains(e.target as Node)) {
    open.value = false;
  }
}

document.addEventListener('click', onClickOutside);
onBeforeUnmount(() => {
  document.removeEventListener('click', onClickOutside);
  if (searchTimer) clearTimeout(searchTimer);
});
</script>

<template>
  <div ref="rootEl" class="user-select">
    <label v-if="label" class="user-select__label">{{ label }}</label>
    <div class="user-select__box">
      <span v-for="user in modelValue" :key="user.id" class="user-select__chip">
        {{ user.name }}
        <span v-if="lockedIds?.includes(user.id)" class="user-select__chip-lock">创建者</span>
        <button
          v-else
          type="button"
          class="user-select__chip-remove"
          :aria-label="`移除 ${user.name}`"
          @click="removeUser(user.id)"
        >
          ×
        </button>
      </span>
      <input
        v-model="query"
        class="user-select__input"
        :placeholder="placeholder ?? '搜索用户名添加…'"
        @focus="query.trim() && (open = true)"
      />
    </div>
    <div v-if="open" class="user-select__dropdown">
      <p v-if="searching" class="user-select__hint">搜索中…</p>
      <p v-else-if="!results.length" class="user-select__hint">未找到匹配用户</p>
      <button
        v-for="user in results"
        :key="user.id"
        type="button"
        class="user-select__option"
        @click="addUser(user)"
      >
        <span class="user-select__option-name">{{ user.name }}</span>
        <span class="user-select__option-id">{{ user.id }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.user-select {
  position: relative;
}
.user-select__label {
  display: block;
  font-size: 13px;
  font-weight: 500;
  margin-bottom: 6px;
  color: var(--iwiki-fg-secondary, inherit);
}
.user-select__box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem;
  padding: 0.375rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: var(--iwiki-radius, 8px);
  background: var(--iwiki-bg, #fff);
}
.user-select__box:focus-within {
  border-color: var(--iwiki-primary-border, #93c5fd);
}
.user-select__chip {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.125rem 0.375rem 0.125rem 0.5rem;
  font-size: 0.75rem;
  color: var(--iwiki-primary, #2563eb);
  background: var(--iwiki-primary-soft, #eff6ff);
  border-radius: 999px;
}
.user-select__chip-lock {
  font-size: 0.625rem;
  opacity: 0.75;
  padding-right: 0.125rem;
}
.user-select__chip-remove {
  border: none;
  background: none;
  padding: 0 0.125rem;
  font-size: 0.875rem;
  line-height: 1;
  color: inherit;
  cursor: pointer;
  opacity: 0.7;
}
.user-select__chip-remove:hover { opacity: 1; }
.user-select__input {
  flex: 1;
  min-width: 8rem;
  border: none;
  outline: none;
  background: transparent;
  font-family: inherit;
  font-size: 0.8125rem;
  padding: 0.25rem 0.125rem;
  color: var(--iwiki-fg, inherit);
}
/* 文档流内展开：弹窗正文可滚动后，绝对定位浮层会被裁切 */
.user-select__dropdown {
  margin-top: 0.375rem;
  max-height: 14rem;
  overflow-y: auto;
  background: var(--iwiki-bg, #fff);
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: var(--iwiki-radius, 8px);
  box-shadow: var(--iwiki-shadow-sm, 0 4px 12px rgba(0, 0, 0, 0.08));
  padding: 0.25rem;
}
.user-select__hint {
  margin: 0;
  padding: 0.5rem 0.625rem;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg, #6b7280);
}
.user-select__option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  width: 100%;
  padding: 0.5rem 0.625rem;
  border: none;
  background: none;
  font-family: inherit;
  text-align: left;
  border-radius: calc(var(--iwiki-radius, 8px) - 2px);
  cursor: pointer;
}
.user-select__option:hover {
  background: var(--iwiki-muted, #f3f4f6);
}
.user-select__option-name {
  font-size: 0.8125rem;
  color: var(--iwiki-fg, #111827);
}
.user-select__option-id {
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg, #9ca3af);
}

@media(hover:none) and (pointer:coarse){.user-select__chip-remove{opacity:1;min-width:44px;min-height:44px}.user-select__chip{min-height:44px}}
</style>

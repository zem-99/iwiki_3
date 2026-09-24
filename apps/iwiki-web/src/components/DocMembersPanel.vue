<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api } from '@/services/api';
import { useWikiStore } from '@/stores/wiki';

const props = defineProps<{ pageId: string; open: boolean }>();
const emit = defineEmits<{ 'update:open': [v: boolean]; close: [] }>();

const wiki = useWikiStore();
const loading = ref(false);
const error = ref<string | null>(null);
const data = ref<{
  visibility: 'public' | 'private' | 'restricted';
  allowAllEdit: boolean;
  canEdit: boolean;
  owner: { id: string; name: string; avatarUrl?: string };
  editors: { id: string; name: string }[];
  viewers: { id: string; name: string; avatarUrl?: string }[];
} | null>(null);

async function load() {
  if (!props.pageId) return;
  loading.value = true;
  error.value = null;
  try {
    data.value = await api.getPageMembers(props.pageId);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载成员失败';
  } finally {
    loading.value = false;
  }
}

// 打开时加载（组件常驻挂载，onMounted 时 open 通常为 false，必须监听变化）
watch(
  () => props.open,
  (open) => {
    if (open) void load();
  }
);

function close() {
  emit('update:open', false);
  emit('close');
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.open) close();
}
onMounted(() => document.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown));
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="doc-members__backdrop" @click.self="close">
      <div class="doc-members" role="dialog" aria-label="文档成员">
        <header class="doc-members__head">
          <h3 class="doc-members__title">文档成员</h3>
          <button type="button" class="doc-members__close" aria-label="关闭" @click="close">×</button>
        </header>

        <div v-if="loading" class="doc-members__state">加载中…</div>
        <p v-else-if="error" class="doc-members__state doc-members__error">{{ error }}</p>
        <template v-else-if="data">
          <p class="doc-members__hint">
            {{
              data.visibility === 'public'
                ? data.allowAllEdit
                  ? '所有人可编辑：能进入该空间的人都可以编辑'
                  : '所有人可查看：能进入该空间的人都可以查看'
                : data.visibility === 'private'
                  ? '私密：仅以下成员可查看'
                  : '指定人可编辑：仅以下成员可编辑'
            }}
          </p>

          <section class="doc-members__section">
            <h4 class="doc-members__section-title">所有者</h4>
            <div class="doc-members__row">
              <SlAvatar :name="data.owner.name" :src="data.owner.avatarUrl" size="sm" />
              <span class="doc-members__name">{{ data.owner.name }}</span>
              <span class="doc-members__role">所有者</span>
            </div>
          </section>

          <section class="doc-members__section">
            <h4 class="doc-members__section-title">
              可编辑 {{ data.editors.length + (data.allowAllEdit ? 1 : 0) }}
            </h4>
            <div v-if="data.allowAllEdit" class="doc-members__row">
              <span class="doc-members__avatar doc-members__avatar--all">全</span>
              <span class="doc-members__name">全体成员</span>
              <span class="doc-members__role doc-members__role--edit">可编辑</span>
            </div>
            <div v-for="user in data.editors" :key="user.id" class="doc-members__row">
              <SlAvatar :name="user.name" size="sm" />
              <span class="doc-members__name">{{ user.name }}</span>
              <span class="doc-members__role doc-members__role--edit">可编辑</span>
            </div>
          </section>

          <section v-if="data.viewers.length" class="doc-members__section">
            <h4 class="doc-members__section-title">
              可查看 {{ data.viewers.length }}
            </h4>
            <div v-for="user in data.viewers" :key="user.id" class="doc-members__row">
              <SlAvatar :name="user.name" :src="user.avatarUrl" size="sm" />
              <span class="doc-members__name">{{ user.name }}</span>
              <span class="doc-members__role">可查看</span>
            </div>
          </section>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.doc-members__backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(15 23 42 / 35%);
}
.doc-members {
  width: min(400px, calc(100vw - 24px));
  max-height: min(70vh, 560px);
  background: var(--iwiki-card, #fff);
  border-radius: 12px;
  box-shadow: 0 16px 48px rgb(15 23 42 / 22%);
  display: flex;
  flex-direction: column;
  padding: 1rem;
  box-sizing: border-box;
  overflow-y: auto;
}
.doc-members__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.5rem;
}
.doc-members__title { margin: 0; font-size: 1rem; font-weight: 600; }
.doc-members__close {
  border: none;
  background: none;
  font-size: 1.25rem;
  line-height: 1;
  cursor: pointer;
  color: var(--iwiki-muted-fg, #6b7280);
  padding: 0.25rem;
}
.doc-members__close:hover { color: var(--iwiki-fg, #111827); }
.doc-members__state {
  padding: 1.5rem 0;
  text-align: center;
  color: var(--iwiki-muted-fg, #6b7280);
  font-size: 0.875rem;
}
.doc-members__error { color: var(--iwiki-danger, #f54a45); }
.doc-members__hint {
  margin: 0 0 0.75rem;
  padding: 0.5rem 0.625rem;
  border-radius: 8px;
  background: var(--iwiki-muted, #f3f4f6);
  color: var(--iwiki-fg-secondary, #374151);
  font-size: 0.75rem;
  line-height: 1.5;
}
.doc-members__section { margin-bottom: 1rem; }
.doc-members__section-title {
  margin: 0 0 0.35rem;
  font-size: 0.6875rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--iwiki-muted-fg, #6b7280);
}
.doc-members__row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.35rem 0;
}
.doc-members__avatar {
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 0.6875rem;
  background: var(--iwiki-muted, #f3f4f6);
  color: var(--iwiki-fg-secondary, #374151);
}
.doc-members__avatar--all {
  background: rgb(37 99 235 / 12%);
  color: var(--iwiki-primary, #2563eb);
}
.doc-members__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.8125rem;
}
.doc-members__role {
  flex: none;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg, #6b7280);
}
.doc-members__role--edit { color: var(--iwiki-primary, #2563eb); }
</style>

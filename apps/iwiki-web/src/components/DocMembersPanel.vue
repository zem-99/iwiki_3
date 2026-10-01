<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api } from '@/services/api';
import { useWikiStore } from '@/stores/wiki';
import type { PagePresencePeer } from '@/composables/wiki/usePagePresence';

const props = defineProps<{ pageId: string; open: boolean; peers?: PagePresencePeer[] }>();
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

/** 是否接入了实时在线通道（共享协同文档）；无通道时隐藏「正在编辑/正在查看」分块 */
const hasPresence = computed(() => props.peers !== undefined);
/** 按用户去重：同一人同时有查看/编辑连接时，编辑态优先 */
const livePeers = computed(() => {
  const map = new Map<string, PagePresencePeer>();
  for (const p of props.peers ?? []) {
    const prev = map.get(p.id);
    if (!prev || (p.state === 'editing' && prev.state !== 'editing')) map.set(p.id, p);
  }
  return [...map.values()];
});
/** 正在编辑 = 光标落入编辑区（focusin）的在线用户 */
const liveEditing = computed(() => livePeers.value.filter((p) => p.state === 'editing'));
/** 正在查看 = 全部在线用户（含正在编辑者） */
const liveViewing = computed(() => livePeers.value);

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

          <section v-if="hasPresence" class="doc-members__section">
            <h4 class="doc-members__section-title">正在编辑 {{ liveEditing.length }}</h4>
            <div v-for="u in liveEditing" :key="u.id" class="doc-members__row">
              <SlAvatar :name="u.name" :src="u.avatarUrl" size="sm" />
              <span class="doc-members__name">{{ u.name }}</span>
              <span class="doc-members__role doc-members__role--edit">编辑中</span>
            </div>
            <p v-if="!liveEditing.length" class="doc-members__empty">暂无</p>
          </section>

          <section class="doc-members__section">
            <h4 class="doc-members__section-title">
              编辑过 {{ data.editors.length }}
            </h4>
            <div v-for="user in data.editors" :key="user.id" class="doc-members__row">
              <SlAvatar :name="user.name" size="sm" />
              <span class="doc-members__name">{{ user.name }}</span>
              <span v-if="user.id === data.owner.id" class="doc-members__role">创建者</span>
              <span v-else class="doc-members__role doc-members__role--edit">编辑过</span>
            </div>
          </section>

          <section v-if="hasPresence" class="doc-members__section">
            <h4 class="doc-members__section-title">正在查看 {{ liveViewing.length }}</h4>
            <div v-for="u in liveViewing" :key="u.id" class="doc-members__row">
              <SlAvatar :name="u.name" :src="u.avatarUrl" size="sm" />
              <span class="doc-members__name">{{ u.name }}</span>
              <span
                class="doc-members__role"
                :class="{ 'doc-members__role--edit': u.state === 'editing' }"
              >{{ u.state === 'editing' ? '编辑中' : '查看中' }}</span>
            </div>
            <p v-if="!liveViewing.length" class="doc-members__empty">暂无</p>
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
.doc-members__empty {
  margin: 0;
  padding: 0.25rem 0;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg, #9ca3af);
}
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

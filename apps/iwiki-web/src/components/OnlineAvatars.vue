<script setup lang="ts">
import { computed } from 'vue';
import type { PagePresencePeer } from '@/composables/wiki/usePagePresence';

const props = defineProps<{
  peers: PagePresencePeer[];
  connected?: boolean;
}>();

defineEmits<{ openMembers: [] }>();

/** 按用户去重：编辑态（光标在编辑区）排前；每个人只保留一个头像 */
const shown = computed(() => {
  const byUser = new Map<string, PagePresencePeer>();
  for (const p of props.peers) {
    const prev = byUser.get(p.id);
    if (!prev || (p.state === 'editing' && prev.state !== 'editing')) byUser.set(p.id, p);
  }
  return [...byUser.values()].slice(0, 8);
});

function initial(name: string): string {
  return (name || '?').trim().slice(0, 1).toUpperCase();
}
</script>

<template>
  <button
    type="button"
    class="online-avatars"
    :class="{ 'online-avatars--on': connected }"
    :title="peers.length ? `在线 ${peers.length} 人` : '在线状态'"
    :aria-label="peers.length ? `在线 ${peers.length} 人，点击查看成员` : '在线状态，点击查看成员'"
    @click="$emit('openMembers')"
  >
    <span class="online-avatars__dot" :title="connected ? '已连接' : '连接中…'" />
    <span v-if="shown.length" class="online-avatars__stack">
      <span
        v-for="p in shown"
        :key="p.id"
        class="online-avatars__avatar"
        :class="{ 'online-avatars__avatar--editing': p.state === 'editing' }"
        :style="{ background: p.color }"
        :title="`${p.name}${p.state === 'editing' ? ' · 正在编辑' : ' · 正在查看'}`"
      >
        <span v-if="p.avatarUrl" class="online-avatars__img-wrap">
          <img :src="p.avatarUrl" :alt="p.name" class="online-avatars__img" />
        </span>
        <span v-else>{{ initial(p.name) }}</span>
      </span>
    </span>
    <span v-else class="online-avatars__empty">在线</span>
  </button>
</template>

<style scoped>
.online-avatars {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.2rem 0.5rem;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--iwiki-fg-secondary, #374151);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.online-avatars:hover {
  background: var(--iwiki-muted, #f3f4f6);
  border-color: var(--iwiki-border-subtle, #e5e7eb);
}
.online-avatars__dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #cbd5e1;
  flex: none;
}
.online-avatars--on .online-avatars__dot {
  background: #16a34a;
  box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.15);
}
.online-avatars__stack {
  display: inline-flex;
  align-items: center;
}
.online-avatars__avatar {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-left: -6px;
  border-radius: 999px;
  border: 2px solid var(--iwiki-card, #fff);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  overflow: hidden;
}
.online-avatars__avatar:first-child { margin-left: 0; }
.online-avatars__avatar--editing::after {
  content: '';
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #16a34a;
  border: 2px solid var(--iwiki-card, #fff);
}
.online-avatars__img-wrap { width: 100%; height: 100%; }
.online-avatars__img { width: 100%; height: 100%; object-fit: cover; display: block; }
.online-avatars__empty { font-size: 12px; color: var(--iwiki-muted-fg, #6b7280); }
</style>

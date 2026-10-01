<script setup lang="ts">
import { computed } from 'vue';

export interface CollabPeerView {
  clientId: number;
  id: string;
  name: string;
  color: string;
  avatarUrl?: string;
}

const props = defineProps<{
  connected: boolean;
  synced: boolean;
  peers: CollabPeerView[];
}>();

const statusText = computed(() => {
  if (!props.connected) return '连接中…';
  if (!props.synced) return '同步中…';
  return props.peers.length ? `${props.peers.length} 人协同中` : '仅我一人';
});

function initial(name: string): string {
  return (name || '?').trim().slice(0, 1).toUpperCase();
}
</script>

<template>
  <div class="collab-presence" :class="{ 'collab-presence--on': connected && synced }">
    <span class="collab-presence__dot" :title="statusText" />
    <span class="collab-presence__text">{{ statusText }}</span>
    <span v-if="peers.length" class="collab-presence__avatars">
      <span
        v-for="peer in peers"
        :key="peer.clientId"
        class="collab-presence__avatar"
        :style="{ background: peer.color }"
        :title="peer.name"
      >
        <img v-if="peer.avatarUrl" :src="peer.avatarUrl" :alt="peer.name" class="collab-presence__img" />
        <template v-else>{{ initial(peer.name) }}</template>
      </span>
    </span>
  </div>
</template>

<style scoped>
.collab-presence {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 12px;
  color: var(--sl-color-text-secondary, #64748b);
  user-select: none;
}

.collab-presence__dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #cbd5e1;
}

.collab-presence--on .collab-presence__dot {
  background: #16a34a;
  box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.15);
}

.collab-presence__avatars {
  display: inline-flex;
  align-items: center;
}

.collab-presence__avatar {
  width: 20px;
  height: 20px;
  margin-left: -6px;
  border-radius: 999px;
  border: 2px solid #fff;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  line-height: 16px;
  text-align: center;
  overflow: hidden;
}
.collab-presence__img { width: 100%; height: 100%; object-fit: cover; display: block; }
</style>

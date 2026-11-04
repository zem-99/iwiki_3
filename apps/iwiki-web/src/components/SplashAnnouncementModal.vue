<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { announcementApi, type SplashAnnouncement } from '@/services/announcement-api';

const pending = ref<SplashAnnouncement[]>([]);
const index = ref(0);
const current = computed(() => pending.value[index.value]);
const versionKey = (item: SplashAnnouncement) => `iwiki.splash-announcement.${item.id}`;

function wasSeen(item: SplashAnnouncement): boolean {
  if (item.displayMode === 'every_visit') return false;
  try { return localStorage.getItem(versionKey(item)) === item.updatedAt; }
  catch { return false; }
}

function markSeen(item: SplashAnnouncement): void {
  if (item.displayMode !== 'once_per_version') return;
  try { localStorage.setItem(versionKey(item), item.updatedAt); }
  catch { /* 存储不可用时仅保证本次页面不再重复展示 */ }
}

function dismiss() {
  if (!current.value) return;
  markSeen(current.value);
  pending.value.splice(index.value, 1);
  if (index.value >= pending.value.length) index.value = Math.max(0, pending.value.length - 1);
}

onMounted(async () => {
  try {
    const { items } = await announcementApi.active();
    pending.value = items.filter((item) => !wasSeen(item));
  } catch { /* 公告不可用时不影响主界面 */ }
});
</script>

<template>
  <SlModal
    v-if="current"
    :model-value="true"
    :title="current.title"
    width="560px"
    @update:model-value="dismiss"
  >
    <div class="splash-announcement__content">{{ current.content }}</div>
    <p v-if="pending.length > 1" class="splash-announcement__progress">{{ index + 1 }} / {{ pending.length }}</p>
    <template #footer>
      <SlButton @click="dismiss">{{ index + 1 < pending.length ? '下一条' : '知道了' }}</SlButton>
    </template>
  </SlModal>
</template>

<style scoped>
.splash-announcement__content { max-height: min(55vh, 520px); overflow-y: auto; color: var(--iwiki-fg); font-size: 15px; line-height: 1.9; white-space: pre-wrap; overflow-wrap: anywhere; }
.splash-announcement__progress { margin: 16px 0 0; color: var(--iwiki-muted-fg); font-size: 12px; text-align: center; }
</style>

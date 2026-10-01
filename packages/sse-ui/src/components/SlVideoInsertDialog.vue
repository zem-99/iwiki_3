<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import SlButton from './SlButton.vue';
import SlInput from './SlInput.vue';
import SlModal from './SlModal.vue';
import { verifyVideoReference, type VideoReferenceVerification } from '../markdown/video-embed';

const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  insert: [videoID: number];
}>();

const reference = ref('');
const checking = ref(false);
const verification = ref<VideoReferenceVerification | null>(null);
const verifiedReference = ref('');
let checkToken = 0;
let checkTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => props.modelValue,
  async (visible) => {
    if (!visible) return;
    reference.value = '';
    verification.value = null;
    verifiedReference.value = '';
    await nextTick();
    document.querySelector<HTMLInputElement>('.sl-video-dialog input')?.focus();
  },
);

watch(reference, (value) => {
  if (checkTimer) clearTimeout(checkTimer);
  verification.value = null;
  verifiedReference.value = '';
  const text = value.trim();
  if (!text) return;
  checkTimer = setTimeout(() => {
    if (reference.value.trim() === text) void check();
  }, 350);
});

onBeforeUnmount(() => {
  if (checkTimer) clearTimeout(checkTimer);
});

function close() {
  emit('update:modelValue', false);
}

async function check() {
  const value = reference.value.trim();
  if (!value) {
    verification.value = null;
    verifiedReference.value = '';
    return;
  }

  const token = ++checkToken;
  checking.value = true;
  try {
    const result = await verifyVideoReference(value);
    if (token !== checkToken) return;
    verification.value = result;
    verifiedReference.value = value;
  } finally {
    if (token === checkToken) checking.value = false;
  }
}

async function insert() {
  const value = reference.value.trim();
  if (!value || checking.value) return;
  if (!verification.value || verifiedReference.value !== value) {
    await check();
  }
  if (!verification.value?.ok || checking.value) return;
  emit('insert', verification.value.videoID);
  close();
}
</script>

<template>
  <SlModal :model-value="modelValue" title="插入集市视频" width="480px" @update:model-value="emit('update:modelValue', $event)">
    <form class="sl-video-dialog" @submit.prevent="insert">
      <SlInput
        ref="input"
        v-model="reference"
        label="视频链接或 ID"
        placeholder="https://ssemarket.cn/new/video/8 或 8"
        :error="verification && !verification.ok ? verification.message : ''"
      />
      <p class="sl-video-dialog__hint">
        支持集市视频 ID、视频页链接和 /new 视频页链接。插入前会确认视频存在。
      </p>
      <div v-if="checking" class="sl-video-dialog__status">正在确认视频…</div>
      <div v-else-if="verification?.ok" class="sl-video-dialog__preview">
        <strong>集市视频 #{{ verification.videoID }}</strong>
        <span v-if="verification.title">{{ verification.title }}</span>
      </div>
    </form>
    <template #footer>
      <SlButton variant="secondary" @click="close">取消</SlButton>
      <SlButton :disabled="checking" :loading="checking" @click="insert">插入视频</SlButton>
    </template>
  </SlModal>
</template>

<style scoped>
.sl-video-dialog__hint {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--sl-text-secondary, #64748b);
}

.sl-video-dialog__status,
.sl-video-dialog__preview {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  font-size: 13px;
}

.sl-video-dialog__status {
  color: var(--sl-text-secondary, #475569);
  background: var(--sl-bg-muted, #f8fafc);
}

.sl-video-dialog__preview {
  display: flex;
  flex-direction: column;
  gap: 3px;
  color: var(--sl-text-primary, #0f172a);
  background: var(--sl-primary-50, #eef2ff);
}
</style>

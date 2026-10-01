<script setup lang="ts">
import { ref, watch } from 'vue';
import { api } from '@/services/api';
import type { SpaceQuotaInfo } from '@/types/space-quota';

/** 空间配额弹窗：读取/设置/取消配额，侧栏右键与知识库页按钮共用 */
const props = defineProps<{
  modelValue: boolean;
  spaceId: string;
  spaceName: string;
}>();
const emit = defineEmits<{ 'update:modelValue': [boolean] }>();

const info = ref<SpaceQuotaInfo | null>(null);
const loading = ref(false);
const saving = ref(false);
const maxPages = ref('');
const maxBytesMb = ref('');

/** 空字符串 = 不限；非法输入返回 'invalid' */
function parseInput(value: string): number | null | 'invalid' {
  const text = value.trim();
  if (!text) return null;
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0) return 'invalid';
  return n;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

async function load() {
  if (!props.spaceId) return;
  loading.value = true;
  info.value = null;
  try {
    const data = await api.getSpaceQuota(props.spaceId);
    info.value = data;
    maxPages.value = data.limits.maxPages === null ? '' : String(data.limits.maxPages);
    maxBytesMb.value =
      data.limits.maxBytes === null
        ? ''
        : String(Math.round((data.limits.maxBytes / 1024 / 1024) * 100) / 100);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '读取空间配额失败');
    emit('update:modelValue', false);
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.modelValue, props.spaceId] as const,
  ([open]) => {
    if (open) {
      maxPages.value = '';
      maxBytesMb.value = '';
      void load();
    }
  },
  { immediate: true }
);

async function submit() {
  if (!props.spaceId) return;
  const pages = parseInput(maxPages.value);
  const bytesMb = parseInput(maxBytesMb.value);
  if (pages === 'invalid' || bytesMb === 'invalid') {
    window.alert('文档数与存储上限请填写非负数字；留空表示不限。');
    return;
  }
  saving.value = true;
  try {
    info.value = await api.setSpaceQuota(props.spaceId, {
      maxPages: pages === null ? null : Math.floor(pages),
      maxBytes: bytesMb === null ? null : Math.round(bytesMb * 1024 * 1024),
    });
    emit('update:modelValue', false);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '保存空间配额失败');
  } finally {
    saving.value = false;
  }
}

async function clearLimits() {
  if (!props.spaceId) return;
  saving.value = true;
  try {
    info.value = await api.clearSpaceQuota(props.spaceId);
    maxPages.value = '';
    maxBytesMb.value = '';
    emit('update:modelValue', false);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '取消空间配额失败');
  } finally {
    saving.value = false;
  }
}

const hasLimits = () =>
  Boolean(info.value && (info.value.limits.maxPages !== null || info.value.limits.maxBytes !== null));
</script>

<template>
  <SlModal
    :model-value="modelValue"
    title="空间配额"
    width="460px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <p class="quota-dialog__hint">
      「{{ spaceName }}」及其全部子空间的文档都计入该配额；两项留空表示不限。
    </p>
    <p v-if="loading" class="quota-dialog__hint">读取中…</p>
    <template v-else>
      <p class="quota-dialog__hint">
        当前用量：{{ info?.usage.pages ?? 0 }} 篇 · {{ formatBytes(info?.usage.bytes ?? 0) }}
      </p>
      <SlInput v-model="maxPages" label="文档数上限（篇）" placeholder="留空 = 不限" />
      <SlInput v-model="maxBytesMb" label="存储上限（MB）" placeholder="留空 = 不限" />
      <p v-if="info?.inherited.length" class="quota-dialog__hint">
        上级配额：
        <template v-for="item in info.inherited" :key="item.spaceId">
          {{ item.spaceName }}（已用 {{ item.usage.pages }} 篇<template
            v-if="item.limits.maxPages !== null"
          >，上限 {{ item.limits.maxPages }} 篇</template><template
            v-if="item.limits.maxBytes !== null"
          >，{{ formatBytes(item.limits.maxBytes) }}</template>）
        </template>
      </p>
    </template>
    <template #footer>
      <SlButton variant="secondary" @click="emit('update:modelValue', false)">取消</SlButton>
      <SlButton
        v-if="hasLimits()"
        variant="secondary"
        :disabled="saving"
        @click="clearLimits"
      >
        取消配额
      </SlButton>
      <SlButton :disabled="loading || saving" @click="submit">保存</SlButton>
    </template>
  </SlModal>
</template>

<style scoped>
.quota-dialog__hint {
  margin: 0 0 0.6rem;
  font-size: 0.78rem;
  color: var(--iwiki-muted-fg);
  line-height: 1.5;
}
</style>

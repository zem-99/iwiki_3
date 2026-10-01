<script setup lang="ts">
import { ref, watch } from 'vue';
import { api } from '@/services/api';
import type { PageCommentLimits } from '@/types/comment';

/** 文档作者/管理员调整本页评论与批注上限 */
const props = defineProps<{
  modelValue: boolean;
  pageId: string;
  limits: PageCommentLimits;
  usage: { comments: number; annotations: number };
}>();
const emit = defineEmits<{
  'update:modelValue': [boolean];
  saved: [PageCommentLimits];
}>();

const maxComments = ref('');
const maxAnnotations = ref('');
const saving = ref(false);
const error = ref<string | null>(null);

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return;
    maxComments.value = String(props.limits.maxComments);
    maxAnnotations.value = String(props.limits.maxAnnotations);
    error.value = null;
  },
  { immediate: true }
);

async function submit() {
  const comments = Number(maxComments.value);
  const annotations = Number(maxAnnotations.value);
  if (!Number.isFinite(comments) || !Number.isFinite(annotations) || comments < 1 || annotations < 1) {
    error.value = '请填写大于 0 的数字';
    return;
  }
  saving.value = true;
  error.value = null;
  try {
    const data = await api.setPageCommentLimits(props.pageId, {
      maxComments: comments,
      maxAnnotations: annotations,
    });
    emit('saved', data.limits);
    emit('update:modelValue', false);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <SlModal
    :model-value="modelValue"
    title="评论与批注上限"
    width="440px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <p class="limit-dialog__hint">
      达到上限后读者将无法再发表评论/批注（已有内容不会删除，只是超出上限的部分不再显示）。
      评论可设 50–5000，批注可设 100–10000，超出范围会按边界值保存。
    </p>
    <p class="limit-dialog__usage">
      当前用量：评论 {{ usage.comments }} 条 · 批注 {{ usage.annotations }} 条
    </p>
    <SlInput v-model="maxComments" label="评论上限（条）" />
    <SlInput v-model="maxAnnotations" label="批注上限（条）" />
    <p v-if="error" class="limit-dialog__error">{{ error }}</p>
    <template #footer>
      <SlButton variant="secondary" @click="emit('update:modelValue', false)">取消</SlButton>
      <SlButton :disabled="saving" @click="submit">{{ saving ? '保存中…' : '保存' }}</SlButton>
    </template>
  </SlModal>
</template>

<style scoped>
.limit-dialog__hint {
  margin: 0 0 0.5rem;
  font-size: 0.76rem;
  color: var(--iwiki-muted-fg);
  line-height: 1.5;
}
.limit-dialog__usage {
  margin: 0 0 0.6rem;
  font-size: 0.78rem;
  color: var(--iwiki-fg);
}
.limit-dialog__error {
  margin: 0.4rem 0 0;
  font-size: 0.76rem;
  color: var(--iwiki-danger, #b91c1c);
}
</style>

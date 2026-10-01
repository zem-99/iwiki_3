<script setup lang="ts">
import { ref, watch } from 'vue';
import type { SelectionInfo } from '@/types/comment';

/** 批注编辑框：新增（带选区）与编辑（带已有批注）共用 */
const props = defineProps<{
  modelValue: boolean;
  selection?: SelectionInfo | null;
  /** 编辑已有批注时的原内容 */
  initialBody?: string;
  /** 是否只能查看（例如发布者的批注） */
  readonly?: boolean;
}>();
const emit = defineEmits<{
  'update:modelValue': [boolean];
  submit: [string];
}>();

const body = ref('');

watch(
  () => props.modelValue,
  (open) => {
    if (open) body.value = props.initialBody ?? '';
  }
);

function submit() {
  const text = body.value.trim();
  if (!text) return;
  emit('submit', text);
}
</script>

<template>
  <SlModal
    :model-value="modelValue"
    :title="readonly ? '查看批注' : initialBody !== undefined ? '编辑批注' : '添加批注'"
    width="520px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <p v-if="selection" class="anno-editor__quote">选中：{{ selection.text }}</p>
    <SlTextarea
      v-model="body"
      :rows="5"
      :readonly="readonly"
      placeholder="写下你的批注（支持 Markdown）"
    />
    <template #footer>
      <SlButton variant="secondary" @click="emit('update:modelValue', false)">
        {{ readonly ? '关闭' : '取消' }}
      </SlButton>
      <SlButton v-if="!readonly" :disabled="!body.trim()" @click="submit">保存</SlButton>
    </template>
  </SlModal>
</template>

<style scoped>
.anno-editor__quote {
  margin: 0 0 0.6rem;
  padding: 0.35rem 0.6rem;
  border-left: 3px solid var(--iwiki-primary-border);
  background: var(--iwiki-primary-soft);
  font-size: 0.78rem;
  color: var(--iwiki-muted-fg);
  overflow-wrap: anywhere;
}
</style>

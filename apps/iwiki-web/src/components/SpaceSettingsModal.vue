<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { WikiSpace } from '@/stores/wiki';
import { useWikiStore } from '@/stores/wiki';

/**
 * 空间设置：名称 / 空间介绍 / 全员可编辑（开放共建）。
 *
 * 空间介绍是给「人 + AI」双重读的：网页端在空间首页与侧栏悬浮提示展示，
 * AI（网页 Agent / MCP list_spaces）靠它判断「该把内容发到哪个空间」。
 * 全员可编辑仅对共享空间有意义：开启后任何登录用户都能编辑空间内 public 文档
 * （公共知识库开放共建）；个人空间不显示该开关。
 */
const props = defineProps<{ space: WikiSpace }>();
const emit = defineEmits<{ close: []; saved: [space: WikiSpace] }>();

const wiki = useWikiStore();
const name = ref(props.space.name);
const description = ref(props.space.description);
const openEdit = ref(Boolean(props.space.openEdit));
const saving = ref(false);
const error = ref('');

watch(
  () => props.space.id,
  () => {
    name.value = props.space.name;
    description.value = props.space.description;
    openEdit.value = Boolean(props.space.openEdit);
  }
);

const dirty = computed(
  () =>
    name.value.trim() !== props.space.name ||
    description.value !== props.space.description ||
    openEdit.value !== Boolean(props.space.openEdit)
);

async function save() {
  if (!name.value.trim()) {
    error.value = '空间名称不能为空';
    return;
  }
  saving.value = true;
  error.value = '';
  try {
    const space = await wiki.updateSpace(props.space.id, {
      name: name.value.trim(),
      description: description.value,
      openEdit: openEdit.value,
    });
    emit('saved', space);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <SlModal
    :model-value="true"
    title="空间设置"
    width="480px"
    @update:model-value="!$event && emit('close')"
  >
    <div class="space-settings">
      <label class="space-settings__field">
        <span class="space-settings__label">空间名称</span>
        <SlInput v-model="name" placeholder="空间名称" />
      </label>

      <label class="space-settings__field">
        <span class="space-settings__label">空间介绍</span>
        <textarea
          v-model="description"
          class="space-settings__textarea"
          rows="3"
          maxlength="500"
          placeholder="这个空间收什么、不收什么、谁能维护——人和 AI 都靠它判断内容该放哪。"
        />
        <span class="space-settings__hint">
          展示在空间首页与侧栏悬浮提示；AI 助手与 MCP 客户端也会读取它来理解空间定位。
        </span>
      </label>

      <label v-if="!space.isPersonal" class="space-settings__toggle">
        <input v-model="openEdit" type="checkbox" />
        <span class="space-settings__toggle-text">
          <strong>全员可编辑（开放共建）</strong>
          <small>任何登录用户都可以编辑本空间内的公开文档，适合公共知识库这类全员共建场景。</small>
        </span>
      </label>

      <p v-if="error" class="space-settings__error">{{ error }}</p>
    </div>

    <template #footer>
      <SlButton variant="secondary" @click="emit('close')">取消</SlButton>
      <SlButton :disabled="saving || !dirty" @click="save">{{ saving ? '保存中…' : '保存' }}</SlButton>
    </template>
  </SlModal>
</template>

<style scoped>
.space-settings {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
.space-settings__field {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
}
.space-settings__label {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--iwiki-fg);
}
.space-settings__textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 0.5rem 0.625rem;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius);
  background: #fff;
  color: var(--iwiki-fg);
  font: inherit;
  font-size: 0.875rem;
  line-height: 1.6;
  resize: vertical;
}
.space-settings__textarea:focus {
  outline: 2px solid var(--iwiki-primary);
  outline-offset: -1px;
}
.space-settings__hint {
  font-size: 0.75rem;
  line-height: 1.6;
  color: var(--iwiki-muted-fg);
}
.space-settings__toggle {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  padding: 0.625rem 0.75rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  cursor: pointer;
}
.space-settings__toggle input {
  margin-top: 0.2rem;
  accent-color: var(--iwiki-primary);
}
.space-settings__toggle-text {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
}
.space-settings__toggle-text strong {
  font-size: 0.8125rem;
  color: var(--iwiki-fg);
}
.space-settings__toggle-text small {
  font-size: 0.75rem;
  line-height: 1.6;
  color: var(--iwiki-muted-fg);
}
.space-settings__error {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--iwiki-danger, #b91c1c);
}
</style>

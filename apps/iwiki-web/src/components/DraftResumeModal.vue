<script setup lang="ts">
import { computed } from 'vue';
import { SlButton, SlModal } from '@sse/ui';
import { useDraftResumeChoice } from '@/composables/wiki/useDraftResumeChoice';
import { formatLocalDraftTime } from '@/services/local-draft';
import { PAGE_TYPE_OPTIONS } from '@/types/page-type';

const choice = useDraftResumeChoice();

const typeLabel = computed(() => {
  const t = choice.info.value?.pageType;
  if (!t) return '';
  return PAGE_TYPE_OPTIONS.find((o) => o.type === t)?.label ?? '';
});
const savedLabel = computed(() => {
  const savedAt = choice.info.value?.savedAt;
  return savedAt ? formatLocalDraftTime(savedAt) : '';
});
</script>

<template>
  <SlModal
    :model-value="choice.visible.value"
    title="检测到未发布的草稿"
    width="440px"
    @update:model-value="choice.finish('cancel')"
  >
    <p class="draft-resume__line">
      草稿<span class="draft-resume__title">《{{ choice.info.value?.title || '未命名文档' }}》</span>
      <template v-if="typeLabel">（{{ typeLabel }}）</template>
      保存在本浏览器<template v-if="savedLabel">，最后保存于 {{ savedLabel }}</template>。
    </p>
    <p class="draft-resume__hint">可以回到草稿继续编辑，或放弃它并新建其他文档。放弃后草稿不可恢复。</p>
    <template #footer>
      <SlButton variant="danger" size="sm" class="draft-resume__discard" @click="choice.finish('discard')">
        放弃草稿并新建
      </SlButton>
      <SlButton variant="secondary" size="sm" @click="choice.finish('cancel')">取消</SlButton>
      <SlButton size="sm" @click="choice.finish('resume')">回到草稿</SlButton>
    </template>
  </SlModal>
</template>

<style scoped>
.draft-resume__line {
  margin: 0 0 8px;
  line-height: 1.7;
}
.draft-resume__title {
  font-weight: 600;
}
.draft-resume__hint {
  margin: 0;
  color: var(--sl-text-secondary, #64748b);
  font-size: 13px;
  line-height: 1.7;
}
.draft-resume__discard {
  margin-right: auto;
}
</style>

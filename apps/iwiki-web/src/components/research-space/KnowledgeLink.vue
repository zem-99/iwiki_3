<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { apiUrl } from '@/config/api-base';
import { getToken } from '@/services/api';
import type { KnowledgeRefType, KnowledgeTargetDto } from '@/types/research-space';
import { knowledgeHref } from './knowledge-link';

const props = defineProps<{
  type?: KnowledgeRefType;
  refKey?: string;
  label?: string;
  target?: KnowledgeTargetDto | null;
}>();

const resolved = ref<KnowledgeTargetDto | null>(props.target ?? null);
const displayLabel = computed(() => props.target?.label || resolved.value?.label || props.label || props.refKey || '');
const href = computed(() => knowledgeHref(props.target ?? resolved.value));

watch(() => props.target, (value) => { resolved.value = value ?? null; });

onMounted(async () => {
  if (props.target || !props.type || !props.refKey) return;
  const params = new URLSearchParams({ type: props.type, key: props.refKey });
  if (props.label) params.set('label', props.label);
  const headers = new Headers({ Accept: 'application/json' });
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  try {
    const response = await fetch(apiUrl(`/research-space/knowledge-refs/resolve?${params.toString()}`), { headers });
    if (!response.ok) return;
    const dto = await response.json() as KnowledgeTargetDto;
    if (dto && typeof dto.clickable === 'boolean' && typeof dto.label === 'string') resolved.value = dto;
  } catch {
    // Keep the visible term as plain text whenever resolution is unavailable.
  }
});
</script>

<template>
  <RouterLink v-if="href" class="knowledge-link" :to="href">{{ displayLabel }}</RouterLink>
  <span v-else class="knowledge-link knowledge-link--plain">{{ displayLabel }}</span>
</template>

<style scoped>
.knowledge-link { display: inline-flex; max-width: 100%; align-items: center; padding: .22rem .55rem; border: 1px solid var(--iwiki-border); border-radius: 999px; background: var(--iwiki-bg-subtle, #f8fafc); color: var(--iwiki-fg-secondary); font-size: .78rem; line-height: 1.4; text-decoration: none; overflow-wrap: anywhere; }
.knowledge-link[href] { border-color: color-mix(in srgb, var(--iwiki-primary, #3976d2) 24%, var(--iwiki-border)); background: var(--iwiki-primary-soft, #eef5ff); color: var(--iwiki-primary, #3976d2); }
.knowledge-link[href]:hover { text-decoration: underline; }
</style>

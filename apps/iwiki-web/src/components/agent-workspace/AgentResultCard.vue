<script setup lang="ts">
import type { AgentId, Resource } from './types';
import { agentById } from './catalog';
import AgentIcon from './AgentIcon.vue';
defineProps<{ result: Resource }>();
defineEmits<{ preview: [result: Resource]; source: [id: AgentId] }>();
</script>
<template><article class="aw-result"><div class="aw-result-kind"><AgentIcon name="file" :size="16" /><span>{{ result.kind }}</span><small>模拟资料</small></div><h4>{{ result.title }}</h4><p>{{ result.description }}</p><footer><button class="aw-source" :style="{ '--agent-color': agentById(result.agent).color }" @click="$emit('source', result.agent)"><i />{{ agentById(result.agent).short }}</button><button class="aw-preview-button" @click="$emit('preview', result)">查看详情 <AgentIcon name="arrow" :size="13" /></button></footer></article></template>

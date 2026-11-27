<script setup lang="ts">
import { ref } from 'vue';
import { STATUS_LABEL } from './catalog';
import type { Agent, Task } from './types';
import AgentIcon from './AgentIcon.vue';
defineProps<{ agent: Agent; task: Task; single?: boolean }>();
defineEmits<{ prompt: [text: string]; retry: [] }>();
const expanded = ref(true);
</script>
<template>
  <section class="aw-detail" :style="{ '--agent-color': agent.color }"><button class="aw-detail-heading" :aria-expanded="expanded" @click="expanded = !expanded"><span class="aw-avatar"><AgentIcon :name="agent.icon" /></span><span><strong>{{ agent.name }}</strong><small>{{ agent.en }}</small></span><AgentIcon name="chevron" :size="15" :style="{ transform: expanded ? 'rotate(90deg)' : '' }" /></button>
    <div class="aw-detail-collapse" :class="{ expanded }"><div class="aw-detail-body"><p>{{ agent.description }}</p><div class="aw-capabilities"><span v-for="cap in agent.capabilities" :key="cap">{{ cap }}</span></div><div class="aw-detail-status"><span>当前状态</span><b :class="'is-' + task.status">{{ STATUS_LABEL[task.status] }}</b></div><template v-if="task.task"><h4>本次收到的任务</h4><p>{{ task.task }}</p><p class="aw-detail-progress">{{ task.progress }}</p><div v-if="task.status === 'returned'" class="aw-detail-summary"><strong>{{ task.count }} 条模拟资料</strong><p>{{ task.summary }}</p></div><button v-if="task.status === 'failed'" class="aw-text-button" @click="$emit('retry')">重试任务 →</button></template><div v-if="single" class="aw-detail-prompts"><h4>可以试着问</h4><button v-for="prompt in agent.prompts" :key="prompt" @click="$emit('prompt', prompt)">{{ prompt }} <span>↗</span></button></div></div></div>
  </section>
</template>

<script setup lang="ts">
import { AGENTS, STATUS_LABEL } from './catalog';
import type { AgentId, Task } from './types';
import AgentIcon from './AgentIcon.vue';
defineProps<{ tasks: Record<AgentId, Task>; selected?: AgentId; superState: string; busy: boolean }>();
defineEmits<{ select: [id: AgentId] }>();
const positions = [{ x: 70, y: 60 }, { x: 250, y: 60 }, { x: 70, y: 240 }, { x: 250, y: 240 }];
const active = (task: Task) => ['queued', 'searching', 'returned'].includes(task.status);
const path = (i: number) => `M160 150 L${positions[i]!.x} ${positions[i]!.y}`;
</script>
<template>
  <section class="aw-graph" aria-label="Agent 协作网络">
    <header><span><i class="aw-live-dot" :class="{ live: busy }" />协作星图</span><small>LIVE ORCHESTRATION</small></header>
    <div class="aw-graph-canvas">
      <svg class="aw-graph-lines" viewBox="0 0 320 300" preserveAspectRatio="none" aria-hidden="true">
        <circle cx="160" cy="150" r="104" fill="none" stroke="#98bbf6" stroke-opacity=".09" stroke-dasharray="2 7" />
        <circle cx="160" cy="150" r="65" fill="none" stroke="#98bbf6" stroke-opacity=".05" />
        <g v-for="(a, i) in AGENTS" :key="a.id" :class="['aw-connection', 'is-' + tasks[a.id].status]" :style="{ '--agent-color': a.color }">
          <path :d="path(i)" fill="none" :stroke="active(tasks[a.id]) ? a.color : '#263951'" :stroke-opacity="active(tasks[a.id]) ? .55 : .65" stroke-width="1" />
          <path v-if="['queued','searching'].includes(tasks[a.id].status)" :d="path(i)" class="aw-flow-line" fill="none" :stroke="a.color" stroke-width="2" stroke-dasharray="4 12" />
          <circle v-if="['queued','searching','returned'].includes(tasks[a.id].status)" r="3" :fill="a.color" class="aw-particle" :class="{ 'is-returning': tasks[a.id].status === 'returned' }" :style="{ offsetPath: `path('${path(i)}')` }" />
        </g>
      </svg>
      <div class="aw-super-node" :class="{ 'is-working': busy, 'is-done': superState === 'completed' }"><span class="aw-super-orbit" /><span class="aw-super-core"><AgentIcon name="spark" :size="29" /></span><strong>Super Agent</strong><small>{{ busy ? superState === 'synthesizing' ? '整合结果' : '智能调度中' : superState === 'completed' ? '协作完成' : '主调度中心' }}</small></div>
      <button v-for="(a, i) in AGENTS" :key="a.id" type="button" class="aw-graph-node" :class="['is-' + tasks[a.id].status, { 'is-selected': selected === a.id }]" :style="{ left: positions[i]!.x / 3.2 + '%', top: positions[i]!.y / 3 + '%', '--agent-color': a.color }" :aria-label="`${a.name}：${STATUS_LABEL[tasks[a.id].status]}，查看详情`" @click="$emit('select', a.id)">
        <span class="aw-node-disc"><AgentIcon :name="a.icon" :size="22" /><span v-if="tasks[a.id].status === 'returned'" class="aw-node-check"><AgentIcon name="check" :size="10" /></span></span>
        <strong>{{ a.short }}</strong><small>{{ STATUS_LABEL[tasks[a.id].status] }}</small>
      </button>
    </div>
    <footer><span><i />待命</span><span><i class="searching" />执行中</span><span><i class="returned" />已返回</span><span><i class="empty" />未找到</span></footer>
  </section>
</template>

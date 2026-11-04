<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { agentById } from './catalog';
import type { TimelineEntry } from './types';
const props = defineProps<{ entries: TimelineEntry[]; busy: boolean }>();
const list = ref<HTMLElement>();
watch(() => props.entries.length, async () => { await nextTick(); if (list.value) list.value.scrollTop = list.value.scrollHeight; });
</script>
<template>
  <section class="aw-timeline"><header class="aw-section-title"><h3>执行动态</h3><span>{{ busy ? '实时更新' : entries.length ? `${entries.length} 个事件` : '等待任务' }}</span></header>
    <div v-if="!entries.length" class="aw-timeline-empty"><span class="aw-timeline-empty-line" />每一次思考与协作，<br>都会在这里留下轨迹。</div>
    <div v-else ref="list" class="aw-timeline-list" role="log" aria-label="任务执行动态"><TransitionGroup name="aw-event"><div v-for="entry in entries" :key="entry.id" class="aw-timeline-entry" :style="{ '--event-color': entry.agent ? agentById(entry.agent).color : '#5787ef' }"><i /><time>{{ entry.time }}</time><p><b>{{ entry.agent ? agentById(entry.agent).short : 'Super Agent' }}</b><span>{{ entry.text }}</span></p></div></TransitionGroup></div>
  </section>
</template>

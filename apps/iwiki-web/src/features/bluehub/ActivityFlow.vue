<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, onUpdated, ref } from 'vue';
import type { ActivityOverviewItem } from './types';
const props = defineProps<{ activities: ActivityOverviewItem[] }>();
const host = ref<HTMLElement>();
const columns = ref(1);
const paths = ref<string[]>([]);
const size = ref({ width: 1, height: 1 });
let observer: ResizeObserver | undefined;
let frame = 0;
function position(index: number) {
  const row = Math.floor(index / columns.value);
  const column = index % columns.value;
  return { gridColumn: String(row % 2 ? columns.value - column : column + 1), gridRow: String(row + 1) };
}
function measure() {
  if (!host.value) return;
  const bounds = host.value.getBoundingClientRect();
  const count = Math.max(1, Math.min(4, Math.floor((bounds.width - 24) / 240)));
  if (columns.value !== count) { columns.value = count; void nextTick(schedule); return; }
  if (size.value.width !== (bounds.width || 1) || size.value.height !== (bounds.height || 1)) size.value = { width: bounds.width || 1, height: bounds.height || 1 };
  const cards = [...host.value.querySelectorAll<HTMLElement>('.activity-card')].map(item => item.getBoundingClientRect());
  if (!bounds.width) return;
  const lines: string[] = [];
  for (let i = 1; i < cards.length; i++) {
    const previous = cards[i - 1]!; const current = cards[i]!;
    const x1 = previous.left - bounds.left; const x2 = current.left - bounds.left;
    const y1 = previous.top + previous.height / 2 - bounds.top; const y2 = current.top + current.height / 2 - bounds.top;
    if (columns.value === 1) lines.push(`M ${x1 + previous.width / 2} ${previous.bottom - bounds.top} V ${current.top - bounds.top}`);
    else if (Math.abs(previous.top - current.top) < 3) {
      const right = current.left > previous.left;
      lines.push(`M ${right ? x1 + previous.width : x1} ${y1} H ${right ? x2 : x2 + current.width}`);
    } else {
      const right = Math.floor((i - 1) / columns.value) % 2 === 0;
      const from = right ? x1 + previous.width : x1; const to = right ? x2 + current.width : x2;
      const bend = right ? Math.max(from, to) + 12 : Math.min(from, to) - 12;
      lines.push(`M ${from} ${y1} H ${bend} V ${y2} H ${to}`);
    }
  }
  if (paths.value.join('|') !== lines.join('|')) paths.value = lines;
}
function schedule() {
  if (typeof requestAnimationFrame === 'undefined') { measure(); return; }
  cancelAnimationFrame(frame); frame = requestAnimationFrame(measure);
}
onMounted(() => { if (typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(schedule); if (host.value) observer.observe(host.value); } window.addEventListener('resize', schedule); void nextTick(schedule); });
onUpdated(schedule);
onBeforeUnmount(() => { observer?.disconnect(); window.removeEventListener('resize', schedule); if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(frame); });
</script>

<template>
  <div ref="host" class="activity-flow">
    <svg class="activity-connections" :viewBox="`0 0 ${size.width} ${size.height}`" preserveAspectRatio="none" aria-hidden="true"><path v-for="(path,index) in paths" :key="index" :d="path" /></svg>
    <ol class="activity-timeline" :style="{gridTemplateColumns:`repeat(${columns},minmax(0,1fr))`}"><li v-for="(activity,index) in props.activities" :key="activity.id" :style="position(index)"><RouterLink class="activity-card" :to="activity.sourceType==='archive' ? (activity.archiveDocId ? {name:'bluehub-archive-doc',params:{docId:activity.archiveDocId}} : {name:'bluehub-archive-activity',params:{personId:activity.archivePersonId,entryId:activity.archiveEntryId}}) : {name:'bluehub-activity',params:{activityId:activity.activityId}}"><span class="activity-source">{{ activity.sourceType==='archive' ? '历史资料' : '活动' }}</span><time :datetime="activity.date || undefined">{{ activity.dateLabel }}</time><h3>{{ activity.title }}</h3><span class="activity-open">{{ activity.sourceType==='archive' ? (activity.archiveDocId ? '查看原文' : '查看活动详情') : '查看活动与工作记录' }} →</span></RouterLink></li></ol>
  </div>
</template>

<style scoped>
.activity-flow{position:relative;isolation:isolate;margin-top:22px;min-width:0}.activity-connections{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:-1}.activity-connections path{fill:none;stroke:#99b8e4;stroke-width:1.7;vector-effect:non-scaling-stroke;stroke-linejoin:round}.activity-timeline{list-style:none;display:grid;gap:28px;margin:0;padding:8px 20px;min-width:0}.activity-timeline li{min-width:0}.activity-card{display:flex;height:100%;min-height:143px;box-sizing:border-box;flex-direction:column;min-width:0;text-decoration:none;border:1px solid #bfd2ed;border-top:3px solid var(--bh-blue);border-radius:9px;padding:16px;background:#fbfdff;color:var(--bh-ink)}.activity-card:hover{background:#eff6ff;border-color:var(--bh-blue)}.activity-source{font-size:10px;color:var(--bh-blue);margin-bottom:7px}.activity-card time{font-size:12px;color:var(--bh-muted);line-height:1.6}.activity-card h3{font-size:15px;line-height:1.6;margin:8px 0 12px;overflow-wrap:anywhere}.activity-open{margin-top:auto;color:var(--bh-blue);font-size:11px}.activity-card:focus-visible{outline:3px solid #2864df77;outline-offset:3px}@media(max-width:600px){.activity-timeline{gap:28px;padding-inline:10px}.activity-card{min-height:125px}}
</style>

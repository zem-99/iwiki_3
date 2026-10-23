<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, onUpdated, ref } from 'vue';
import type { AtlasBranch } from './atlas-tree';
const props = defineProps<{ nodes: AtlasBranch[] }>();
defineSlots<{ root(): unknown; default(props: { node: AtlasBranch }): unknown }>();
const tree = ref<HTMLElement>();
const root = ref<HTMLElement>();
const paths = ref<string[]>([]);
const dimensions = ref({ width: 1, height: 1 });
let observer: ResizeObserver | undefined;
let frame = 0;
const observed = new Set<Element>();
function branchElements(host: HTMLElement): Element[] {
  const branches = [...host.children].find(item => item.classList.contains('atlas-branches'));
  return [...(branches?.children ?? [])];
}
function measure() {
  const host = tree.value;
  if (!host || !root.value) return;
  const bounds = host.getBoundingClientRect();
  const top = root.value.getBoundingClientRect();
  const cards = branchElements(host).map(item => item.getBoundingClientRect());
  if (dimensions.value.width !== (bounds.width || 1) || dimensions.value.height !== (bounds.height || 1)) dimensions.value = { width: bounds.width || 1, height: bounds.height || 1 };
  if (!cards.length || !bounds.width) { if (paths.value.length) paths.value = []; return; }
  const rootX = top.left + top.width / 2 - bounds.left;
  const rootY = top.bottom - bounds.top;
  const rows: DOMRect[][] = [];
  for (const card of cards) {
    const row = rows.find(items => Math.abs(items[0]!.top - card.top) < 3);
    if (row) row.push(card); else rows.push([card]);
  }
  const spine = 8;
  const firstY = rows[0]![0]!.top - bounds.top - 18;
  const lastY = rows.at(-1)![0]!.top - bounds.top - 18;
  const wrapped = rows.length > 1;
  const lines = [`M ${rootX} ${rootY} V ${firstY}${wrapped ? ` H ${spine}` : ''}`];
  if (wrapped) lines.push(`M ${spine} ${firstY} V ${lastY}`);
  for (const row of rows) {
    const y = row[0]!.top - bounds.top - 18;
    const centers = row.map(card => card.left + card.width / 2 - bounds.left);
    lines.push(`M ${wrapped ? spine : Math.min(rootX, ...centers)} ${y} H ${Math.max(rootX, ...centers)}`);
    row.forEach((card, i) => lines.push(`M ${centers[i]} ${y} V ${card.top - bounds.top}`));
  }
  const next = lines.join('|');
  if (paths.value.join('|') !== next) paths.value = lines;
}
function schedule() {
  if (observer && tree.value) {
    const targets = new Set<Element>([tree.value, ...(root.value ? [root.value] : []), ...branchElements(tree.value)]);
    for (const item of observed) if (!targets.has(item)) { observer.unobserve(item); observed.delete(item); }
    for (const item of targets) if (!observed.has(item)) { observer.observe(item); observed.add(item); }
  }
  if (typeof requestAnimationFrame === 'undefined') { measure(); return; }
  cancelAnimationFrame(frame); frame = requestAnimationFrame(measure);
}
onMounted(() => {
  if (typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(schedule); }
  window.addEventListener('resize', schedule); void nextTick(schedule);
});
onUpdated(schedule);
onBeforeUnmount(() => { observer?.disconnect(); observed.clear(); window.removeEventListener('resize', schedule); if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(frame); });
</script>

<template>
  <div ref="tree" class="connected-tree">
    <svg class="tree-connections" :viewBox="`0 0 ${dimensions.width} ${dimensions.height}`" preserveAspectRatio="none" aria-hidden="true"><path v-for="(path,index) in paths" :key="index" :d="path" /></svg>
    <div ref="root" class="tree-root-wrap" data-tree-level="1"><slot name="root" /></div>
    <ul v-if="props.nodes.length" class="atlas-branches" aria-label="直属人员与子部门">
      <li v-for="node in props.nodes" :key="node.id" class="atlas-branch" data-tree-level="2" :data-admission-year="node.kind === 'cohort' ? node.admissionYear ?? 'unknown' : undefined" :data-department-id="node.kind === 'department' ? node.department.id : undefined"><slot :node="node" /></li>
    </ul>
    <p v-else class="tree-empty">此范围暂无直属人员或子部门。</p>
  </div>
</template>

<style scoped>
.connected-tree{position:relative;min-width:0;isolation:isolate}.tree-connections{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:-1}.tree-connections path{fill:none;stroke:#99b8e4;stroke-width:1.6;vector-effect:non-scaling-stroke;stroke-linejoin:round}.tree-root-wrap{position:relative;width:fit-content;max-width:100%;margin:0 auto}.atlas-branches{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,205px),300px));gap:38px 18px;justify-content:center;align-items:start;list-style:none;margin:40px 0 0;padding:0 12px;min-width:0}.atlas-branch{min-width:0;position:relative}.tree-empty{text-align:center;color:var(--bh-muted);font-size:12px;margin:24px 0 0}@media(max-width:600px){.atlas-branches{grid-template-columns:minmax(0,min(100%,300px));gap:34px}}
</style>

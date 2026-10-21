<script setup lang="ts">
import type { AtlasNode } from './atlas-tree';
defineProps<{ nodes: AtlasNode[] }>();
defineSlots<{ default(props: { node: AtlasNode }): unknown }>();
</script>

<template>
  <ul class="atlas-branches" aria-label="直属子部门">
    <li v-for="node in nodes" :key="node.id" class="atlas-branch" :data-department-id="node.id">
      <slot :node="node" />
    </li>
  </ul>
</template>

<style scoped>
.atlas-branches{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:14px;list-style:none;margin:0;padding:0;min-width:0}
.atlas-branch{min-width:0}
</style>

<script setup lang="ts">
import type { AtlasNode } from './atlas-tree';
defineProps<{ nodes: AtlasNode[]; nested?: boolean }>();
defineSlots<{ default(props: { node: AtlasNode }): unknown }>();
</script>

<template>
  <ul class="atlas-branches" :role="nested ? 'group' : 'tree'">
    <li v-for="node in nodes" :key="node.id" class="atlas-branch" role="treeitem"
      :data-department-id="node.id" :aria-label="node.name"
      :aria-expanded="node.children.length ? node.expanded : undefined">
      <div class="atlas-node" :class="{ 'has-children': node.children.length }">
        <slot :node="node" />
      </div>
      <AtlasTreeBranch v-if="node.children.length && node.expanded" :nodes="node.children" nested>
        <template #default="scope"><slot v-bind="scope" /></template>
      </AtlasTreeBranch>
    </li>
  </ul>
</template>

<style scoped>
.atlas-branches{display:flex;align-items:flex-start;justify-content:center;list-style:none;margin:0;padding:30px 0 0;position:relative;width:max-content;min-width:100%;--branch-line:#bacde3}
.atlas-branches::before{content:'';position:absolute;top:0;left:50%;height:30px;border-left:2px solid var(--branch-line)}
.atlas-branch{position:relative;display:flex;flex-direction:column;align-items:center;padding:26px 10px 0;--branch-accent:#426ed5;--branch-tint:#edf3ff}
.atlas-branch::before,.atlas-branch::after{content:'';position:absolute;top:0;width:50%;height:26px;border-top:2px solid var(--branch-line)}
.atlas-branch::before{right:50%}.atlas-branch::after{left:50%;border-left:2px solid var(--branch-line)}
.atlas-branch:first-child::before,.atlas-branch:last-child::after{border-top:0}
.atlas-branch:last-child::after{border-left:0}.atlas-branch:last-child::before{border-right:2px solid var(--branch-line)}
.atlas-branch:only-child{padding-top:0}.atlas-branch:only-child::before,.atlas-branch:only-child::after{display:none}
.atlas-branch:nth-child(4n+2){--branch-accent:#168873;--branch-tint:#eaf7f2}
.atlas-branch:nth-child(4n+3){--branch-accent:#9260ba;--branch-tint:#f4effb}
.atlas-branch:nth-child(4n+4){--branch-accent:#b47a28;--branch-tint:#fdf5e8}
.atlas-node{width:212px;flex-shrink:0}
.atlas-node.has-children{width:max-content;min-width:240px;max-width:720px}
@media(max-width:760px){
  .atlas-branches{display:block;padding:20px 0 0 20px;min-width:0;width:auto}
  .atlas-branches::before{left:0;height:100%;top:0}
  .atlas-branch{display:block;padding:0 0 20px 0}
  .atlas-branch::before{width:20px;right:auto;left:-20px;top:24px;height:0;border-top:2px solid var(--branch-line)!important;border-right:0!important}
  .atlas-branch::after{display:none}
  .atlas-branch:only-child::before{display:block}
  .atlas-node,.atlas-node.has-children{width:auto;max-width:none;min-width:0}
}
</style>

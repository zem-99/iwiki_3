<script setup lang="ts">
export interface TreeNode {
  id: string;
  label: string;
  children?: TreeNode[];
}

defineProps<{
  nodes: TreeNode[];
  activeId?: string;
}>();

defineEmits<{ select: [id: string] }>();
</script>

<template>
  <ul class="sl-tree">
    <li v-for="node in nodes" :key="node.id" class="sl-tree__item">
      <button
        type="button"
        class="sl-tree__node"
        :class="{ 'sl-tree__node--active': activeId === node.id }"
        @click="$emit('select', node.id)"
      >{{ node.label }}</button>
      <SlTree
        v-if="node.children?.length"
        :nodes="node.children"
        :active-id="activeId"
        class="sl-tree__nested"
        @select="$emit('select', $event)"
      />
    </li>
  </ul>
</template>

<style scoped>
.sl-tree { list-style: none; margin: 0; padding: 0; }
.sl-tree__nested { padding-left: 12px; }
.sl-tree__item { margin: 0; }
.sl-tree__node {
  display: block;
  width: 100%;
  text-align: left;
  padding: 8px 12px;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 13px;
  color: rgba(248, 250, 252, 0.75);
  cursor: pointer;
  border-radius: var(--sl-radius-md);
  transition: background 0.15s, color 0.15s;
}
.sl-tree__node:hover { background: rgba(255,255,255,0.06); color: #fff; }
.sl-tree__node--active {
  background: rgba(255,255,255,0.08);
  color: #fff;
  box-shadow: inset 3px 0 0 var(--sl-accent-wiki);
}
</style>

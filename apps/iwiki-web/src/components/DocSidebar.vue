<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import type { TreeNode } from '@sse/ui';

const route = useRoute();
const router = useRouter();
const wiki = useWikiStore();

const spaceId = computed(() => route.params.spaceId as string | undefined);
const tree = computed(() => (spaceId.value ? wiki.getTree(spaceId.value) : []));
const activeId = computed(() => route.params.pageId as string | undefined);

function onSelect(pageId: string) {
  if (spaceId.value) {
    router.push({ name: 'page', params: { spaceId: spaceId.value, pageId } });
  }
}

function flatten(nodes: TreeNode[], depth = 0): { id: string; label: string; depth: number }[] {
  const result: { id: string; label: string; depth: number }[] = [];
  for (const n of nodes) {
    result.push({ id: n.id, label: n.label, depth });
    if (n.children?.length) {
      result.push(...flatten(n.children, depth + 1));
    }
  }
  return result;
}

const flatTree = computed(() => flatten(tree.value));
</script>

<template>
  <aside v-if="spaceId && flatTree.length" class="doc-sidebar">
    <div class="doc-sidebar__label">{{ wiki.getSpace(spaceId)?.name }}</div>
    <nav class="doc-sidebar__nav">
      <button
        v-for="item in flatTree"
        :key="item.id"
        type="button"
        class="doc-sidebar__link"
        :class="{ 'doc-sidebar__link--active': activeId === item.id }"
        :style="{ paddingLeft: `${12 + item.depth * 14}px` }"
        @click="onSelect(item.id)"
      >
        {{ item.label }}
      </button>
    </nav>
  </aside>
</template>

<style scoped>
.doc-sidebar {
  width: 240px;
  flex-shrink: 0;
  border-right: 1px solid var(--iwiki-border);
  background: #fff;
  padding: 1.25rem 0.75rem;
  position: sticky;
  top: var(--iwiki-header-h);
  height: calc(100vh - var(--iwiki-header-h));
  height: calc(100dvh - var(--iwiki-header-h));
  overflow-y: auto;
}
.doc-sidebar__label {
  font-size: 0.6875rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--iwiki-muted-fg);
  padding: 0 0.75rem 0.75rem;
}
.doc-sidebar__link {
  display: block;
  width: 100%;
  text-align: left;
  padding: 0.4375rem 0.75rem;
  margin-bottom: 1px;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
  border-radius: calc(var(--iwiki-radius) - 2px);
  cursor: pointer;
  transition: all 0.15s;
}
.doc-sidebar__link:hover {
  color: var(--iwiki-fg);
  background: var(--iwiki-muted);
}
.doc-sidebar__link--active {
  color: var(--iwiki-primary);
  background: #eef2ff;
  font-weight: 500;
}
@media (max-width: 900px) {
  .doc-sidebar { display: none; }
}
</style>

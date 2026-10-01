/**
 * 目录树拖拽状态（模块单例，供 WikiTreeBranch 递归实例共享）。
 *
 * 为什么必须放在模块作用域：
 * WikiTreeBranch 是**递归组件**，每一层级都是一个独立的组件实例。若把拖拽状态
 * 放进 `<script setup>`，状态就随实例走，跨层级的 dragover/drop 读不到「正在拖拽谁」，
 * 表现为「只能拖到同级，拖不到上级 / 根 / 下级」。
 */
import { ref } from 'vue';
import type { BranchNode } from '@/components/WikiTreeBranch.vue';

/** 当前正在拖拽的节点 */
export const draggedNode = ref<BranchNode | null>(null);

/** 当前悬停的放置目标 id；'__root__' 表示树根层空白区 */
export const treeDropTargetId = ref<string | null>(null);

export const ROOT_DROP_ID = '__root__';

export function beginTreeDrag(node: BranchNode) {
  draggedNode.value = node;
  treeDropTargetId.value = null;
}

export function clearTreeDrag() {
  draggedNode.value = null;
  treeDropTargetId.value = null;
}

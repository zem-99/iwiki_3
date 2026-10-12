<script setup lang="ts">
import {
  ROOT_DROP_ID,
  beginTreeDrag,
  clearTreeDrag,
  draggedNode,
  treeDropTargetId,
} from '@/composables/wiki/tree-drag';
import { useLongPress, type LongPressPoint } from '@/composables/useLongPress';

export interface BranchNode {
  id: string;
  label: string;
  kind: 'team' | 'space' | 'folder' | 'file' | 'more';
  spaceId?: string;
  pageId?: string;
  /** more 节点专用：它要续拉的父层（null=空间根层） */
  parentPageId?: string | null;
  /** 当前父级：空间=父空间 id；文档=父文档 id（用于判断是否已在根层） */
  parentId?: string | null;
  editorId?: string;
  isPersonal?: boolean;
  locked?: boolean;
  hasChildren?: boolean;
  /** 协作模式：collab=共享在线文档（显示协作角标）；normal=普通文档 */
  collabMode?: 'collab' | 'normal';
  /** 文档类型：非富文档在目录里显示类型标签，便于区分表格 / PPT / 简历等 */
  pageType?: 'doc' | 'md' | 'diagram' | 'table' | 'slides' | 'canvas' | 'resume' | 'universal';
  children?: BranchNode[];
}

/** 文件图标按文档类型区分：同一种镂空线性风格，不额外加文字标签 */
const FILE_ICON_PATHS: Record<string, string[]> = {
  doc: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M8 13h8', 'M8 17h5'],
  md: ['M9 18l-6-6 6-6', 'M15 6l6 6-6 6'],
  table: ['M3 5.5h18v13H3z', 'M3 10.5h18', 'M3 15h18', 'M9 5.5v13', 'M15 5.5v13'],
  slides: ['M3 4.5h18v11H3z', 'M12 15.5V20', 'M8.5 20h7'],
  diagram: ['M3 3.5h5v4H3z', 'M16 3.5h5v4h-5z', 'M9.5 16.5h5v4h-5z', 'M5.5 7.5v4h13v-4', 'M12 11.5v5'],
  resume: ['M4.5 3.5h15v17h-15z', 'M12 10.5a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z', 'M8 17c.9-1.9 2.4-2.8 4-2.8s3.1.9 4 2.8'],
  canvas: ['M3.5 3.5h17v17h-17z', 'M3.5 9h17', 'M9.5 20.5V9'],
};
const TYPE_TITLES: Record<string, string> = {
  doc: '富文档', md: 'Markdown 文档', table: '表格', slides: 'PPT',
  diagram: '流程图', resume: '简历', canvas: '图文画布',
};
function fileIconPaths(type?: string): string[] {
  return FILE_ICON_PATHS[type ?? 'doc'] ?? FILE_ICON_PATHS.doc;
}

const props = defineProps<{
  nodes: BranchNode[];
  depth?: number;
  expanded: Set<string>;
  activePageId?: string;
  activeSpaceId?: string;
  /** 当前知识库根空间 id：用于判断拖拽节点是否已在根层（已在根层则根层空白区不接受） */
  rootSpaceId?: string;
}>();

const emit = defineEmits<{
  toggle: [id: string];
  select: [node: BranchNode];
  contextmenu: [node: BranchNode, event: MouseEvent];
  /** 触屏长按节点（手机的「右键」）：上层弹底部动作面板 */
  longpress: [node: BranchNode, point: LongPressPoint];
  /** 拖拽放置：dragged（空间或文档）被放到 target（空间或文档）上 */
  drop: [dragged: BranchNode, target: BranchNode];
  /** 拖拽放置到根层空白处：dragged 上提到当前知识库根层 */
  dropRoot: [dragged: BranchNode];
}>();

const depth = props.depth ?? 0;

/** 长按 = 触屏上的右键。触发后由侧栏打开底部动作面板（与右键同一份菜单数据） */
const nodeLongPress = useLongPress<BranchNode>((point, node) => {
  if (!node || node.kind === 'more' || node.id.startsWith('pending-')) return;
  emit('longpress', node, point);
});

/** 触屏「⋯」入口：与长按同效（合成落点为按钮自身，便于面板锚定到行） */
function onTouchMore(e: MouseEvent, node: BranchNode) {
  if (node.kind === 'more' || node.id.startsWith('pending-')) return;
  emit('longpress', node, { x: e.clientX, y: e.clientY, target: e.currentTarget as HTMLElement });
}

/** 可拖拽节点：空间、文件夹、文件（more 节点除外） */
function isDraggable(node: BranchNode) {
  return node.kind === 'space' || node.kind === 'folder' || node.kind === 'file';
}

/**
 * 可作为放置目标的节点：
 * - 空间只能放进空间下（文档不能有空间子级）
 * - 文档可放进空间（落到该空间根层）或文档（成为其子文档）
 */
function isDropTarget(node: BranchNode) {
  const dragged = draggedNode.value;
  if (!dragged || node.kind === 'more') return false;
  if (dragged.kind === 'space') return node.kind === 'space';
  return node.kind === 'space' || node.kind === 'folder' || node.kind === 'file';
}

function onDragStart(e: DragEvent, node: BranchNode) {
  if (!isDraggable(node)) return;
  beginTreeDrag(node);
  e.dataTransfer?.setData('text/plain', node.id);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
}

function onDragOver(e: DragEvent, node: BranchNode) {
  if (!isDropTarget(node)) return;
  if (node.id === draggedNode.value?.id) return;
  e.preventDefault();
  // 阻止冒泡：否则外层「根层空白区」的 dragover 会覆盖行高亮，drop 时还会重复触发
  e.stopPropagation();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  treeDropTargetId.value = node.id;
}

function onDragLeave(node: BranchNode) {
  if (treeDropTargetId.value === node.id) treeDropTargetId.value = null;
}

function onDrop(e: DragEvent, node: BranchNode) {
  const dragged = draggedNode.value;
  if (!dragged || !isDropTarget(node)) return;
  if (node.id === dragged.id) return;
  e.preventDefault();
  e.stopPropagation();
  clearTreeDrag();
  emit('drop', dragged, node);
}

/** 拖到根层是否会产生变化（已在根层的节点不再接受，避免误导性高亮与空操作） */
function canDropToRoot(node: BranchNode) {
  if (!props.rootSpaceId) return true;
  if (node.kind === 'space') return node.parentId !== props.rootSpaceId;
  return !(node.spaceId === props.rootSpaceId && !node.parentId);
}

/** 根层空白处放置：空间上提到根层，文档移回根空间最外层（仅最外层实例处理） */
function onDropRoot(e: DragEvent) {
  if (depth !== 0) return;
  const dragged = draggedNode.value;
  if (!dragged || !isDraggable(dragged) || !canDropToRoot(dragged)) return;
  e.preventDefault();
  clearTreeDrag();
  emit('dropRoot', dragged);
}

/** 根层空白处悬停（仅最外层实例处理） */
function onDragOverRoot(e: DragEvent) {
  if (depth !== 0) return;
  const dragged = draggedNode.value;
  if (!dragged || !isDraggable(dragged) || !canDropToRoot(dragged)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  treeDropTargetId.value = ROOT_DROP_ID;
}

function onDragLeaveRoot(e: DragEvent) {
  // 只在真正离开容器（而非进入子元素）时清除高亮
  if (e.relatedTarget && (e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) return;
  if (treeDropTargetId.value === ROOT_DROP_ID) treeDropTargetId.value = null;
}

function isOpen(id: string) {
  return props.expanded.has(id);
}

function isActive(node: BranchNode) {
  if (node.kind === 'more') return false;
  if (node.kind === 'file' || node.kind === 'folder') {
    return props.activePageId === node.pageId;
  }
  if (node.kind === 'space') {
    // 空间概览页，或当前文档属于该空间时高亮
    return props.activeSpaceId === node.spaceId && !props.activePageId;
  }
  return false;
}

function hasChildren(node: BranchNode) {
  return node.kind !== 'more' && (node.children?.length ?? 0) > 0;
}

function showChevron(node: BranchNode) {
  if (node.kind === 'more') return false;
  // 懒加载：children 尚未拉取时也可能有子级，靠 hasChildren 标记显示箭头
  return node.kind === 'space' || hasChildren(node) || Boolean(node.hasChildren);
}

function onRowClick(node: BranchNode) {
  emit('select', node);
}

function onChevronClick(e: Event, id: string) {
  e.stopPropagation();
  emit('toggle', id);
}

function onContextMenu(e: MouseEvent, node: BranchNode) {
  e.preventDefault();
  e.stopPropagation();
  emit('contextmenu', node, e);
}
function onDropEnd() {
  clearTreeDrag();
}
</script>

<template>
  <div
    class="tree-branch__wrap"
    :class="{ 'tree-branch__wrap--droppable': depth === 0 && treeDropTargetId === ROOT_DROP_ID }"
    @dragover="onDragOverRoot"
    @dragleave="onDragLeaveRoot"
    @drop="onDropRoot"
  >
    <ul class="tree-branch" :class="{ 'tree-branch--root': depth === 0 }">
    <li v-for="node in nodes" :key="node.id" class="tree-branch__item">
      <div
        class="tree-branch__row"
        :class="{
          'tree-branch__row--active': isActive(node),
          'tree-branch__row--folder': node.kind !== 'file',
          'tree-branch__row--space': node.kind === 'space',
          'tree-branch__row--droppable': treeDropTargetId === node.id,
        }"
        :draggable="isDraggable(node)"
        @dragstart="onDragStart($event, node)"
        @dragover="onDragOver($event, node)"
        @dragleave="onDragLeave(node)"
        @drop="onDrop($event, node)"
        @dragend="onDropEnd"
        @contextmenu="onContextMenu($event, node)"
        @touchstart="nodeLongPress.handlers.onTouchstart($event, node)"
        @touchmove="nodeLongPress.handlers.onTouchmove"
        @touchend="nodeLongPress.handlers.onTouchend"
        @touchcancel="nodeLongPress.handlers.onTouchcancel"
      >
        <button
          type="button"
          class="tree-branch__main"
          :class="{ 'tree-branch__main--more': node.kind === 'more' }"
          :title="node.kind === 'more' ? '加载更多' : node.label"
          @click="onRowClick(node)"
        >
          <span v-if="node.kind === 'space'" class="tree-branch__icon tree-branch__icon--space" aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
            </svg>
          </span>

          <span v-else-if="node.kind === 'more'" class="tree-branch__icon tree-branch__icon--more" aria-hidden="true"></span>

          <span v-else-if="node.kind === 'file'" class="tree-branch__icon tree-branch__icon--file" :title="TYPE_TITLES[node.pageType ?? 'doc'] ?? ''" aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <path v-for="(d, index) in fileIconPaths(node.pageType)" :key="index" :d="d" />
            </svg>
          </span>

          <span v-else class="tree-branch__icon tree-branch__icon--folder" aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
            </svg>
          </span>

          <span
            class="tree-branch__label"
            :class="{ 'tree-branch__label--more': node.kind === 'more' }"
          >{{ node.label }}</span>
          <span
            v-if="node.pageId && node.collabMode === 'collab'"
            class="tree-branch__badge"
            title="共享在线文档（多人实时协作）"
            aria-label="共享在线文档"
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
          </span>
          <svg
            v-if="node.locked"
            class="tree-branch__lock"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-label="需申请权限"
          >
            <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
          </svg>
        </button>

        <!-- 触屏可见入口：⋯ 与长按同效（弹底部动作面板），补足长按的可发现性；仅粗指针设备显示 -->
        <button
          v-if="node.kind !== 'more' && !node.id.startsWith('pending-')"
          type="button"
          class="tree-branch__touch-more"
          :aria-label="`操作：${node.label}`"
          @click.stop="onTouchMore($event, node)"
        >⋯</button>

        <button
          v-if="showChevron(node)"
          type="button"
          class="tree-branch__chevron"
          :class="{ 'tree-branch__chevron--open': isOpen(node.id) }"
          :aria-label="isOpen(node.id) ? '收起' : '展开'"
          :aria-expanded="isOpen(node.id)"
          @click="onChevronClick($event, node.id)"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M9 18l6-6-6-6"/>
          </svg>
        </button>
        <span v-else class="tree-branch__chevron-spacer" aria-hidden="true" />
      </div>

      <WikiTreeBranch
        v-if="hasChildren(node) && isOpen(node.id)"
        :nodes="node.children!"
        :depth="depth + 1"
        :expanded="expanded"
        :active-page-id="activePageId"
        :active-space-id="activeSpaceId"
        :root-space-id="rootSpaceId"
        @toggle="emit('toggle', $event)"
        @select="emit('select', $event)"
        @contextmenu="(n, ev) => emit('contextmenu', n, ev)"
        @longpress="(n, p) => emit('longpress', n, p)"
        @drop="(d, t) => emit('drop', d, t)"
        @drop-root="(d) => emit('dropRoot', d)"
      />
    </li>
  </ul>
  </div>
</template>

<style scoped>
.tree-branch__wrap--droppable {
  outline: 1.5px dashed var(--iwiki-primary);
  outline-offset: -1.5px;
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-primary-soft);
}
.tree-branch {
  list-style: none;
  margin: 0;
  padding: 0;
}
.tree-branch:not(.tree-branch--root) {
  padding-left: 0.375rem;
  margin-left: 0.75rem;
  border-left: 1px solid var(--iwiki-border-subtle);
}
.tree-branch__row--droppable {
  outline: 1.5px dashed var(--iwiki-primary);
  outline-offset: -1.5px;
  background: var(--iwiki-primary-soft);
}
.tree-branch__row[draggable='true'] {
  cursor: grab;
}
.tree-branch__row[draggable='true']:active {
  cursor: grabbing;
}
.tree-branch__item {
  margin: 0;
  /* 长列表滚动性能：让浏览器跳过视口外条目的布局/绘制 */
  content-visibility: auto;
  contain-intrinsic-size: auto 2rem;
}
.tree-branch__row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0;
  width: 100%;
  min-height: 2rem;
  margin-bottom: 1px;
  border-radius: var(--iwiki-radius);
  color: var(--iwiki-fg-secondary);
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease),
              box-shadow var(--iwiki-duration) var(--iwiki-ease);
  /* 长按唤出操作面板：禁掉 iOS 的文本选择放大镜与系统级呼出菜单 */
  -webkit-touch-callout: none;
  user-select: none;
}
.tree-branch__row--folder,
.tree-branch__row--space {
  color: var(--iwiki-fg);
}
.tree-branch__row:hover {
  background: var(--iwiki-muted);
  color: var(--iwiki-fg);
}
.tree-branch__row.tree-branch__row--active,
.tree-branch__row.tree-branch__row--active:hover {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
}
.tree-branch__main {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  flex: 1;
  min-width: 0;
  min-height: 2rem;
  padding: 0.3125rem 0.25rem 0.3125rem 0.375rem;
  border: none;
  background: transparent;
  font-family: var(--iwiki-font-sidebar);
  font-size: 0.8125rem;
  font-weight: 400;
  line-height: 1.45;
  letter-spacing: 0;
  color: inherit;
  cursor: pointer;
  text-align: left;
  border-radius: var(--iwiki-radius);
}
.tree-branch__row--folder .tree-branch__main,
.tree-branch__row--space .tree-branch__main {
  font-weight: 500;
}
.tree-branch__row--active .tree-branch__main {
  font-weight: 500;
}
.tree-branch__chevron {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.25rem;
  height: 1.25rem;
  margin-right: 0.25rem;
  flex-shrink: 0;
  border: none;
  background: transparent;
  padding: 0;
  color: var(--iwiki-muted-fg);
  border-radius: var(--iwiki-radius-sm);
  cursor: pointer;
  opacity: 0.55;
  transition: transform var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease),
              background var(--iwiki-duration) var(--iwiki-ease),
              opacity var(--iwiki-duration) var(--iwiki-ease);
}
.tree-branch__row:hover .tree-branch__chevron { opacity: 1; }

/* 触屏 ⋯ 入口：默认隐藏，粗指针设备显示 44px 触控目标（保留自 release 线移动端适配） */
.tree-branch__touch-more { display: none; }
@media (hover: none) and (pointer: coarse) {
  .tree-branch__touch-more { display: block; flex: none; width: 44px; height: 44px; border: 0; background: none; color: var(--iwiki-muted-fg); font-size: 22px; }
  .tree-branch__main { min-height: 44px; min-width: 0; }
  .tree-branch__chevron { opacity: 1; width: 44px; height: 44px; flex: none; }
  .tree-branch:not(.tree-branch--root) { margin-left: 8px; padding-left: 4px; }
}
.tree-branch__chevron:hover {
  color: var(--iwiki-fg-secondary);
  background: rgba(31, 35, 41, 0.06);
}
.tree-branch__chevron--open {
  transform: rotate(90deg);
}
.tree-branch__chevron-spacer {
  width: 1.25rem;
  height: 1.25rem;
  margin-right: 0.25rem;
  flex-shrink: 0;
}
.tree-branch__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.25rem;
  height: 1.25rem;
  flex-shrink: 0;
  border-radius: var(--iwiki-radius-sm);
  background: rgba(31, 35, 41, 0.06);
  color: var(--iwiki-fg-secondary);
  opacity: 1;
}
/* 空间：主色浅底（层级实体）；文件夹：更淡的蓝底；文档：中性灰底 */
.tree-branch__icon--space {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
}
.tree-branch__icon--folder {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
}
.tree-branch__row:hover .tree-branch__icon--space,
.tree-branch__row:hover .tree-branch__icon--folder {
  background: var(--iwiki-primary-soft-hover);
}
.tree-branch__row--active .tree-branch__icon--space,
.tree-branch__row--active .tree-branch__icon--folder,
.tree-branch__row--active .tree-branch__icon--file {
  background: var(--iwiki-primary-soft-hover);
  color: var(--iwiki-primary);
}
.tree-branch__icon--file {
  background: rgba(31, 35, 41, 0.05);
  color: var(--iwiki-muted-fg);
}
.tree-branch__label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tree-branch__label--more {
  font-weight: 500;
  letter-spacing: 0;
  color: var(--iwiki-muted-fg);
}
.tree-branch__main--more:hover .tree-branch__label--more {
  color: var(--iwiki-primary);
}
.tree-branch__icon--more {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  border-radius: 3px;
  background: currentColor;
  opacity: 0.18;
}
.tree-branch__lock {
  flex-shrink: 0;
  opacity: 0.5;
  color: var(--iwiki-muted-fg);
}
.tree-branch__badge {
  flex-shrink: 0;
  margin-left: 0.25rem;
  display: inline-flex;
  align-items: center;
  color: var(--iwiki-primary);
  opacity: 0.65;
}
.tree-branch__row--active .tree-branch__lock {
  color: var(--iwiki-primary);
  opacity: 0.8;
}
.tree-branch__row--active .tree-branch__badge {
  opacity: 1;
}
</style>

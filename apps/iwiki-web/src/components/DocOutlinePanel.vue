<script setup lang="ts">
/**
 * 大纲栏（查看页左栏，对标飞书）：
 * 列表数据由父级收集（阅读态读渲染 DOM，协同编辑态读 Tiptap 文档），
 * 本组件只负责展示、折叠与「当前章节」高亮；点击跳转由父级处理。
 */
import { nextTick, ref, watch } from 'vue';

export interface OutlineItem {
  /** 稳定 key：阅读态为标题 id，编辑态为序号 key（idx:n） */
  key: string;
  level: number;
  text: string;
}

const props = defineProps<{
  items: OutlineItem[];
  /** 当前屏幕中线命中的章节 key（scrollspy 实时同步） */
  activeKey: string;
  collapsed: boolean;
}>();
const emit = defineEmits<{ jump: [item: OutlineItem]; toggle: [] }>();

function onJump(item: OutlineItem) {
  emit('jump', item);
}

const listRef = ref<HTMLElement | null>(null);

/** 高亮项跟随滚动：只滚大纲列表自身，不带动正文 */
watch(
  () => props.activeKey,
  (key) => {
    if (!key) return;
    void nextTick(() => {
      const list = listRef.value;
      const el = list?.querySelector<HTMLElement>(`[data-outline-key="${CSS.escape(key)}"]`);
      if (!list || !el) return;
      const top = el.offsetTop;
      const bottom = top + el.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top - 8;
      else if (bottom > list.scrollTop + list.clientHeight) {
        list.scrollTop = bottom - list.clientHeight + 8;
      }
    });
  }
);
</script>

<template>
  <div class="doc-outline" :class="{ 'doc-outline--collapsed': collapsed }">
    <button
      type="button"
      class="doc-outline__head"
      :aria-expanded="!collapsed"
      :title="collapsed ? '展开大纲' : '收起大纲'"
      @click="emit('toggle')"
    >
      <svg
        class="doc-outline__chev"
        :class="{ 'doc-outline__chev--closed': collapsed }"
        width="11"
        height="11"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <path d="M6 9l6 6 6-6" />
      </svg>
      <span>大纲</span>
      <span v-if="!collapsed" class="doc-outline__count">{{ items.length }}</span>
    </button>
    <nav v-show="!collapsed" ref="listRef" class="doc-outline__list" aria-label="文档大纲">
      <button
        v-for="item in items"
        :key="item.key"
        type="button"
        class="doc-outline__item"
        :class="[
          `doc-outline__item--l${item.level}`,
          { 'doc-outline__item--active': item.key === activeKey },
        ]"
        :data-outline-key="item.key"
        :title="item.text"
        @click="onJump(item)"
      >
        {{ item.text }}
      </button>
      <p v-if="!items.length" class="doc-outline__empty">暂无标题</p>
    </nav>
    <!-- 折叠态：竖排「大纲」字样，点击展开 -->
    <span v-if="collapsed" class="doc-outline__vertical" aria-hidden="true">大纲</span>
  </div>
</template>

<style scoped>
.doc-outline {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}
.doc-outline__head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 0.35rem;
  width: 100%;
  padding: 0.45rem 0.75rem;
  border: 0;
  background: none;
  cursor: pointer;
  font: inherit;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--iwiki-fg-secondary);
  text-align: left;
}
.doc-outline__head:hover { color: var(--iwiki-primary); }
.doc-outline__chev { transition: transform 0.15s ease; }
.doc-outline__chev--closed { transform: rotate(-90deg); }
.doc-outline__count {
  margin-left: auto;
  font-size: 0.66rem;
  font-weight: 400;
  color: var(--iwiki-muted-fg);
}
.doc-outline__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0.1rem 0.4rem 1rem 0.5rem;
}
.doc-outline__item {
  display: block;
  width: 100%;
  padding: 0.22rem 0.5rem;
  border: 0;
  border-radius: 4px;
  background: none;
  cursor: pointer;
  text-align: left;
  font: inherit;
  font-size: 0.72rem;
  line-height: 1.5;
  color: var(--iwiki-muted-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.doc-outline__item:hover {
  color: var(--iwiki-fg);
  background: var(--iwiki-muted);
}
.doc-outline__item--l2 { padding-left: 1.15rem; }
.doc-outline__item--l3 { padding-left: 1.8rem; }
.doc-outline__item--active,
.doc-outline__item--active:hover {
  color: var(--iwiki-primary);
  background: var(--iwiki-primary-soft);
  font-weight: 600;
}
.doc-outline__empty {
  margin: 0.4rem 0.5rem;
  font-size: 0.72rem;
  color: var(--iwiki-muted-fg);
}
/* 折叠态窄条 */
.doc-outline--collapsed {
  width: 2rem;
}
.doc-outline__vertical {
  writing-mode: vertical-rl;
  align-self: center;
  margin-top: 0.6rem;
  font-size: 0.68rem;
  letter-spacing: 0.2em;
  color: var(--iwiki-muted-fg);
  user-select: none;
}
</style>

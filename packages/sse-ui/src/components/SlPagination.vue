<script setup lang="ts">
/**
 * 分页器（对标飞书云文档列表底部分页条）
 * - 上一页 / 页码 / 下一页 + 「共 N 条」
 * - 页码过多时自动折叠为 首 … 当前-1 当前 当前+1 … 尾
 * - v-model:page 双向绑定当前页（从 1 开始）
 */
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    /** 当前页，从 1 开始 */
    page: number;
    /** 每页条数 */
    pageSize: number;
    /** 总条数 */
    total: number;
    /** 左右各显示多少个页码 */
    siblings?: number;
    /** 是否显示「共 N 条」 */
    showTotal?: boolean;
    disabled?: boolean;
  }>(),
  { siblings: 1, showTotal: true }
);

const emit = defineEmits<{ 'update:page': [page: number] }>();

const pageCount = computed(() => Math.max(1, Math.ceil(props.total / Math.max(1, props.pageSize))));
const current = computed(() => Math.min(Math.max(1, props.page), pageCount.value));

/** 折叠后的页码序列，'…' 表示省略 */
const items = computed<(number | '…')[]>(() => {
  const last = pageCount.value;
  const c = current.value;
  const span = Math.max(0, props.siblings);
  if (last <= span * 2 + 5) {
    return Array.from({ length: last }, (_, i) => i + 1);
  }
  const out: (number | '…')[] = [1];
  const from = Math.max(2, c - span);
  const to = Math.min(last - 1, c + span);
  if (from > 2) out.push('…');
  for (let i = from; i <= to; i++) out.push(i);
  if (to < last - 1) out.push('…');
  out.push(last);
  return out;
});

function go(page: number) {
  if (props.disabled) return;
  const next = Math.min(Math.max(1, page), pageCount.value);
  if (next !== current.value) emit('update:page', next);
}
</script>

<template>
  <nav v-if="total > pageSize" class="sl-pager" aria-label="分页">
    <button
      type="button"
      class="sl-pager__nav"
      :disabled="disabled || current <= 1"
      aria-label="上一页"
      @click="go(current - 1)"
    >
      上一页
    </button>

    <ul class="sl-pager__list">
      <li v-for="(item, idx) in items" :key="`${item}-${idx}`">
        <span v-if="item === '…'" class="sl-pager__ellipsis">…</span>
        <button
          v-else
          type="button"
          class="sl-pager__num"
          :class="{ 'sl-pager__num--active': item === current }"
          :disabled="disabled"
          :aria-current="item === current ? 'page' : undefined"
          @click="go(item)"
        >
          {{ item }}
        </button>
      </li>
    </ul>

    <button
      type="button"
      class="sl-pager__nav"
      :disabled="disabled || current >= pageCount"
      aria-label="下一页"
      @click="go(current + 1)"
    >
      下一页
    </button>

    <span v-if="showTotal" class="sl-pager__total">共 {{ total }} 条</span>
  </nav>
</template>

<style scoped>
.sl-pager {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 0.25rem;
  font-family: var(--sl-font-sans);
}
.sl-pager__list {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  list-style: none;
  margin: 0;
  padding: 0;
}
.sl-pager__nav,
.sl-pager__num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 2rem;
  height: 2rem;
  padding: 0 0.5rem;
  border: 1px solid transparent;
  border-radius: var(--sl-radius-sm);
  background: transparent;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--sl-text-secondary);
  cursor: pointer;
  transition:
    background 0.15s var(--iwiki-ease, ease),
    color 0.15s var(--iwiki-ease, ease),
    border-color 0.15s var(--iwiki-ease, ease);
}
.sl-pager__nav:hover:not(:disabled),
.sl-pager__num:hover:not(:disabled) {
  background: var(--sl-bg-muted);
  color: var(--sl-text-primary);
}
.sl-pager__num--active,
.sl-pager__num--active:hover:not(:disabled) {
  background: var(--sl-primary-100, var(--sl-bg-muted));
  color: var(--sl-primary-500);
  font-weight: 600;
}
.sl-pager__nav:disabled,
.sl-pager__num:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.sl-pager__ellipsis {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 2rem;
  height: 2rem;
  color: var(--sl-text-secondary);
  font-size: 0.8125rem;
}
.sl-pager__total {
  margin-left: 0.375rem;
  font-size: 0.75rem;
  color: var(--sl-text-secondary);
}
</style>

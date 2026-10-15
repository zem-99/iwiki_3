<script setup lang="ts">
/**
 * 表格阅读端：直接画成编辑时那张完整的网格（列标 A/B/C、行号、格线、行高列宽一致），
 * 空单元格就是空的，但格线照样画出来，做到所见即所得。
 */
import { computed, ref, watch } from 'vue';
import { COLUMN_WIDTH, ROW_HEIGHT, emptyTableConfig, parseTableConfig } from '@/types/table';

const props = defineProps<{ config?: Record<string, unknown>; content?: string }>();
const parsed = computed(() => (emptyTableConfig(props.config) ? null : parseTableConfig(props.config)));
const sheets = computed(() => (parsed.value?.ok ? parsed.value.value.sheets : []));
const activeId = ref('');
const sheet = computed(() => sheets.value.find((item) => item.id === activeId.value) ?? sheets.value[0]);
watch(sheets, (items) => { if (!items.some((item) => item.id === activeId.value)) activeId.value = items[0]?.id ?? ''; });

/** 与编辑器里的行标头宽度保持一致，读起来才是同一张表 */
const ROW_HEAD_WIDTH = 44;
/** 和编辑器一样铺开：数据没占满时也要有整张网格，空格子就是空的 */
const MIN_VISIBLE_COLUMNS = 8;
const MIN_VISIBLE_ROWS = 14;

const dataColumns = computed(() => sheet.value?.rows[0]?.length ?? 0);
const dataRows = computed(() => sheet.value?.rows.length ?? 0);
const columns = computed(() => Array.from({ length: Math.max(dataColumns.value, MIN_VISIBLE_COLUMNS) }, (_, index) => index));
const rows = computed(() => Array.from({ length: Math.max(dataRows.value, MIN_VISIBLE_ROWS) }, (_, index) => index));
const widthOf = (index: number) => sheet.value?.columnWidths?.[index] ?? COLUMN_WIDTH.default;
const heightOf = (index: number) => sheet.value?.rowHeights?.[index] ?? ROW_HEIGHT.default;
const gridWidth = computed(() => ROW_HEAD_WIDTH + columns.value.reduce((sum, index) => sum + widthOf(index), 0));
const hasContent = computed(() => (sheet.value?.rows ?? []).some((row) => row.some((cell) => cell.trim().length > 0)));
function cellAt(row: number, column: number): string {
  return sheet.value?.rows[row]?.[column] ?? '';
}

/** 列标：A、B…Z、AA…（与编辑器一致） */
function columnLabel(index: number): string {
  let n = index + 1;
  let label = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    label = String.fromCharCode(65 + rest) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}
</script>

<template>
  <section class="table-viewer" aria-label="表格文档">
    <template v-if="sheet">
      <div class="table-viewer__scroll" tabindex="0" :aria-label="`${sheet.name}表格，可横向滚动`">
        <table class="table-viewer__grid" :style="{ width: `${gridWidth}px` }">
          <thead>
            <tr>
              <th class="table-viewer__corner" aria-hidden="true"></th>
              <th
                v-for="columnIndex in columns"
                :key="columnIndex"
                scope="col"
                class="table-viewer__col-head"
                :style="{ width: `${widthOf(columnIndex)}px`, minWidth: `${widthOf(columnIndex)}px` }"
              >{{ columnLabel(columnIndex) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="rowIndex in rows" :key="rowIndex">
              <th
                scope="row"
                class="table-viewer__row-head"
                :style="{ height: `${heightOf(rowIndex)}px` }"
              >{{ rowIndex + 1 }}</th>
              <td
                v-for="columnIndex in columns"
                :key="columnIndex"
                :class="{ 'table-viewer__cell--head-row': rowIndex === 0 }"
                :style="{
                  width: `${widthOf(columnIndex)}px`,
                  minWidth: `${widthOf(columnIndex)}px`,
                  height: `${heightOf(rowIndex)}px`,
                }"
              >{{ cellAt(rowIndex, columnIndex) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="table-viewer__sheets" aria-label="工作表">
        <button
          v-for="item in sheets"
          :key="item.id"
          type="button"
          :aria-pressed="item.id === sheet.id"
          @click="activeId = item.id"
        >{{ item.name }}</button>
        <span class="table-viewer__note">{{ dataRows - 1 }} 行 × {{ dataColumns }} 列</span>
      </div>
      <p v-if="!hasContent" class="table-viewer__hint">这张表还没有填写内容。</p>
    </template>
    <template v-else>
      <p v-if="parsed && !parsed.ok" role="alert">{{ parsed.error }}</p>
      <p v-else class="table-viewer__hint">尚未创建表格。</p>
      <pre v-if="content?.trim()">{{ content }}</pre>
    </template>
  </section>
</template>

<style scoped>
.table-viewer { min-width: 0; max-width: 100%; display: flex; flex-direction: column; gap: .5rem; }
.table-viewer__scroll { overflow: auto; max-height: 70vh; border: 1px solid #e2e5ea; border-radius: 6px; background: #fff; }
.table-viewer__grid { border-collapse: separate; border-spacing: 0; table-layout: fixed; font-size: .8125rem; background: #fff; }
.table-viewer__grid th,
.table-viewer__grid td { padding: 0; border-right: 1px solid #e2e5ea; border-bottom: 1px solid #e2e5ea; }
.table-viewer__grid tr:last-child th,
.table-viewer__grid tr:last-child td { border-bottom: 0; }
.table-viewer__corner,
.table-viewer__col-head,
.table-viewer__row-head {
  background: #f4f5f7; color: #5f6672;
  font-weight: 400; font-size: .72rem; text-align: center; user-select: none;
}
.table-viewer__corner { position: sticky; top: 0; left: 0; z-index: 3; width: 2.75rem; min-width: 2.75rem; height: 1.6rem; }
.table-viewer__col-head { position: sticky; top: 0; z-index: 2; height: 1.6rem; }
.table-viewer__row-head { position: sticky; left: 0; z-index: 1; width: 2.75rem; min-width: 2.75rem; border-right: 1px solid #e2e5ea; }
.table-viewer__grid td {
  padding: .3rem .5rem; color: var(--iwiki-fg, #1f2937);
  white-space: pre-wrap; overflow-wrap: anywhere; vertical-align: top; text-align: left;
}
.table-viewer__cell--head-row { background: #f4f5f7; font-weight: 600; }
.table-viewer__sheets { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
.table-viewer__sheets button {
  padding: .28rem .55rem; border: 1px solid var(--iwiki-border-subtle, #e5e7eb); border-radius: 4px;
  background: #fff; color: inherit; font: inherit; font-size: .78rem; cursor: pointer;
}
.table-viewer__sheets button[aria-pressed="true"] {
  background: var(--iwiki-primary-soft, #e6ecff); border-color: var(--iwiki-primary);
  color: var(--iwiki-primary); font-weight: 600;
}
@media (hover: none) and (pointer: coarse) {
  .table-viewer__sheets button { padding: .45rem .65rem; min-height: 2.25rem; }
}
.table-viewer__note { color: var(--iwiki-muted-fg, #6b7280); font-size: .72rem; }
.table-viewer__hint { color: var(--iwiki-muted-fg, #6b7280); margin: 0; font-size: .85rem; }
.table-viewer pre { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { createTableSheet, emptyTableConfig, parseTableConfig, parseTableTsv, sortTableRows, tableToMarkdown, COLUMN_WIDTH, ROW_HEIGHT, TABLE_LIMITS, type TableConfig } from '@/types/table';

const props = defineProps<{ modelValue?: Record<string, unknown>; content?: string }>();
const emit = defineEmits<{
  'update:modelValue': [value: Record<string, unknown>];
  'update:content': [value: string];
}>();
const config = ref<TableConfig | null>(null);
const parseError = ref('');
const message = ref('');
const activeId = ref('');
const selectedRow = ref(0);
const selectedColumn = ref(0);
const sheet = computed(() => config.value?.sheets.find((item) => item.id === activeId.value) ?? config.value?.sheets[0]);

/* ---------- 提交链路瘦身：回声不重解析 + 发射防抖 ----------
 * 大表（500 行 × 40 列）上 parseTableConfig（全量校验 + 深拷贝）、tableToMarkdown、
 * JSON 序列化都是全表扫描；协同保存/回读会让 modelValue 换引用回来，若不拦住，
 * 每敲一个字都要再拖一次全表（实测单键 300ms 卡顿的主因之一）。 */
const EMIT_DEBOUNCE_MS = 300;
/** 最近几次本地提交的序列化：父级原样回读（协同回声、meta 合并）时直接跳过 */
const recentEmitted = new Set<string>();
let localConfigJson = '';
let pendingCommit: { config: TableConfig; markdown: string } | null = null;
let emitTimer: ReturnType<typeof setTimeout> | null = null;

function flushCommit() {
  if (emitTimer) { clearTimeout(emitTimer); emitTimer = null; }
  const payload = pendingCommit;
  pendingCommit = null;
  if (!payload) return;
  emit('update:modelValue', { ...payload.config });
  emit('update:content', payload.markdown);
}

watch(() => props.modelValue, (raw) => {
  if (emptyTableConfig(raw)) { config.value = null; parseError.value = ''; return; }
  const rawJson = JSON.stringify(raw);
  if (rawJson === localConfigJson || recentEmitted.has(rawJson)) return;
  const result = parseTableConfig(raw);
  config.value = result.ok ? result.value : null;
  parseError.value = result.ok ? '' : result.error;
  if (result.ok) localConfigJson = JSON.stringify(result.value);
  if (result.ok && !result.value.sheets.some((item) => item.id === activeId.value)) activeId.value = result.value.sheets[0].id;
  selectedRow.value = Math.min(selectedRow.value, (sheet.value?.rows.length ?? 1) - 1);
  selectedColumn.value = Math.min(selectedColumn.value, (sheet.value?.rows[0].length ?? 1) - 1);
}, { immediate: true });

function commit(next: TableConfig): boolean {
  const parsed = parseTableConfig(next);
  if (!parsed.ok) { message.value = parsed.error; return false; }
  config.value = parsed.value;
  message.value = '';
  // 先记账再发射：父级把同内容引用传回来时（pageConfig 换引用）watch 直接跳过
  localConfigJson = JSON.stringify(parsed.value);
  recentEmitted.add(localConfigJson);
  if (recentEmitted.size > 8) {
    const oldest = recentEmitted.values().next().value;
    if (oldest) recentEmitted.delete(oldest);
  }
  pendingCommit = { config: parsed.value, markdown: tableToMarkdown(parsed.value) };
  if (emitTimer) clearTimeout(emitTimer);
  emitTimer = setTimeout(flushCommit, EMIT_DEBOUNCE_MS);
  return true;
}
onBeforeUnmount(flushCommit);

function mutate(change: (rows: string[][]) => void): boolean {
  if (!config.value || !sheet.value) return false;
  // 只深拷贝当前工作表的行，其余工作表按引用保留（真正的深拷贝由 commit 里的 parse 统一做）
  const next: TableConfig = {
    version: 1,
    sheets: config.value.sheets.map((item) => item.id === sheet.value!.id
      ? { ...item, rows: item.rows.map((row) => [...row]) }
      : item),
  };
  change(next.sheets.find((item) => item.id === sheet.value!.id)!.rows);
  return commit(next);
}
function initialize() {
  if (props.content?.trim() && !window.confirm('创建表格将替换现有正文。请先复制下方原文留存，是否继续？')) return;
  const first = createTableSheet();
  activeId.value = first.id;
  commit({ version: 1, sheets: [first] });
}
function changeSheet(id: string) {
  activeId.value = id; selectedRow.value = 0; selectedColumn.value = 0; message.value = '';
}
/* ---------- 无限网格：视口内始终铺满空格子，与表格软件一致 ---------- */
const viewportRef = ref<HTMLElement | null>(null);
const viewport = ref({ width: 0, height: 0 });
/** 视口之外多渲染一点，滚动时不会立刻看到空白 */
const FILL_EXTRA_COLUMNS = 3;
const FILL_EXTRA_ROWS = 10;
const MIN_VISIBLE_COLUMNS = 8;

const dataColumns = computed(() => sheet.value?.rows[0]?.length ?? 1);
const dataRows = computed(() => sheet.value?.rows.length ?? 1);
const widthOf = (index: number) => columnWidths.value[index] ?? COLUMN_WIDTH.default;
const heightOf = (index: number) => rowHeights.value[index] ?? ROW_HEIGHT.default;

/** 渲染的列数：至少铺满视口宽度；数据比视口宽时以数据为准 */
const displayColumns = computed(() => {
  const base = Math.max(dataColumns.value, MIN_VISIBLE_COLUMNS);
  const available = Math.max(240, viewport.value.width - ROW_HEAD_WIDTH);
  let used = 0;
  let count = 0;
  while (count < TABLE_LIMITS.columns) {
    const next = used + widthOf(count);
    if (count >= base && next > available) break;
    used = next;
    count += 1;
  }
  return Math.min(TABLE_LIMITS.columns, Math.max(base, count + FILL_EXTRA_COLUMNS));
});

/** 渲染的行数：至少铺满视口高度，数据更多时以数据为准 */
const displayRows = computed(() => {
  const base = dataRows.value;
  const available = Math.max(120, viewport.value.height) + FILL_EXTRA_ROWS * ROW_HEIGHT.default;
  let used = 0;
  let count = 0;
  while (count < TABLE_LIMITS.rows) {
    used += heightOf(count);
    count += 1;
    if (count >= base && used >= available) break;
  }
  return Math.min(TABLE_LIMITS.rows, Math.max(base, count));
});

const renderedColumns = computed(() => Array.from({ length: displayColumns.value }, (_, index) => index));
const renderedRows = computed(() => Array.from({ length: displayRows.value }, (_, index) => index));

function cellAt(row: number, column: number): string {
  return sheet.value?.rows[row]?.[column] ?? '';
}

let viewportObserver: ResizeObserver | null = null;
function observeViewport(el: HTMLElement | null) {
  viewportObserver?.disconnect();
  viewportObserver = null;
  if (!el || typeof ResizeObserver === 'undefined') return;
  viewportObserver = new ResizeObserver(() => {
    viewport.value = { width: el.clientWidth, height: el.clientHeight };
  });
  viewportObserver.observe(el);
  viewport.value = { width: el.clientWidth, height: el.clientHeight };
}
watch(viewportRef, (el) => observeViewport(el));
onBeforeUnmount(() => viewportObserver?.disconnect());

/* ---------- 表头筛选（默认可用，与表格软件的自动筛选一致） ---------- */
const filterValues = ref<Record<number, string[]>>({});
const filterOpenColumn = ref<number | null>(null);
const filterDraft = ref<string[]>([]);
/** 面板视口坐标（fixed 定位，贴在被点击的列表头下方） */
const filterPos = ref({ left: 16, top: 80 });

const filteredColumns = computed(() =>
  Object.entries(filterValues.value)
    .filter(([, values]) => values.length > 0)
    .map(([column]) => Number(column))
);

/** 参与筛选的数据行（不含表头）；表头始终显示 */
const visibleRows = computed(() => {
  const all = renderedRows.value;
  const active = Object.entries(filterValues.value).filter(([, values]) => values.length);
  if (!active.length) return all;
  return all.filter((rowIndex) => {
    if (rowIndex === 0) return true;
    if (rowIndex >= dataRows.value) return false;
    return active.every(([column, values]) => values.includes(cellAt(rowIndex, Number(column))));
  });
});

function distinctValues(column: number): string[] {
  const seen = new Set<string>();
  for (let row = 1; row < dataRows.value; row += 1) {
    const value = cellAt(row, column).trim();
    if (value) seen.add(value);
  }
  return [...seen].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
}

/* ---------- 行虚拟化：大表只渲染视口附近的行，视口外的用占位行撑高度 ----------
 * 全量渲染时 500 行 × 12 列就是 6000 个 textarea，每次配置变更 Vue 都要 patch 一遍。
 * 在「筛选后的可见行列表」上取滚动窗口，行高来自 rowHeights（拖动调整仍然所见即所得）。
 * 滚动容器不一定是本组件（表格高时整个编辑区都是页面级滚动），
 * 因此用几何换算对最近的可滚动祖先取窗，兼容任意一层滚动。 */
const VIRTUAL_WINDOW_MIN_ROWS = 80;
const VIRTUAL_BUFFER_ROWS = 10;
/** 视口顶部对应的表内纵向偏移（行偏移坐标系） */
const scrollTop = ref(0);
/** 真实滚动视口的高度 */
const viewportHeight = ref(0);
let windowRaf = 0;

function findScrollParent(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement;
  while (node && node !== document.body) {
    if (node.scrollHeight > node.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(node).overflowY)) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function updateVirtualWindow() {
  const el = viewportRef.value;
  if (!el) return;
  const scroller = findScrollParent(el);
  const scrollerTop = scroller ? scroller.getBoundingClientRect().top : 0;
  viewportHeight.value = scroller ? scroller.clientHeight : window.innerHeight;
  scrollTop.value = scrollerTop - el.getBoundingClientRect().top;
}

function scheduleWindowUpdate() {
  if (windowRaf) return;
  windowRaf = requestAnimationFrame(() => {
    windowRaf = 0;
    updateVirtualWindow();
  });
}

function onGridScroll(e?: Event) {
  // 筛选面板固定在视口坐标上，网格一滚就与表头脱开——直接关闭（面板内部的滚动除外）
  if (
    filterOpenColumn.value !== null &&
    !(e?.target instanceof Element && e.target.closest('.table-editor__filter'))
  ) {
    filterOpenColumn.value = null;
  }
  scheduleWindowUpdate();
}

const rowOffsets = computed(() => {
  const offsets: number[] = [0];
  let acc = 0;
  for (const rowIndex of visibleRows.value) {
    acc += heightOf(rowIndex);
    offsets.push(acc);
  }
  return offsets;
});

const virtualRows = computed(() => {
  const list = visibleRows.value;
  const offsets = rowOffsets.value;
  const total = offsets[list.length] ?? 0;
  if (list.length <= VIRTUAL_WINDOW_MIN_ROWS) return { rows: list, top: 0, bottom: 0 };
  const viewHeight = Math.max(200, viewportHeight.value);
  const topLimit = scrollTop.value - VIRTUAL_BUFFER_ROWS * ROW_HEIGHT.default;
  const bottomLimit = scrollTop.value + viewHeight + VIRTUAL_BUFFER_ROWS * ROW_HEIGHT.default;
  let lo = 0;
  let hi = list.length - 1;
  let start = list.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((offsets[mid + 1] ?? total) > topLimit) { start = mid; hi = mid - 1; }
    else lo = mid + 1;
  }
  let end = start;
  while (end < list.length && (offsets[end] ?? total) < bottomLimit) end += 1;
  return {
    rows: list.slice(start, end),
    top: offsets[start] ?? 0,
    bottom: total - (offsets[end] ?? total),
  };
});

onMounted(() => {
  document.addEventListener('scroll', onGridScroll, { capture: true, passive: true });
  void nextTick(updateVirtualWindow);
});
onBeforeUnmount(() => {
  document.removeEventListener('scroll', onGridScroll, { capture: true });
  if (windowRaf) cancelAnimationFrame(windowRaf);
});

function openFilter(column: number, event?: MouseEvent) {
  selectedColumn.value = column;
  filterOpenColumn.value = column;
  const current = filterValues.value[column];
  filterDraft.value = current ? [...current] : distinctValues(column);
  // 面板 fixed 定位（视口坐标）贴在表头下：sticky 列头滚动后仍对得上，
  // 且 Teleport 出 contain:paint 容器后不再被裁切
  const head = (event?.currentTarget as HTMLElement | undefined)?.closest('th');
  const r = head?.getBoundingClientRect();
  const panelWidth = Math.min(288, window.innerWidth - 16);
  filterPos.value = {
    left: r ? Math.min(Math.max(8, r.left), window.innerWidth - panelWidth - 8) : 16,
    top: r ? Math.min(r.bottom + 4, Math.max(8, window.innerHeight - 260)) : 80,
  };
}

function applyFilter() {
  const column = filterOpenColumn.value;
  if (column === null) return;
  const all = distinctValues(column);
  const picked = filterDraft.value;
  const next = { ...filterValues.value };
  if (!picked.length || picked.length === all.length) delete next[column];
  else next[column] = picked;
  filterValues.value = next;
  filterOpenColumn.value = null;
}

function clearFilter(column: number) {
  const next = { ...filterValues.value };
  delete next[column];
  filterValues.value = next;
  filterOpenColumn.value = null;
}

function clearAllFilters() {
  filterValues.value = {};
}

function toggleFilterValue(value: string) {
  filterDraft.value = filterDraft.value.includes(value)
    ? filterDraft.value.filter((item) => item !== value)
    : [...filterDraft.value, value];
}

/** 写入单元格：超出已有范围时自动扩表，实现「无限表格」 */
function writeCell(row: number, column: number, value: string) {
  mutate((rows) => {
    while (rows.length <= row) rows.push(Array(rows[0]?.length ?? 1).fill(''));
    const width = Math.max(rows[0]?.length ?? 1, column + 1);
    rows.forEach((item) => { while (item.length < width) item.push(''); });
    rows[row][column] = value.slice(0, TABLE_LIMITS.cellLength);
  });
}

function editCell(event: Event, row: number, column: number) {
  const input = event.target as HTMLTextAreaElement;
  const previous = cellAt(row, column);
  const next = input.value;
  // 空格子不落库，避免铺满视口的空行把配置撑大
  if (!next && row >= dataRows.value) return;
  if (!next && column >= dataColumns.value) return;
  mutate((rows) => {
    while (rows.length <= row) rows.push(Array(rows[0]?.length ?? 1).fill(''));
    const width = Math.max(rows[0]?.length ?? 1, column + 1);
    rows.forEach((item) => { while (item.length < width) item.push(''); });
    rows[row][column] = next.slice(0, TABLE_LIMITS.cellLength);
  });
  if (!next) input.value = previous === next ? '' : next;
}
function addRow() { mutate((rows) => rows.push(rows[0].map(() => ''))); }
function addColumn() { mutate((rows) => rows.forEach((row, index) => row.push(index ? '' : `列 ${row.length + 1}`))); }
function deleteRow() {
  if (!sheet.value || selectedRow.value === 0) return;
  if (!window.confirm(`删除第 ${selectedRow.value} 行数据？`)) return;
  if (mutate((rows) => rows.splice(selectedRow.value, 1))) selectedRow.value = 0;
}
function deleteColumn() {
  if (!sheet.value || sheet.value.rows[0].length <= 1) return;
  if (!window.confirm(`删除第 ${selectedColumn.value + 1} 列及其全部数据？`)) return;
  if (mutate((rows) => rows.forEach((row) => row.splice(selectedColumn.value, 1)))) selectedColumn.value = 0;
}
/** 排序入口只在列筛选面板里（和表格软件一样），点完即按该列重排并关闭面板 */
function sort(column: number, descending: boolean) {
  mutate((rows) => rows.splice(0, rows.length, ...sortTableRows(rows, column, descending)));
  selectedColumn.value = column;
  selectedRow.value = 0;
  filterOpenColumn.value = null;
}
function addSheet() {
  if (!config.value) return;
  let number = 1;
  while (config.value.sheets.some((item) => item.name === `工作表 ${number}`)) number++;
  const added = createTableSheet(`工作表 ${number}`);
  if (commit({ ...config.value, sheets: [...config.value.sheets, added] })) changeSheet(added.id);
}
function renameSheet() {
  if (!sheet.value || !config.value) return;
  const name = window.prompt('工作表名称（最多 80 字，不可重复）', sheet.value.name);
  if (name === null) return;
  commit({ ...config.value, sheets: config.value.sheets.map((item) => item.id === sheet.value!.id ? { ...item, name: name.trim() } : item) });
}
function deleteSheet() {
  if (!sheet.value || !config.value || config.value.sheets.length <= 1) return;
  if (!window.confirm(`删除工作表「${sheet.value.name}」及其中全部数据？`)) return;
  const next = { ...config.value, sheets: config.value.sheets.filter((item) => item.id !== sheet.value!.id) };
  if (commit(next)) changeSheet(next.sheets[0].id);
}
/** 列标：A、B…Z、AA…（与电子表格一致，最多 40 列） */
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

/** 活动单元格引用，如 B3；首行是表头行，编号从 1 开始 */
const activeRef = computed(() => `${columnLabel(selectedColumn.value)}${selectedRow.value + 1}`);

/** 编辑栏：显示并可编辑当前单元格的完整内容（长文本在格子里放不下时在这里改） */
const activeCellValue = computed({
  get: () => cellAt(selectedRow.value, selectedColumn.value),
  set: (value: string) => {
    if (!value && selectedRow.value >= dataRows.value) return;
    writeCell(selectedRow.value, selectedColumn.value, value);
  }
});

function selectCell(row: number, column: number) {
  selectedRow.value = row;
  selectedColumn.value = column;
}

/* ---------- 行高 / 列宽拖动调整（与表格软件一致，拖动时只改本地，松手才落库） ---------- */

const columnWidths = ref<number[]>([]);
const rowHeights = ref<number[]>([]);
/** 正在拖动的目标：拖动过程中不写 config，避免每帧深拷贝整张表 */
const resizing = ref<{ kind: 'column' | 'row'; index: number } | null>(null);
let dragStart = { pointer: 0, size: 0 };

/** 行标头宽度（与 CSS 里 .table-editor__row-head 一致），用于算整表宽度 */
const ROW_HEAD_WIDTH = 44;

/** 固定布局下表格宽度 = 行标头 + 各列宽之和：这样拖动后的列宽才是所见即所得 */
const gridWidth = computed(() =>
  ROW_HEAD_WIDTH + columnWidths.value.reduce((sum, width) => sum + width, 0)
);

function syncSizes() {
  const width = sheet.value?.rows[0].length ?? 0;
  const height = sheet.value?.rows.length ?? 0;
  columnWidths.value = Array.from({ length: width }, (_, i) => sheet.value?.columnWidths?.[i] ?? COLUMN_WIDTH.default);
  rowHeights.value = Array.from({ length: height }, (_, i) => sheet.value?.rowHeights?.[i] ?? ROW_HEIGHT.default);
}
watch(sheet, syncSizes, { immediate: true });

function startResize(kind: 'column' | 'row', index: number, event: PointerEvent) {
  event.preventDefault();
  event.stopPropagation();
  resizing.value = { kind, index };
  dragStart = {
    pointer: kind === 'column' ? event.clientX : event.clientY,
    size: kind === 'column' ? columnWidths.value[index] : rowHeights.value[index],
  };
  // 监听挂在 window 上而不是依赖 setPointerCapture：
  // 指针离开把手（甚至离开窗口）时仍能继续拖动，松手也一定收得到。
  window.addEventListener('pointermove', moveResize);
  window.addEventListener('pointerup', endResize);
  window.addEventListener('pointercancel', endResize);
}

function stopResizeListeners() {
  window.removeEventListener('pointermove', moveResize);
  window.removeEventListener('pointerup', endResize);
  window.removeEventListener('pointercancel', endResize);
}
onBeforeUnmount(stopResizeListeners);

function moveResize(event: PointerEvent) {
  const state = resizing.value;
  if (!state) return;
  event.preventDefault();
  const delta = (state.kind === 'column' ? event.clientX : event.clientY) - dragStart.pointer;
  const limits = state.kind === 'column' ? COLUMN_WIDTH : ROW_HEIGHT;
  const next = Math.min(limits.max, Math.max(limits.min, Math.round(dragStart.size + delta)));
  if (state.kind === 'column') columnWidths.value[state.index] = next;
  else rowHeights.value[state.index] = next;
}

/** 松手才写回配置：整张表只提交一次 */
function endResize() {
  stopResizeListeners();
  if (!resizing.value || !config.value || !sheet.value) {
    resizing.value = null;
    return;
  }
  const { kind } = resizing.value;
  resizing.value = null;
  const target = config.value.sheets.find((item) => item.id === sheet.value!.id);
  if (!target) return;
  commit({
    ...config.value,
    sheets: config.value.sheets.map((item) => item.id !== target.id ? item : {
      ...item,
      ...(kind === 'column' ? { columnWidths: [...columnWidths.value] } : { rowHeights: [...rowHeights.value] }),
    }),
  });
}

/** 双击列/行边界恢复默认尺寸 */
function resetColumnWidth(index: number) {
  if (!config.value || !sheet.value) return;
  columnWidths.value[index] = COLUMN_WIDTH.default;
  commit({
    ...config.value,
    sheets: config.value.sheets.map((item) => item.id !== sheet.value!.id ? item : { ...item, columnWidths: [...columnWidths.value] }),
  });
}
function resetRowHeight(index: number) {
  if (!config.value || !sheet.value) return;
  rowHeights.value[index] = ROW_HEIGHT.default;
  commit({
    ...config.value,
    sheets: config.value.sheets.map((item) => item.id !== sheet.value!.id ? item : { ...item, rowHeights: [...rowHeights.value] }),
  });
}

function paste(event: ClipboardEvent, row: number, column: number) {
  const text = event.clipboardData?.getData('text/plain');
  if (text == null) return;
  if (!text.includes('\t') && !/[\r\n]/.test(text)) {
    const input = event.target as HTMLTextAreaElement;
    if (input.value.length - (input.selectionEnd - input.selectionStart) + text.length > TABLE_LIMITS.cellLength) {
      event.preventDefault();
      message.value = '粘贴后的单元格超过 10000 字，未修改表格。';
    }
    return;
  }
  event.preventDefault();
  try {
    const pasted = parseTableTsv(text);
    const width = Math.max(...pasted.map((item) => item.length)) + column;
    if (width > TABLE_LIMITS.columns || row + pasted.length > TABLE_LIMITS.rows) throw new Error('粘贴范围超过每表 501 行（含表头）、40 列的上限。');
    mutate((rows) => {
      const columns = Math.max(width, rows[0].length);
      while (rows.length < row + pasted.length) rows.push(Array(columns).fill(''));
      rows.forEach((item) => { while (item.length < columns) item.push(''); });
      pasted.forEach((item, r) => item.forEach((value, c) => { rows[row + r][column + c] = value; }));
    });
  } catch (error) { message.value = error instanceof Error ? error.message : '粘贴失败，未修改表格。'; }
}
</script>

<template>
  <section class="table-editor" aria-label="表格编辑器">
    <template v-if="config && sheet">
      <!-- 极简工具条：只留删除；排序在列筛选面板里，其余操作直接在网格里完成 -->
      <div class="table-editor__bar" aria-label="表格操作">
        <button type="button" :disabled="selectedRow === 0 || selectedRow >= dataRows" @click="deleteRow">删除行</button>
        <button type="button" :disabled="selectedColumn >= dataColumns" @click="deleteColumn">删除列</button>
        <span v-if="filteredColumns.length" class="table-editor__bar-note">
          已筛选 {{ filteredColumns.length }} 列（{{ dataRows - 1 }} 行中显示 {{ visibleRows.length - 1 }} 行）
          <button type="button" class="table-editor__link" @click="clearAllFilters">清除筛选</button>
        </span>
      </div>

      <!-- 名称框 + 编辑栏 -->
      <div class="table-editor__formula">
        <span class="table-editor__ref" aria-live="polite">{{ activeRef }}</span>
        <span class="table-editor__fx" aria-hidden="true">fx</span>
        <input
          v-model="activeCellValue"
          class="table-editor__formula-input"
          type="text"
          :maxlength="TABLE_LIMITS.cellLength"
          :aria-label="`编辑 ${activeRef} 单元格内容`"
          placeholder="输入内容"
        />
      </div>

      <p v-if="message" role="alert" class="table-editor__error">{{ message }}</p>

      <div ref="viewportRef" class="table-editor__scroll" @scroll.passive="onGridScroll">
        <table class="table-editor__grid" :style="{ width: `${gridWidth}px` }">
          <thead>
            <tr>
              <th class="table-editor__corner" aria-hidden="true"></th>
              <th
                v-for="columnIndex in renderedColumns"
                :key="columnIndex"
                scope="col"
                class="table-editor__col-head"
                :class="{ selected: selectedColumn === columnIndex, filtered: filteredColumns.includes(columnIndex) }"
                :style="{ width: `${widthOf(columnIndex)}px`, minWidth: `${widthOf(columnIndex)}px` }"
              >
                <span class="table-editor__col-label">{{ columnLabel(columnIndex) }}</span>
                <button
                  type="button"
                  class="table-editor__filter-btn"
                  :class="{ 'table-editor__filter-btn--on': filteredColumns.includes(columnIndex) }"
                  :aria-expanded="filterOpenColumn === columnIndex"
                  :aria-label="`筛选 ${columnLabel(columnIndex)} 列`"
                  title="按本列内容筛选、排序"
                  @click.stop="openFilter(columnIndex, $event)"
                >▾</button>
                <span
                  class="table-editor__col-grip"
                  role="separator"
                  aria-orientation="vertical"
                  :aria-label="`拖动调整 ${columnLabel(columnIndex)} 列宽`"
                  title="拖动调整列宽，双击恢复默认"
                  @pointerdown="startResize('column', columnIndex, $event)"
                  @dblclick.stop="resetColumnWidth(columnIndex)"
                />
              </th>
            </tr>
          </thead>
          <tbody>
            <!-- 视口外的行用占位行撑高度（行虚拟化），滚动时窗口跟随 -->
            <tr v-if="virtualRows.top > 0" aria-hidden="true" class="table-editor__spacer">
              <td :colspan="renderedColumns.length + 1" :style="{ height: `${virtualRows.top}px` }"></td>
            </tr>
            <tr v-for="rowIndex in virtualRows.rows" :key="rowIndex">
              <th
                scope="row"
                class="table-editor__row-head"
                :class="{ selected: selectedRow === rowIndex }"
                :style="{ height: `${heightOf(rowIndex)}px` }"
              >
                {{ rowIndex + 1 }}
                <span
                  class="table-editor__row-grip"
                  role="separator"
                  aria-orientation="horizontal"
                  :aria-label="`拖动调整第 ${rowIndex + 1} 行高`"
                  title="拖动调整行高，双击恢复默认"
                  @pointerdown="startResize('row', rowIndex, $event)"
                  @dblclick.stop="resetRowHeight(rowIndex)"
                />
              </th>
              <td
                v-for="columnIndex in renderedColumns"
                :key="columnIndex"
                class="table-editor__cell"
                :class="{
                  'table-editor__cell--head-row': rowIndex === 0,
                  'table-editor__cell--active': selectedRow === rowIndex && selectedColumn === columnIndex,
                  'table-editor__cell--marked': selectedRow === rowIndex || selectedColumn === columnIndex,
                }"
                :style="{
                  width: `${widthOf(columnIndex)}px`,
                  minWidth: `${widthOf(columnIndex)}px`,
                  height: `${heightOf(rowIndex)}px`,
                }"
              >
                <textarea
                  :value="cellAt(rowIndex, columnIndex)"
                  rows="1"
                  :maxlength="TABLE_LIMITS.cellLength"
                  spellcheck="false"
                  :aria-label="`${sheet.name} ${columnLabel(columnIndex)}${rowIndex + 1}`"
                  @focus="selectCell(rowIndex, columnIndex)"
                  @input="editCell($event, rowIndex, columnIndex)"
                  @paste="paste($event, rowIndex, columnIndex)"
                />
              </td>
            </tr>
            <tr v-if="virtualRows.bottom > 0" aria-hidden="true" class="table-editor__spacer">
              <td :colspan="renderedColumns.length + 1" :style="{ height: `${virtualRows.bottom}px` }"></td>
            </tr>
          </tbody>
        </table>

        <!-- 列筛选面板：勾选要显示的取值。Teleport 到 body——容器 contain:paint 会裁切
             fixed 子元素，留在滚动容器里会出现「滚动后找不到面板/被裁半边」 -->
        <Teleport to="body">
          <div
            v-if="filterOpenColumn !== null"
            class="table-editor__filter"
            role="dialog"
            aria-label="筛选"
            :style="{ left: `${filterPos.left}px`, top: `${filterPos.top}px` }"
          >
            <p class="table-editor__filter-title">{{ columnLabel(filterOpenColumn) }} 列筛选</p>
            <div class="table-editor__filter-sort">
              <button type="button" @click="sort(filterOpenColumn, false)">↑ 升序</button>
              <button type="button" @click="sort(filterOpenColumn, true)">↓ 降序</button>
            </div>
            <div class="table-editor__filter-list">
              <label v-for="value in distinctValues(filterOpenColumn)" :key="value" class="table-editor__filter-item">
                <input
                  type="checkbox"
                  :checked="filterDraft.includes(value)"
                  @change="toggleFilterValue(value)"
                />
                <span>{{ value }}</span>
              </label>
              <p v-if="!distinctValues(filterOpenColumn).length" class="table-editor__filter-empty">该列暂无可筛选的内容</p>
            </div>
            <div class="table-editor__filter-actions">
              <button type="button" @click="filterDraft = distinctValues(filterOpenColumn!)">全选</button>
              <button type="button" @click="filterDraft = []">全不选</button>
              <button type="button" class="table-editor__primary-sm" @click="applyFilter">确定</button>
              <button type="button" @click="clearFilter(filterOpenColumn!)">清除筛选</button>
              <button type="button" @click="filterOpenColumn = null">取消</button>
            </div>
          </div>
        </Teleport>
      </div>

      <div class="table-editor__sheets" aria-label="工作表">
        <button
          v-for="item in config.sheets"
          :key="item.id"
          type="button"
          class="table-editor__tab"
          :aria-pressed="item.id === sheet.id"
          @click="changeSheet(item.id)"
        >{{ item.name }}</button>
        <button type="button" class="table-editor__tab table-editor__tab--ghost" :disabled="config.sheets.length >= TABLE_LIMITS.sheets" title="新建工作表" @click="addSheet">＋</button>
        <span class="table-editor__sep" aria-hidden="true" />
        <button type="button" @click="renameSheet">重命名</button>
        <button type="button" :disabled="config.sheets.length <= 1" @click="deleteSheet">删除工作表</button>
        <span class="table-editor__bar-note">{{ dataRows - 1 }} 行 × {{ dataColumns }} 列</span>
      </div>
    </template>
    <div v-else class="table-editor__empty">
      <p v-if="parseError" role="alert" class="table-editor__error">{{ parseError }} 当前禁止编辑，以免覆盖原始数据。</p>
      <template v-else>
        <h3>新建表格</h3>
        <p>打开就是一张铺满的表格，直接输入即可扩展行列；表头可筛选。</p>
        <button type="button" class="table-editor__primary" @click="initialize">创建表格</button>
      </template>
      <p v-if="content?.trim()">现有正文（创建表格前请留存）</p>
      <pre v-if="content?.trim()">{{ content }}</pre>
    </div>
  </section>
</template>

<style scoped>
.table-editor { display: flex; flex-direction: column; height: 100%; min-height: 0; color: var(--iwiki-fg); background: #fff; }
.table-editor__bar,
.table-editor__sheets {
  display: flex; align-items: center; flex-wrap: wrap; gap: .375rem;
  padding: .4rem .75rem; flex-shrink: 0; background: #fff;
}
.table-editor__bar { border-bottom: 1px solid var(--iwiki-border-subtle, #e5e7eb); }
.table-editor__sheets { border-top: 1px solid var(--iwiki-border-subtle, #e5e7eb); }
.table-editor button {
  padding: .28rem .55rem; border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 4px; background: #fff; color: inherit;
  font: inherit; font-size: .78rem; cursor: pointer;
}
.table-editor button:hover:not(:disabled) { border-color: var(--iwiki-primary); color: var(--iwiki-primary); }
.table-editor button:disabled { opacity: .4; cursor: not-allowed; }
.table-editor__sep { width: 1px; height: 1rem; background: var(--iwiki-border-subtle, #e5e7eb); }
.table-editor__bar-note { color: var(--iwiki-muted-fg); font-size: .72rem; }
.table-editor__link { padding: 0 .2rem !important; border: 0 !important; background: none !important; color: var(--iwiki-primary) !important; }
.table-editor__link:hover { text-decoration: underline; }

/* 名称框 + 编辑栏 */
.table-editor__formula {
  display: flex; align-items: center; gap: .5rem; flex-shrink: 0;
  padding: .3rem .75rem; background: #fff;
  border-bottom: 1px solid var(--iwiki-border-subtle, #e5e7eb);
}
.table-editor__ref {
  min-width: 3.5rem; padding: .2rem .5rem; text-align: center;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb); border-radius: 4px;
  background: var(--iwiki-muted, #f3f4f6); font-size: .78rem; font-variant-numeric: tabular-nums;
}
.table-editor__fx { color: var(--iwiki-muted-fg); font-size: .78rem; font-style: italic; }
.table-editor__formula-input {
  flex: 1; min-width: 0; padding: .25rem .5rem; border: 1px solid transparent;
  border-radius: 4px; background: transparent; color: inherit; font: inherit; font-size: .8125rem;
}
.table-editor__formula-input:focus { outline: none; border-color: var(--iwiki-border-subtle, #e5e7eb); background: #fff; }

/* 网格：铺满、可滚动、行列标头固定。
   contain:layout+paint 把内部布局封在容器里——外层（如评论栏收起的宽度过渡）
   改变容器宽度时，内部表格宽度是显式像素值、不随容器变化，不再每帧全量重排 */
.table-editor__scroll { position: relative; overflow: auto; flex: 1; min-height: 0; contain: layout paint; }
.table-editor__grid { border-collapse: separate; border-spacing: 0; table-layout: fixed; font-size: .8125rem; background: #fff; }
.table-editor__spacer td { border: 0 !important; background: #fff; }
.table-editor__grid th,
.table-editor__grid td { padding: 0; border-right: 1px solid #e2e5ea; border-bottom: 1px solid #e2e5ea; }

.table-editor__corner,
.table-editor__col-head,
.table-editor__row-head {
  position: sticky; background: #f4f5f7; color: #5f6672;
  font-weight: 400; font-size: .72rem; text-align: center; user-select: none;
}
.table-editor__corner { top: 0; left: 0; z-index: 3; width: 2.75rem; min-width: 2.75rem; }
.table-editor__col-head { top: 0; z-index: 2; height: 1.6rem; }
.table-editor__row-head { left: 0; z-index: 1; width: 2.75rem; min-width: 2.75rem; }
.table-editor__col-head.selected,
.table-editor__row-head.selected { background: var(--iwiki-primary-soft, #e6ecff); color: var(--iwiki-primary); font-weight: 600; }
.table-editor__col-head.filtered { background: #eef4ff; }
.table-editor__col-label { pointer-events: none; }

/* 表头筛选按钮与拖动把手 */
.table-editor__filter-btn {
  position: absolute !important; right: .9rem; top: 50%; transform: translateY(-50%);
  padding: .3rem .25rem !important; border: 0 !important; background: none !important;
  color: var(--iwiki-muted-fg) !important; font-size: .78rem !important; line-height: 1;
}
.table-editor__filter-btn--on { color: var(--iwiki-primary) !important; font-weight: 700; }
.table-editor__col-grip, .table-editor__row-grip { position: absolute; z-index: 4; touch-action: none; }
.table-editor__col-grip { top: 0; right: -3px; width: 7px; height: 100%; cursor: col-resize; }
.table-editor__row-grip { left: 0; bottom: -3px; width: 100%; height: 7px; cursor: row-resize; }
.table-editor__col-grip:hover, .table-editor__row-grip:hover { background: color-mix(in srgb, var(--iwiki-primary) 45%, transparent); }

.table-editor__cell { background: #fff; overflow: hidden; }
.table-editor__cell--head-row { background: #f4f5f7; font-weight: 600; }
.table-editor__cell--marked { background: #f8faff; }
.table-editor__cell--head-row.table-editor__cell--marked { background: #eef1f5; }
.table-editor__cell--active { outline: 2px solid var(--iwiki-primary); outline-offset: -2px; z-index: 1; }
.table-editor__cell textarea {
  display: block; box-sizing: border-box; width: 100%; height: 100%;
  padding: .3rem .5rem; border: 0; background: transparent; color: inherit;
  font: inherit; line-height: 1.3; resize: none; overflow: hidden; white-space: nowrap;
}
.table-editor__cell textarea:focus { outline: none; background: #fff; }

/* 列筛选面板（Teleport 到 body，fixed 视口坐标，见 openFilter） */
.table-editor__filter {
  position: fixed; z-index: 80; width: max-content; min-width: 12rem; max-width: min(18rem, calc(100vw - 16px));
  max-height: calc(100dvh - 16px); overflow: auto;
  padding: .5rem; border: 1px solid var(--iwiki-border-subtle, #e5e7eb); border-radius: 6px;
  background: #fff; box-shadow: 0 8px 24px rgb(15 23 42 / 12%);
}
.table-editor__filter-title { margin: 0 0 .4rem; font-size: .75rem; color: var(--iwiki-muted-fg); }
/* 排序放在筛选面板里，和表格软件的「筛选 → 排序」一致 */
.table-editor__filter-sort { display: flex; gap: .3rem; padding-bottom: .45rem; margin-bottom: .4rem; border-bottom: 1px solid var(--iwiki-border-subtle, #e5e7eb); }
.table-editor__filter-sort button { flex: 1; }
.table-editor__filter-list { max-height: 12rem; overflow: auto; }
.table-editor__filter-item { display: flex; align-items: center; gap: .4rem; padding: .15rem .2rem; font-size: .8rem; }
.table-editor__filter-item span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.table-editor__filter-empty { margin: .2rem; color: var(--iwiki-muted-fg); font-size: .78rem; }
.table-editor__filter-actions { display: flex; flex-wrap: wrap; gap: .3rem; margin-top: .45rem; }
.table-editor__primary-sm { border-color: var(--iwiki-primary) !important; background: var(--iwiki-primary) !important; color: #fff !important; }
/* 触屏：筛选面板里的操作按钮提到可用触点 */
@media (hover: none) and (pointer: coarse) {
  .table-editor__filter-sort button,
  .table-editor__filter-actions button { min-height: 2.25rem; }
}

.table-editor__tab { border-radius: 4px 4px 0 0; font-size: .78rem; }
.table-editor__tab[aria-pressed="true"] {
  background: var(--iwiki-primary-soft, #e6ecff); border-color: var(--iwiki-primary);
  color: var(--iwiki-primary); font-weight: 600;
}
.table-editor__tab--ghost { padding: .28rem .5rem; }
.table-editor__error { color: #b42318; padding: .5rem .75rem; margin: 0; font-size: .8rem; }
.table-editor__empty { overflow: auto; padding: 2rem; }
.table-editor__empty h3 { margin: 0 0 .4rem; font-size: 1rem; }
.table-editor__empty p { color: var(--iwiki-muted-fg); font-size: .85rem; }
.table-editor__primary { padding: .45rem .9rem !important; border-color: var(--iwiki-primary) !important; background: var(--iwiki-primary) !important; color: #fff !important; }
.table-editor pre { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>

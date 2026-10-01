/** 行高列宽与内容分开存：只影响显示，不参与 Markdown 投影与搜索 */
export interface TableSheet {
  id: string;
  name: string;
  rows: string[][];
  columnWidths?: number[];
  rowHeights?: number[];
}
export interface TableConfig { version: 1; sheets: TableSheet[] }

export const TABLE_LIMITS = { sheets: 12, rows: 501, columns: 40, cells: 20000, cellLength: 10000, textLength: 1000000, nameLength: 80 } as const;
/** 列宽 / 行高范围（像素）与默认值：拖动调整后的尺寸持久化在 pageConfig 里 */
export const COLUMN_WIDTH = { min: 60, max: 600, default: 160 } as const;
export const ROW_HEIGHT = { min: 22, max: 200, default: 30 } as const;

function parseSizes(raw: unknown, count: number, min: number, max: number): number[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined;
  // 尺寸只影响显示：越界或非法值就地收敛，不因此拒绝整张表
  return raw.slice(0, count).map((value) => {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : min;
  });
}
export type TableParseResult = { ok: true; value: TableConfig } | { ok: false; error: string };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Reject unsupported data instead of silently truncating or replacing it. */
export function parseTableConfig(raw: unknown): TableParseResult {
  const fail = (error: string): TableParseResult => ({ ok: false, error });
  if (!record(raw) || raw.version !== 1 || !Array.isArray(raw.sheets)) return fail('无法识别表格格式或版本，原始数据已保留。');
  if (Object.keys(raw).some((key) => !['version', 'sheets'].includes(key))) return fail('表格包含当前编辑器不支持的字段，原始数据已保留。');
  if (!raw.sheets.length || raw.sheets.length > TABLE_LIMITS.sheets) return fail(`工作表数量须为 1–${TABLE_LIMITS.sheets}。`);
  const ids = new Set<string>();
  const names = new Set<string>();
  let cells = 0;
  let textLength = 0;
  const sheets: TableSheet[] = [];
  for (const sheet of raw.sheets) {
    if (!record(sheet) || Object.keys(sheet).some((key) => !['id', 'name', 'rows', 'columnWidths', 'rowHeights'].includes(key)) || typeof sheet.id !== 'string' || !sheet.id || sheet.id.length > 100 || ids.has(sheet.id)) return fail('工作表标识或字段无效，原始数据已保留。');
    if (typeof sheet.name !== 'string' || !sheet.name.trim() || sheet.name.length > TABLE_LIMITS.nameLength || names.has(sheet.name.trim())) return fail('工作表名称须非空、唯一且不超过 80 字。');
    if (!Array.isArray(sheet.rows) || sheet.rows.length > TABLE_LIMITS.rows) return fail(`每张工作表最多 ${TABLE_LIMITS.rows - 1} 行数据，另含一行表头。`);
    // The API's initial table config has rows: []; give it an empty header locally,
    // without emitting or persisting anything until the user edits.
    const sourceRows = sheet.rows.length ? sheet.rows : [['']];
    const width = Array.isArray(sourceRows[0]) ? sourceRows[0].length : 0;
    if (!width || width > TABLE_LIMITS.columns) return fail(`每张工作表须为 1–${TABLE_LIMITS.columns} 列。`);
    cells += sourceRows.length * width;
    if (cells > TABLE_LIMITS.cells) return fail(`所有工作表合计最多 ${TABLE_LIMITS.cells} 个单元格。`);
    for (const row of sourceRows) {
      if (!Array.isArray(row) || row.length !== width) return fail('表格行宽不一致，原始数据已保留。');
      for (const cell of row) {
        if (typeof cell !== 'string' || cell.length > TABLE_LIMITS.cellLength) return fail(`单元格须为文本且不超过 ${TABLE_LIMITS.cellLength} 字。`);
        textLength += cell.length;
        if (textLength > TABLE_LIMITS.textLength) return fail('表格文本总量超过 100 万字，原始数据已保留。');
      }
    }
    ids.add(sheet.id);
    names.add(sheet.name.trim());
    const columnWidths = parseSizes(sheet.columnWidths, width, COLUMN_WIDTH.min, COLUMN_WIDTH.max);
    const rowHeights = parseSizes(sheet.rowHeights, sourceRows.length, ROW_HEIGHT.min, ROW_HEIGHT.max);
    sheets.push({
      id: sheet.id,
      name: sheet.name,
      rows: sourceRows.map((row: string[]) => [...row]),
      ...(columnWidths ? { columnWidths } : {}),
      ...(rowHeights ? { rowHeights } : {}),
    });
  }
  return { ok: true, value: { version: 1, sheets } };
}

export function createTableSheet(name = '工作表 1'): TableSheet {
  return { id: `sheet-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}`, name, rows: [['名称', '说明', '状态'], ['', '', ''], ['', '', ''], ['', '', '']] };
}

export function emptyTableConfig(raw: unknown): boolean {
  return raw == null || (record(raw) && Object.keys(raw).length === 0);
}

function markdownText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\\/g, '\\\\').replace(/([|`*_\[\]#])/g, '\\$1').replace(/\r\n|\r|\n/g, '<br>');
}

/** Readable projection for search, exports and history; structured data stays in pageConfig. */
export function tableToMarkdown(config: TableConfig): string {
  return config.sheets.map((sheet) => {
    const rows = sheet.rows.map((row) => `| ${row.map(markdownText).join(' | ')} |`);
    rows.splice(1, 0, `| ${sheet.rows[0].map(() => '---').join(' | ')} |`);
    return `## ${markdownText(sheet.name)}\n\n${rows.join('\n')}`;
  }).join('\n\n') + '\n';
}

export function sortTableRows(rows: string[][], column: number, descending = false): string[][] {
  const direction = descending ? -1 : 1;
  return [rows[0], ...rows.slice(1).sort((a, b) => direction * a[column].localeCompare(b[column], 'zh-CN', { numeric: true, sensitivity: 'base' }))];
}

/** Excel/Sheets TSV, including quoted tabs, newlines and doubled quotes. */
export function parseTableTsv(text: string): string[][] {
  if (text.length > TABLE_LIMITS.textLength) throw new Error('粘贴文本超过 100 万字。');
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  let closed = false;
  const pushCell = () => {
    if (cell.length > TABLE_LIMITS.cellLength) throw new Error('粘贴的单元格超过 10000 字。');
    rows[rows.length - 1].push(cell);
    if (rows[rows.length - 1].length > TABLE_LIMITS.columns) throw new Error('粘贴数据超过 40 列。');
    cell = ''; closed = false;
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else { quoted = false; closed = true; }
      } else cell += char;
    } else if (char === '"' && !cell && !closed) quoted = true;
    else if (char === '\t') pushCell();
    else if (char === '\n' || char === '\r') {
      pushCell();
      if (char === '\r' && text[i + 1] === '\n') i++;
      if (i < text.length - 1) {
        rows.push([]);
        if (rows.length > TABLE_LIMITS.rows) throw new Error('粘贴数据超过 501 行。');
      }
    } else {
      if (closed) throw new Error('粘贴的 TSV 引号格式无效。');
      cell += char;
    }
  }
  if (quoted) throw new Error('粘贴的 TSV 引号未闭合。');
  if (!/[\r\n]$/.test(text) || cell || closed) pushCell();
  return rows;
}

/**
 * 富文档 / Markdown 导出 PDF：用 pdf-lib 在浏览器里排版出一份 A4 矢量 PDF，
 * 不走浏览器打印（window.print 会带上页眉页脚、受暗色模式影响整页变黑、
 * 版式依赖用户打印设置）。
 *
 * 白底黑字、可选中可搜索；中文字体按用到的字子集嵌入（与简历导出同一套字体资源）。
 * 支持的 Markdown 块：标题（h1-h6）、段落、有序/无序列表、代码块、引用、
 * 分隔线、表格、独立图片。行内 **加粗** / *斜体* / `代码` / [链接](url) 的
 * 标记会被剥离成纯文本绘制（中文字体只有一个字重，加粗用「描两遍」的假粗体实现）。
 */
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

/** A4 尺寸（pt） */
const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = { top: 52, right: 50, bottom: 52, left: 50 };
const CONTENT_WIDTH = PAGE.width - MARGIN.left - MARGIN.right;
/** 断行机会：空白、连字符、斜杠，以及中日韩文字（逐字可断） */
const BREAKABLE = /[\s\-/⺀-鿿　-〿＃-Ｏ]/;

const INK = rgb(0.09, 0.11, 0.16);
const SOFT_INK = rgb(0.29, 0.33, 0.41);
const MUTED = rgb(0.45, 0.49, 0.56);
const LINE = rgb(0.85, 0.88, 0.92);
const CODE_BG = rgb(0.96, 0.97, 0.98);

const BODY = 10;
const BODY_LINE = 15.5;
const CODE_LINE = 13.2;

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; start: number; items: { depth: number; text: string }[] }
  | { type: 'code'; lines: string[] }
  | { type: 'quote'; lines: string[] }
  | { type: 'hr' }
  | { type: 'table'; rows: string[][] }
  | { type: 'image'; url: string; alt: string };

/** 字体只按需拉取一次；中文字体放在 public 里懒加载，与简历导出共用同一份资源 */
const FONT_URL = `${import.meta.env.BASE_URL}fonts/resume-cjk.ttf`;
let fontBytes: ArrayBuffer | null = null;

async function loadFontBytes(): Promise<ArrayBuffer> {
  if (fontBytes) return fontBytes;
  const response = await fetch(FONT_URL);
  if (!response.ok) throw new Error('中文字体加载失败，无法导出 PDF');
  fontBytes = await response.arrayBuffer();
  return fontBytes;
}

/** 字体里没有的排版符号退成等价写法，避免 PDF 里凭空消失字符 */
const FALLBACK: Record<string, string> = {
  '–': '-', '—': '-', '‒': '-', '−': '-', '－': '-',
  '’': "'", '‘': "'", '“': '"', '”': '"',
  '·': '·', '…': '...', '→': '->', '✓': 'V', '×': 'x',
};

/* ------------------------------------------------------------------ */
/* Markdown → 块列表（轻量按行解析，覆盖常用块级语法）                     */
/* ------------------------------------------------------------------ */

/** 剥离行内标记：**粗** / *斜* / `码` / ~~删~~ / [文本](链接) → 文本 */
function stripInline(value: string): string {
  let s = value;
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, '$1');
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, '$1');
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '$1');
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2');
  s = s.replace(/~~([^~]+)~~/g, '$1');
  s = s.replace(/`([^`]+)`/g, '$1');
  return s;
}

function splitTableRow(line: string): string[] {
  let cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
  cells = cells.map((c) => stripInline(c.trim()));
  return cells;
}

function isTableDivider(line: string): boolean {
  return /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) && line.includes('-');
}

function parseMarkdownBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i]!;
    const line = raw.trimEnd();

    // 空行
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 代码块
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith('```')) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      i += 1; // 跳过收尾 ```
      blocks.push({ type: 'code', lines: codeLines });
      continue;
    }

    // 标题
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1]!.length, text: stripInline(heading[2]!) });
      i += 1;
      continue;
    }

    // 分隔线
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // 独立图片
    const image = line.trim().match(/^!\[([^\]]*)\]\(([^)\s]+)[^)]*\)$/);
    if (image) {
      blocks.push({ type: 'image', url: image[2]!, alt: image[1]! });
      i += 1;
      continue;
    }

    // 表格（连续的 | 行；第二行是分隔行）
    if (line.includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1]!)) {
      const rows: string[][] = [splitTableRow(line)];
      i += 2; // 跳过分隔行
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim()) {
        rows.push(splitTableRow(lines[i]!));
        i += 1;
      }
      if (rows.length) blocks.push({ type: 'table', rows });
      continue;
    }

    // 引用（连续 > 行合并）
    if (line.trim().startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('>')) {
        quoteLines.push(stripInline(lines[i]!.trim().replace(/^>\s?/, '')));
        i += 1;
      }
      blocks.push({ type: 'quote', lines: quoteLines });
      continue;
    }

    // 列表（含嵌套缩进；连续项合并为一个块）
    const listItem = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (listItem) {
      const items: { depth: number; text: string; ordered: boolean; marker: string }[] = [];
      let start = 1;
      while (i < lines.length) {
        const m = lines[i]!.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (!m) break;
        const indent = m[1]!.replace(/\t/g, '  ').length;
        const ordered = /\d/.test(m[2]!.charAt(0));
        if (!items.length && ordered) {
          const n = Number(m[2]!.replace(/\D/g, ''));
          if (Number.isFinite(n) && n > 0) start = n;
        }
        items.push({ depth: Math.min(2, Math.floor(indent / 2)), text: stripInline(m[3]!), ordered, marker: m[2]! });
        i += 1;
      }
      // 列表项之间隔了一个普通段落行时同样并回来处理过的只有纯列表段
      blocks.push({ type: 'list', ordered: items[0]!.ordered, start, items: items.map(({ depth, text }) => ({ depth, text })) });
      continue;
    }

    // 段落（合并连续非空行）
    const paraLines: string[] = [];
    while (i < lines.length) {
      const l = lines[i]!;
      if (
        !l.trim() ||
        l.trim().startsWith('```') ||
        /^#{1,6}\s/.test(l.trim()) ||
        l.trim().startsWith('>') ||
        /^(\s*)([-*+]|\d+[.)])\s+/.test(l) ||
        (l.includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1]!))
      ) {
        break;
      }
      paraLines.push(stripInline(l.trim()));
      i += 1;
    }
    if (paraLines.length) {
      blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
    } else {
      i += 1;
    }
  }

  return blocks;
}

/* ------------------------------------------------------------------ */
/* 排版引擎（白纸黑字，逐块绘制 + 自动分页）                              */
/* ------------------------------------------------------------------ */

const HEADING_STYLES: Record<number, { size: number; before: number; after: number }> = {
  1: { size: 19, before: 6, after: 10 },
  2: { size: 15.5, before: 16, after: 8 },
  3: { size: 13, before: 13, after: 6 },
  4: { size: 11.6, before: 11, after: 5 },
  5: { size: 11, before: 9, after: 4 },
  6: { size: 10.4, before: 8, after: 4 },
};

/** 文档标题字号（首行 h1 太大时压到与 h1 样式一致即可） */

class DocWriter {
  private supported = new Map<string, string>();

  constructor(
    private readonly doc: PDFDocument,
    private readonly font: PDFFont
  ) {}

  page: PDFPage = this.doc.addPage([PAGE.width, PAGE.height]);
  y = PAGE.height - MARGIN.top;

  text(value: string): string {
    if (!value) return '';
    let out = '';
    for (const char of String(value)) {
      const resolved = this.pick(char);
      if (resolved) out += resolved;
    }
    return out.replace(/\t/g, '    ');
  }

  private pick(char: string): string {
    const cached = this.supported.get(char);
    if (cached !== undefined) return cached;
    const result = this.measure(char) ? char : this.measure(FALLBACK[char] ?? '') ? FALLBACK[char] : '';
    this.supported.set(char, result);
    return result;
  }

  private measure(char: string): boolean {
    if (!char) return false;
    try {
      this.font.widthOfTextAtSize(char, 10);
      return true;
    } catch {
      return false;
    }
  }

  width(value: string, size: number): number {
    return value ? this.font.widthOfTextAtSize(value, size) : 0;
  }

  /** 断行：中文逐字可断，西文只在空白、连字符处断（与简历导出同一套规则） */
  wrap(value: string, size: number, maxWidth: number): string[] {
    const lines: string[] = [];
    for (const paragraph of this.text(value).split(/\r\n|\r|\n/)) {
      let line = '';
      let breakAt = -1;
      const flush = () => {
        const cut = breakAt > 0 ? breakAt : line.length;
        lines.push(line.slice(0, cut).replace(/[ \t]+$/, ''));
        line = line.slice(cut).replace(/^[ \t]+/, '');
        breakAt = -1;
      };
      for (const char of paragraph) {
        if (line && this.width(line + char, size) > maxWidth) flush();
        line += char;
        if (BREAKABLE.test(char)) breakAt = line.length;
      }
      lines.push(line);
    }
    return lines;
  }

  /** 落笔：bold 用「描两遍」的假粗体（中文字体只有一个字重） */
  draw(value: string, x: number, y: number, size: number, color = INK, bold = false) {
    if (!value) return;
    this.page.drawText(value, { x, y, size, font: this.font, color });
    if (bold) this.page.drawText(value, { x: x + 0.34, y, size, font: this.font, color });
  }

  advance(delta: number) {
    this.y -= delta;
  }

  /** 空间不够就翻页（代码块超长时也会从外部调用） */
  ensure(height: number) {
    if (this.y - height < MARGIN.bottom) this.newPage();
  }

  newPage() {
    this.page = this.doc.addPage([PAGE.width, PAGE.height]);
    this.y = PAGE.height - MARGIN.top;
  }

  hrLine() {
    this.page.drawLine({
      start: { x: MARGIN.left, y: this.y },
      end: { x: PAGE.width - MARGIN.right, y: this.y },
      thickness: 0.8,
      color: LINE,
    });
  }
}

/** 绘制一个块，返回实际占用高度之外还需要的前后间距由调用方控制 */
function drawParagraphLines(
  writer: DocWriter,
  lines: string[],
  size: number,
  lineHeight: number,
  options: { indent?: number; color?: ReturnType<typeof rgb>; bold?: boolean; lineGap?: number } = {}
) {
  for (const line of lines) {
    writer.ensure(lineHeight);
    writer.draw(line, MARGIN.left + (options.indent ?? 0), writer.y - size, size, options.color ?? INK, options.bold);
    writer.advance(lineHeight + (options.lineGap ?? 0));
  }
}

/** 相对地址的文档图片转绝对 URL（上传的图片走 /uploads） */
function resolveImageUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const base = typeof window !== 'undefined' ? window.location.origin : '';
  return url.startsWith('/') ? `${base}${url}` : `${base}/${url}`;
}

async function loadImage(doc: PDFDocument, url: string) {
  try {
    const response = await fetch(resolveImageUrl(url), { credentials: 'same-origin' });
    if (!response.ok) return null;
    let blob = await response.blob();
    if (blob.type !== 'image/png' && blob.type !== 'image/jpeg') {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close?.();
      const converted = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!converted) return null;
      blob = converted;
    }
    const bytes = await blob.arrayBuffer();
    return blob.type === 'image/jpeg' ? doc.embedJpg(bytes) : doc.embedPng(bytes);
  } catch {
    return null;
  }
}

function drawBlocks(writer: DocWriter, blocks: Block[]) {
  for (const block of blocks) {
    switch (block.type) {
      case 'heading': {
        const style = HEADING_STYLES[block.level] ?? HEADING_STYLES[6]!;
        writer.advance(style.before);
        const lines = writer.wrap(block.text, style.size, CONTENT_WIDTH);
        for (const line of lines) {
          writer.ensure(style.size + 6);
          writer.draw(line, MARGIN.left, writer.y - style.size, style.size, INK, true);
          writer.advance(style.size + 6);
        }
        writer.advance(style.after);
        break;
      }
      case 'paragraph': {
        const lines = writer.wrap(block.text, BODY, CONTENT_WIDTH);
        drawParagraphLines(writer, lines, BODY, BODY_LINE);
        writer.advance(4);
        break;
      }
      case 'list': {
        block.items.forEach((item, index) => {
          const indent = 14 + item.depth * 16;
          const marker = block.ordered
            ? `${block.start + index}.`
            : item.depth > 0
              ? '◦'
              : '•';
          const textWidth = CONTENT_WIDTH - indent - 12;
          const wrapped = writer.wrap(marker === '◦' ? '·' : marker === '•' ? '•' : marker, BODY, textWidth).concat();
          // 项目符号单独落笔，正文按悬挂缩进换行
          const bodyLines = writer.wrap(item.text, BODY, textWidth);
          bodyLines.forEach((line, lineIndex) => {
            writer.ensure(BODY_LINE);
            if (lineIndex === 0) {
              const markerText = block.ordered
                ? `${block.start + index}.`
                : item.depth > 0
                  ? '·'
                  : '•';
              writer.draw(writer.text(markerText), MARGIN.left + indent - 10, writer.y - BODY, BODY, SOFT_INK);
            }
            writer.draw(line, MARGIN.left + indent, writer.y - BODY, BODY, INK);
            writer.advance(BODY_LINE);
          });
          void wrapped;
        });
        writer.advance(4);
        break;
      }
      case 'code': {
        // 代码块：浅灰底 + 等宽观感（中文字体绘制，保证代码注释里的中文可读）
        const lineHeight = CODE_LINE;
        const pad = 6;
        const blockHeight = block.lines.length * lineHeight + pad * 2;
        writer.ensure(Math.min(blockHeight, PAGE.height - MARGIN.top - MARGIN.bottom));
        // 一页放不下整块时按行分页绘制
        let remaining = Math.floor((writer.y - MARGIN.bottom - pad * 2) / lineHeight);
        let cursor = 0;
        while (cursor < block.lines.length) {
          const slice = block.lines.slice(cursor, cursor + Math.max(1, remaining));
          const bgHeight = slice.length * lineHeight + pad * 2;
          writer.page.drawRectangle({
            x: MARGIN.left - 4,
            y: writer.y - bgHeight + pad,
            width: CONTENT_WIDTH + 8,
            height: bgHeight,
            color: CODE_BG,
          });
          for (const line of slice) {
            const text = writer.text(line);
            writer.draw(text, MARGIN.left + pad, writer.y - pad - 9.5, 9.2, INK);
            writer.advance(lineHeight);
          }
          cursor += slice.length;
          writer.advance(pad);
          if (cursor < block.lines.length) {
            writer.newPage();
            remaining = Math.floor((writer.y - MARGIN.bottom - pad * 2) / lineHeight);
            writer.advance(-pad); // 顶部不留额外空
          }
        }
        writer.advance(6);
        break;
      }
      case 'quote': {
        const lines: string[] = [];
        for (const ql of block.lines) lines.push(...writer.wrap(ql, BODY, CONTENT_WIDTH - 18));
        const total = lines.length * BODY_LINE;
        writer.ensure(total + 8);
        // 左侧引用竖线
        writer.page.drawRectangle({
          x: MARGIN.left,
          y: writer.y - total - 2,
          width: 2.4,
          height: total + 2,
          color: rgb(0.78, 0.83, 0.89),
        });
        lines.forEach((line) => {
          writer.draw(line, MARGIN.left + 16, writer.y - BODY, BODY, SOFT_INK);
          writer.advance(BODY_LINE);
        });
        writer.advance(8);
        break;
      }
      case 'hr':
        writer.ensure(14);
        writer.advance(6);
        writer.hrLine();
        writer.advance(14);
        break;
      case 'table': {
        const cols = Math.max(1, ...block.rows.map((r) => r.length));
        const colWidth = CONTENT_WIDTH / cols;
        const lineHeight = 14;
        // 表头 + 数据行；单元格内容换行时行高随之增加（按最多行数算）
        block.rows.forEach((row, rowIndex) => {
          const wrappedCells = Array.from({ length: cols }, (_, c) =>
            writer.wrap(row[c] ?? '', 9, colWidth - 8)
          );
          const rowLines = Math.max(1, ...wrappedCells.map((l) => l.length));
          const rowHeight = rowLines * 12 + 7;
          writer.ensure(rowHeight + 2);

          // 行底（表头浅灰）
          if (rowIndex === 0) {
            writer.page.drawRectangle({
              x: MARGIN.left,
              y: writer.y - rowHeight,
              width: CONTENT_WIDTH,
              height: rowHeight,
              color: rgb(0.96, 0.97, 0.98),
            });
          }
          // 横线
          writer.page.drawLine({
            start: { x: MARGIN.left, y: writer.y - rowHeight },
            end: { x: MARGIN.left + CONTENT_WIDTH, y: writer.y - rowHeight },
            thickness: 0.6,
            color: LINE,
          });
          // 竖线 + 单元格文本
          for (let c = 0; c <= cols; c += 1) {
            writer.page.drawLine({
              start: { x: MARGIN.left + c * colWidth, y: writer.y },
              end: { x: MARGIN.left + c * colWidth, y: writer.y - rowHeight },
              thickness: 0.6,
              color: LINE,
            });
          }
          wrappedCells.forEach((cellLines, c) => {
            cellLines.forEach((line, li) => {
              writer.draw(
                line,
                MARGIN.left + c * colWidth + 4,
                writer.y - 11 - li * 12,
                9,
                rowIndex === 0 ? INK : SOFT_INK,
                rowIndex === 0
              );
            });
          });
          writer.advance(rowHeight);
        });
        writer.advance(10);
        break;
      }
      case 'image': {
        void block; // 图片异步加载，在 buildDocumentPdf 里统一处理
        break;
      }
    }
  }
}

export async function buildDocumentPdf(
  title: string,
  markdown: string
): Promise<{ bytes: Uint8Array; save: (name: string) => Promise<void> }> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(await import('@pdf-lib/fontkit').then((m) => m.default));

  const bytes = await loadFontBytes();
  const font = await doc.embedFont(bytes, { subset: true });
  const writer = new DocWriter(doc, font);

  // 文档标题：居中大字 + 日期副标
  const docTitle = writer.text(title);
  writer.draw(docTitle, MARGIN.left + (CONTENT_WIDTH - writer.width(docTitle, 17)) / 2, writer.y - 17, 17, INK, true);
  writer.advance(26);
  writer.hrLine();
  writer.advance(16);

  // 图片块需要异步加载，单独抽出来逐块处理
  const blocks = parseMarkdownBlocks(markdown ?? '');
  for (const block of blocks) {
    if (block.type === 'image') {
      writer.ensure(80);
      const image = await loadImage(doc, block.url);
      if (image) {
        const scale = Math.min(1, CONTENT_WIDTH / image.width, 320 / image.height);
        const width = image.width * scale;
        const height = image.height * scale;
        writer.page.drawImage(image, {
          x: MARGIN.left + (CONTENT_WIDTH - width) / 2,
          y: writer.y - height,
          width,
          height,
        });
        writer.advance(height + 10);
        if (block.alt.trim()) {
          const caption = writer.text(block.alt);
          writer.draw(caption, MARGIN.left + (CONTENT_WIDTH - writer.width(caption, 8.5)) / 2, writer.y - 8.5, 8.5, MUTED);
          writer.advance(14);
        }
      }
      continue;
    }
    drawBlocks(writer, [block]);
  }

  const pdfBytes = await doc.save();
  return {
    bytes: pdfBytes,
    save: async (name: string) => {
      const blob = new Blob([pdfBytes as BlobPart], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
  };
}

export function safePdfFileName(title: string): string {
  const cleaned = title.trim().replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 80);
  return `${cleaned || '未命名文档'}.pdf`;
}

/** 导出入口：与 exportResumePdf 同构，PageExportMenu 的 pdfExporter 直接挂这个 */
export async function exportDocumentPdf(title: string, markdown: string): Promise<void> {
  const { bytes, save } = await buildDocumentPdf(title, markdown);
  void bytes;
  await save(safePdfFileName(title));
}

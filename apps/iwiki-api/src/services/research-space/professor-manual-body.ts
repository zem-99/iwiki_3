import { getPageEditInfo, savePageWithMerge } from '../collab/collab-service.js';
import { ResearchSpaceError, validationError } from './errors.js';
import {
  SECTION_HEADINGS,
  currentBoundPage,
  getOrCreateProfessorDocument,
  isResearchSpaceAdmin,
} from './universal-document-adapter.js';

/**
 * Admin-only, initialize-only seeding of a professor universal document's
 * manual body from golden-sample Markdown.
 *
 * Frozen constraints (C16):
 * - The two C14 reserved H2 sections are never written here. Their current
 *   Markdown text and Tiptap nodes are carried over verbatim.
 * - If any human content already exists outside the managed sections the call
 *   fails closed; it never silently overwrites a curated document.
 * - Saving goes through the existing Page/block-editor chain:
 *   getPageEditInfo (ACL) + savePageWithMerge (revision), never direct SQL.
 */

const LEGACY_PROJECTS_HEADING = '项目与竞赛动态';
const MANAGED_HEADING_SET = new Set<string>([...Object.values(SECTION_HEADINGS), LEGACY_PROJECTS_HEADING]);

const MAX_MARKDOWN_LENGTH = 200_000;

interface TiptapNode {
  type: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  text?: string;
  content?: TiptapNode[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nodeText(node: unknown): string {
  if (!isPlainObject(node)) return '';
  const text = typeof node.text === 'string' ? node.text : '';
  const content = Array.isArray(node.content) ? node.content.map(nodeText).join('') : '';
  return text + content;
}

function isHeadingNode(node: unknown, maxLevel: number): boolean {
  if (!isPlainObject(node) || node.type !== 'heading') return false;
  const level = Number((node.attrs as { level?: unknown } | undefined)?.level);
  return Number.isInteger(level) && level >= 1 && level <= maxLevel;
}

// ---------------------------------------------------------------------------
// Markdown -> Tiptap (StarterKit subset used by the golden samples)
// ---------------------------------------------------------------------------

/** Inline parsing: paired `**bold**` and `` `code` `` only. Single `*` stays literal. */
function parseInline(text: string): TiptapNode[] {
  const nodes: TiptapNode[] = [];
  let buffer = '';
  const flushText = () => {
    if (buffer) {
      nodes.push({ type: 'text', text: buffer });
      buffer = '';
    }
  };
  let index = 0;
  while (index < text.length) {
    if (text.startsWith('**', index)) {
      const end = text.indexOf('**', index + 2);
      if (end !== -1) {
        flushText();
        nodes.push({
          type: 'text',
          text: text.slice(index + 2, end),
          marks: [{ type: 'bold' }],
        });
        index = end + 2;
        continue;
      }
    }
    if (text[index] === '`') {
      const end = text.indexOf('`', index + 1);
      if (end !== -1) {
        flushText();
        nodes.push({
          type: 'text',
          text: text.slice(index + 1, end),
          marks: [{ type: 'code' }],
        });
        index = end + 1;
        continue;
      }
    }
    buffer += text[index];
    index += 1;
  }
  flushText();
  return nodes;
}

function paragraphNode(text: string): TiptapNode {
  const content = parseInline(text);
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
}

interface RawListItem {
  indent: number;
  ordered: boolean;
  number: number;
  text: string;
}

const LIST_ITEM_PATTERN = /^(\s*)([-*]|\d{1,9}\.)\s+(.*)$/;
const HEADING_PATTERN = /^(#{1,6})\s+(.*?)(?:\s+#+\s*)?$/;

/**
 * Convert a list of flat items (with indent/ordered markers) into nested
 * Tiptap bulletList/orderedList nodes. A child level starts when the indent
 * grows by at least two columns relative to the parent item's list level.
 */
type ListFrame = {
  indent: number;
  ordered: boolean;
  start: number;
  itemNodes: TiptapNode[];
  /** True once this list node was already placed inside its parent item. */
  attached: boolean;
};

function closeListFrame(frame: ListFrame): TiptapNode {
  const node: TiptapNode = { type: frame.ordered ? 'orderedList' : 'bulletList', content: frame.itemNodes };
  if (frame.ordered && frame.start !== 1) node.attrs = { start: frame.start };
  return node;
}

function buildListNodes(items: RawListItem[]): TiptapNode[] {
  const roots: TiptapNode[] = [];
  const stack: ListFrame[] = [];

  const attachClosed = (frame: ListFrame) => {
    if (frame.attached) return;
    const node = closeListFrame(frame);
    const parent = stack[stack.length - 1];
    if (parent) {
      const lastItem = parent.itemNodes[parent.itemNodes.length - 1]!;
      lastItem.content!.push(node);
    } else {
      roots.push(node);
    }
  };

  const popWhile = (predicate: (frame: ListFrame) => boolean) => {
    while (stack.length && predicate(stack[stack.length - 1]!)) attachClosed(stack.pop()!);
  };

  for (const item of items) {
    // Leave levels that this item cannot belong to: shallower indents, or the
    // same indent with a different list type.
    popWhile((frame) => item.indent < frame.indent || (item.indent === frame.indent && item.ordered !== frame.ordered));

    const top = stack[stack.length - 1];
    if (!top || item.indent >= top.indent + 2) {
      // Deeper level: nest a new list inside the last item of the current top.
      // closeListFrame keeps the frame's itemNodes array by reference, so the
      // nested node keeps growing as subsequent items are appended below.
      const frame: ListFrame = {
        indent: item.indent, ordered: item.ordered, start: item.number, itemNodes: [], attached: Boolean(top),
      };
      if (top) {
        const lastItem = top.itemNodes[top.itemNodes.length - 1]!;
        lastItem.content!.push(closeListFrame(frame));
      }
      stack.push(frame);
    }
    stack[stack.length - 1]!.itemNodes.push({
      type: 'listItem',
      content: [paragraphNode(item.text)],
    });
  }
  popWhile(() => true);

  return roots;
}
/** Parse the golden-sample Markdown subset into StarterKit-compatible doc nodes. */
export function markdownToTiptapDoc(markdown: string): { type: 'doc'; content: TiptapNode[] } {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const content: TiptapNode[] = [];
  let paragraphBuffer: string[] = [];
  let quoteBuffer: string[] = [];
  let listBuffer: RawListItem[] = [];

  const flushParagraph = () => {
    if (!paragraphBuffer.length) return;
    for (const line of paragraphBuffer) content.push(paragraphNode(line));
    paragraphBuffer = [];
  };
  const flushQuote = () => {
    if (!quoteBuffer.length) return;
    const text = quoteBuffer.join(' ');
    content.push({ type: 'blockquote', content: [paragraphNode(text)] });
    quoteBuffer = [];
  };
  const flushList = () => {
    if (!listBuffer.length) return;
    content.push(...buildListNodes(listBuffer));
    listBuffer = [];
  };
  const flushAll = () => {
    flushParagraph();
    flushQuote();
    flushList();
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, '');
    if (!line.trim()) {
      // Blank lines separate blocks but do not close a list (loose lists).
      flushParagraph();
      flushQuote();
      continue;
    }

    const headingMatch = HEADING_PATTERN.exec(line);
    if (headingMatch) {
      flushAll();
      const level = headingMatch[1]!.length;
      const text = headingMatch[2]!.trim();
      const inline = parseInline(text);
      content.push({
        type: 'heading',
        attrs: { level },
        ...(inline.length ? { content: inline } : {}),
      });
      continue;
    }

    if (line.startsWith('>')) {
      flushParagraph();
      flushList();
      quoteBuffer.push(line.replace(/^>\s?/, ''));
      continue;
    }

    const listMatch = LIST_ITEM_PATTERN.exec(line);
    if (listMatch) {
      flushParagraph();
      flushQuote();
      listBuffer.push({
        indent: listMatch[1]!.length,
        ordered: listMatch[2] !== '-' && listMatch[2] !== '*',
        number: listMatch[2] === '-' || listMatch[2] === '*' ? 1 : Number(listMatch[2]!.slice(0, -1)),
        text: listMatch[3]!,
      });
      continue;
    }

    flushQuote();
    flushList();
    paragraphBuffer.push(line.trim());
  }
  flushAll();

  return { type: 'doc', content };
}

// ---------------------------------------------------------------------------
// Managed-section range helpers (Markdown + Tiptap projections)
// ---------------------------------------------------------------------------

interface MarkdownRange {
  headingLine: string;
  startIndex: number; // index of the `## heading` line
  endIndex: number; // exclusive: first line of the next H1/H2 heading or EOF
}

function findMarkdownSection(lines: string[], heading: string): MarkdownRange {
  const headingLine = `## ${heading}`;
  const matches = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.trim() === headingLine);
  if (matches.length !== 1) {
    throw new ResearchSpaceError('SYNC_FAILED', `保留标题“${heading}”必须恰好出现一次`, {
      details: { reason: 'MANAGED_SECTION_BOUNDARY_INVALID' },
    });
  }
  const startIndex = matches[0]!.index;
  let endIndex = lines.length;
  for (let index = startIndex + 1; index < lines.length; index += 1) {
    if (/^#{1,2}\s+/.test(lines[index]!)) {
      endIndex = index;
      break;
    }
  }
  return { headingLine, startIndex, endIndex };
}

function findOptionalProjectsMarkdownSection(lines: string[]): MarkdownRange | null {
  const headings = [SECTION_HEADINGS.projects, LEGACY_PROJECTS_HEADING];
  const matches = lines.map((line, index) => ({ line, index })).filter(({ line }) =>
    headings.some((heading) => line.trim() === `## ${heading}`),
  );
  if (matches.length > 1) {
    throw new ResearchSpaceError('SYNC_FAILED', '开放项目 managed section 出现重复标题', { details: { reason: 'MANAGED_SECTION_BOUNDARY_INVALID' } });
  }
  if (!matches.length) return null;
  const startIndex = matches[0]!.index;
  let endIndex = lines.length;
  for (let index = startIndex + 1; index < lines.length; index += 1) {
    if (/^#{1,2}\s+/.test(lines[index]!)) { endIndex = index; break; }
  }
  return { headingLine: lines[startIndex]!.trim(), startIndex, endIndex };
}

interface DocSectionRange {
  startIndex: number; // index of the heading node
  endIndex: number; // exclusive
}

function findDocSection(doc: unknown, heading: string): DocSectionRange {
  if (!isPlainObject(doc) || !Array.isArray(doc.content)) {
    throw new ResearchSpaceError('SYNC_FAILED', 'pageConfig.doc 不是合法 doc', {
      details: { reason: 'MANAGED_SECTION_BOUNDARY_INVALID' },
    });
  }
  const nodes = doc.content as unknown[];
  const matches = nodes
    .map((node, index) => ({ node, index }))
    .filter(({ node }) => isHeadingNode(node, 2) && nodeText(node).trim() === heading);
  if (matches.length !== 1) {
    throw new ResearchSpaceError('SYNC_FAILED', `保留标题“${heading}”必须恰好出现一次`, {
      details: { reason: 'MANAGED_SECTION_BOUNDARY_INVALID' },
    });
  }
  const startIndex = matches[0]!.index;
  let endIndex = nodes.length;
  for (let index = startIndex + 1; index < nodes.length; index += 1) {
    if (isHeadingNode(nodes[index], 2)) {
      endIndex = index;
      break;
    }
  }
  return { startIndex, endIndex };
}

function findOptionalProjectsDocSection(doc: unknown): DocSectionRange | null {
  if (!isPlainObject(doc) || !Array.isArray(doc.content)) {
    throw new ResearchSpaceError('SYNC_FAILED', 'pageConfig.doc 不是合法 doc', { details: { reason: 'MANAGED_SECTION_BOUNDARY_INVALID' } });
  }
  const nodes = doc.content as unknown[];
  const matches = nodes.map((node, index) => ({ node, index })).filter(({ node }) =>
    isHeadingNode(node, 2) && [SECTION_HEADINGS.projects, LEGACY_PROJECTS_HEADING].includes(nodeText(node).trim()),
  );
  if (matches.length > 1) {
    throw new ResearchSpaceError('SYNC_FAILED', '开放项目 managed section 出现重复标题', { details: { reason: 'MANAGED_SECTION_BOUNDARY_INVALID' } });
  }
  if (!matches.length) return null;
  const startIndex = matches[0]!.index;
  let endIndex = nodes.length;
  for (let index = startIndex + 1; index < nodes.length; index += 1) {
    if (isHeadingNode(nodes[index], 2)) { endIndex = index; break; }
  }
  return { startIndex, endIndex };
}

// ---------------------------------------------------------------------------
// initialize-only manual body seeding
// ---------------------------------------------------------------------------

export interface InitializeManualBodyResult {
  professorId: string;
  documentId: string;
  initialized: true;
  newRevNo: number;
}

function manualBodyIsEmpty(currentContent: string, professorName: string): boolean {
  const lines = currentContent.split('\n');
  const ranges = [
    findMarkdownSection(lines, SECTION_HEADINGS.recruitments),
    findOptionalProjectsMarkdownSection(lines),
  ].filter((range): range is MarkdownRange => Boolean(range)).sort((a, b) => a.startIndex - b.startIndex);
  const outside: string[] = [];
  let cursor = 0;
  for (const range of ranges) {
    outside.push(...lines.slice(cursor, range.startIndex));
    cursor = range.endIndex;
  }
  outside.push(...lines.slice(cursor));
  const actual = outside.map((line) => line.trim()).filter(Boolean);
  const expected = [
    `# ${professorName}`,
    '## 基本信息',
    '## 研究方向',
    '## 个人简介与履历',
    '## 代表成果',
    '## 联系方式',
  ];
  return actual.length === expected.length && actual.every((line, index) => line === expected[index]);
}

function manualDocIsEmpty(currentDoc: unknown, professorName: string): boolean {
  if (!isPlainObject(currentDoc) || !Array.isArray(currentDoc.content)) return false;
  const nodes = currentDoc.content as unknown[];
  const ranges = [
    findDocSection(currentDoc, SECTION_HEADINGS.recruitments),
    findOptionalProjectsDocSection(currentDoc),
  ].filter((range): range is DocSectionRange => Boolean(range)).sort((a, b) => a.startIndex - b.startIndex);
  const outside: unknown[] = [];
  let cursor = 0;
  for (const range of ranges) {
    outside.push(...nodes.slice(cursor, range.startIndex));
    cursor = range.endIndex;
  }
  outside.push(...nodes.slice(cursor));
  const actual = outside.map((node) => {
    if (!isPlainObject(node)) return 'invalid';
    if (node.type === 'paragraph' && !nodeText(node).trim()) return 'p:';
    if (node.type === 'heading') {
      return `h${String((node.attrs as { level?: unknown } | undefined)?.level)}:${nodeText(node).trim()}`;
    }
    return `invalid:${String(node.type)}`;
  });
  const expected = [
    `h1:${professorName}`,
    'h2:基本信息', 'p:',
    'h2:研究方向', 'p:',
    'h2:个人简介与履历', 'p:',
    'h2:代表成果', 'p:',
    'h2:联系方式', 'p:',
  ];
  return actual.length === expected.length && actual.every((entry, index) => entry === expected[index]);
}

function insertManagedMarkdown(sourceMarkdown: string, managedSections: string[][]): string {
  const lines = sourceMarkdown.replace(/\r\n/g, '\n').replace(/\s+$/, '').split('\n');
  const lastH2 = lines.reduce((last, line, index) => (/^##\s+[^#\s]/.test(line.trim()) ? index : last), -1);
  const blocks = managedSections.map((section) => section.join('\n').replace(/\s+$/, ''));
  let insertIndex: number;
  if (lastH2 === -1) {
    insertIndex = lines.length;
  } else {
    insertIndex = lastH2;
    // Keep one blank line before the moved-in managed heading.
    while (insertIndex > 0 && !lines[insertIndex - 1]!.trim()) insertIndex -= 1;
  }
  const assembled = [
    ...lines.slice(0, insertIndex),
    ...blocks.flatMap((block) => ['', ...block.split('\n')]),
    ...lines.slice(insertIndex),
  ];
  return `${assembled.join('\n').replace(/\n{4,}/g, '\n\n\n').trimEnd()}\n`;
}

function insertManagedDocNodes(sourceDoc: unknown, managedNodeGroups: unknown[][]): { type: 'doc'; content: unknown[] } {
  if (!isPlainObject(sourceDoc) || !Array.isArray(sourceDoc.content)) {
    throw validationError('提供的 Markdown 无法生成合法 doc');
  }
  const nodes = [...(sourceDoc.content as unknown[])];
  const lastH2 = nodes.reduce<number>(
    (last, node, index) => (isHeadingNode(node, 2) ? index : last),
    -1,
  );
  const insertIndex = lastH2 === -1 ? nodes.length : lastH2;
  nodes.splice(insertIndex, 0, ...managedNodeGroups.flat());
  return { type: 'doc', content: nodes };
}

export async function initializeProfessorManualBody(
  professorId: string,
  markdown: unknown,
  actorUserId: string,
): Promise<InitializeManualBodyResult> {
  if (!isResearchSpaceAdmin(actorUserId)) {
    throw new ResearchSpaceError('FORBIDDEN', '只有科研空间管理员可以初始化导师文档人工正文');
  }
  if (typeof markdown !== 'string') throw validationError('markdown 必须是字符串');
  const source = markdown.replace(/\r\n/g, '\n').trim();
  if (!source) throw validationError('markdown 不能为空');
  if (source.length > MAX_MARKDOWN_LENGTH) {
    throw validationError(`markdown 不能超过 ${MAX_MARKDOWN_LENGTH} 个字符`);
  }
  const sourceLines = source.split('\n');
  for (const heading of MANAGED_HEADING_SET) {
    const headingLine = `## ${heading}`;
    if (sourceLines.some((line) => line.trim() === headingLine)) {
      throw validationError(`初始化内容不得包含 C14 受管标题“${heading}”`);
    }
  }

  getOrCreateProfessorDocument(professorId, actorUserId);
  const { professor, page } = currentBoundPage(professorId);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const edit = getPageEditInfo(page.id, actorUserId);
    const liveDoc = edit.pageConfig.doc;
    if (!manualBodyIsEmpty(edit.content, professor.name) || !manualDocIsEmpty(liveDoc, professor.name)) {
      throw new ResearchSpaceError(
        'INVALID_TRANSITION',
        '导师文档已有人工正文，禁止初始化覆盖；如需重写请在文档中手动编辑',
      );
    }
    const currentLines = edit.content.split('\n');
    const recruitmentsRange = findMarkdownSection(currentLines, SECTION_HEADINGS.recruitments);
    const projectsRange = findOptionalProjectsMarkdownSection(currentLines);
    const managedMarkdown = [
      currentLines.slice(recruitmentsRange.startIndex, recruitmentsRange.endIndex),
      ...(projectsRange ? [currentLines.slice(projectsRange.startIndex, projectsRange.endIndex)] : []),
    ];

    const config = structuredClone(edit.pageConfig) as Record<string, unknown>;
    const currentDoc = config.doc as { content: unknown[] };
    const recruitmentsDoc = findDocSection(currentDoc, SECTION_HEADINGS.recruitments);
    const projectsDoc = findOptionalProjectsDocSection(currentDoc);
    const managedDocNodes = [
      currentDoc.content.slice(recruitmentsDoc.startIndex, recruitmentsDoc.endIndex),
      ...(projectsDoc ? [currentDoc.content.slice(projectsDoc.startIndex, projectsDoc.endIndex)] : []),
    ];

    const draftContent = insertManagedMarkdown(source, managedMarkdown);
    const sourceDoc = markdownToTiptapDoc(draftContent);
    // The managed heading nodes must come from the live document, not from the
    // freshly parsed Markdown, so C14 boundary identity is preserved exactly.
    const goldenManagedRanges = [
      findDocSection(sourceDoc, SECTION_HEADINGS.recruitments),
      findOptionalProjectsDocSection(sourceDoc),
    ].filter((range): range is DocSectionRange => Boolean(range)).sort((a, b) => b.startIndex - a.startIndex);
    for (const range of goldenManagedRanges) {
      (sourceDoc.content as unknown[]).splice(range.startIndex, range.endIndex - range.startIndex);
    }
    const doc = insertManagedDocNodes(sourceDoc, managedDocNodes);
    const nextConfig = {
      ...config,
      doc,
      // Managed-section metadata stays untouched: its block offsets are
      // section-relative and remain valid after the manual body changes.
    };

    const saved = await savePageWithMerge({
      pageId: page.id,
      userId: actorUserId,
      baseRevNo: edit.baseRevNo,
      draftContent,
      pageType: 'universal',
      editorMode: 'block',
      pageConfig: nextConfig,
    });
    if (saved.code === 409) continue;
    return {
      professorId,
      documentId: page.id,
      initialized: true,
      newRevNo: saved.newRevNo,
    };
  }
  throw new ResearchSpaceError('VERSION_CONFLICT', '人工正文初始化发生版本冲突，请重试');
}

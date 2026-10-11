/**
 * Markdown 结构感知分块：
 * - 按标题层级切分章节，每块携带「文档标题 > 章节路径」上下文前缀参与 embedding
 * - 代码块 / 表格作为原子块不拦腰截断（超长时按行再切）
 * - 控制块大小（字符数近似 token），同章节相邻块带 overlap
 */

/** 分块策略版本号：分块逻辑变更时 +1，用于检测老索引失效 */
export const RAG_CHUNK_VERSION = 2;

/** 目标块大小上限（字符）。中文约 1 字 ≈ 1 token，对应 200~500 token 级 */
const MAX_CHARS = 800;
/** 独立成块的最小字符数，过小的尾块并入前块 */
const MIN_TAIL_CHARS = 80;
/** 同章节相邻块 overlap 字符数 */
const OVERLAP_CHARS = 100;

export type PageChunk = {
  /** 原文片段（不含上下文前缀） */
  text: string;
  /** 章节路径，如 "部署 > Windows"，无标题时为空串 */
  heading: string;
  /** 参与 embedding 的文本 = 标题/章节前缀 + text */
  embedText: string;
};

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'code' | 'table' | 'para'; text: string };

function parseBlocks(content: string): Block[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  let i = 0;

  const flushPara = () => {
    const text = para.join('\n').trim();
    if (text) blocks.push({ type: 'para', text });
    para = [];
  };

  while (i < lines.length) {
    const line = lines[i]!;
    const fence = line.match(/^\s*(```+|~~~+)/);

    if (fence) {
      flushPara();
      const marker = fence[1]!;
      const buf = [line];
      i++;
      while (i < lines.length) {
        buf.push(lines[i]!);
        if (lines[i]!.trim().startsWith(marker.slice(0, 3))) {
          i++;
          break;
        }
        i++;
      }
      blocks.push({ type: 'code', text: buf.join('\n') });
      continue;
    }

    if (/^\s*\|/.test(line)) {
      flushPara();
      const buf: string[] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i]!)) {
        buf.push(lines[i]!);
        i++;
      }
      blocks.push({ type: 'table', text: buf.join('\n') });
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      flushPara();
      blocks.push({ type: 'heading', level: heading[1]!.length, text: heading[2]!.trim() });
      i++;
      continue;
    }

    if (!line.trim()) {
      flushPara();
      i++;
      continue;
    }

    para.push(line);
    i++;
  }

  flushPara();
  return blocks;
}

/** 从块尾部取 overlap 文本，在句子/换行边界截断 */
function tailOverlap(text: string): string {
  if (text.length <= OVERLAP_CHARS) return text;
  const tail = text.slice(-OVERLAP_CHARS * 2);
  const idx = tail.search(/[。！？；.!?;\n][^。！？；.!?;\n]{0,100}$/);
  const cut = idx >= 0 ? tail.slice(idx + 1).trim() : tail.slice(-OVERLAP_CHARS);
  return cut.length >= 10 ? cut : '';
}

/** 将超长段落按句子边界切分为 ≤ maxLen 的片段（带 overlap） */
function splitLongText(text: string, maxLen: number): string[] {
  const sentences = text.split(/(?<=[。！？；.!?;\n])/).filter((s) => s.length > 0);
  const out: string[] = [];
  let buf = '';

  for (const s of sentences) {
    if (s.length > maxLen) {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
      for (let i = 0; i < s.length; i += maxLen) {
        out.push(s.slice(i, i + maxLen).trim());
      }
      continue;
    }
    if (buf.length + s.length > maxLen) {
      const prev = buf.trim();
      if (prev) out.push(prev);
      buf = prev ? `${tailOverlap(prev)}${s}` : s;
      if (buf.length > maxLen) buf = s;
    } else {
      buf += s;
    }
  }

  if (buf.trim()) out.push(buf.trim());
  return out.filter(Boolean);
}

/** 将超长代码块/表格按行切分，代码块每段补回围栏 */
function splitLongAtomic(block: { type: 'code' | 'table'; text: string }, maxLen: number): string[] {
  const lines = block.text.split('\n');
  let fenceOpen = '';
  let body = lines;
  let fenceClose = '';

  if (block.type === 'code' && lines.length >= 2) {
    fenceOpen = lines[0]!;
    fenceClose = lines[lines.length - 1]!.trim().startsWith('```') || lines[lines.length - 1]!.trim().startsWith('~~~')
      ? lines[lines.length - 1]!
      : '```';
    body = lines.slice(1, lines[lines.length - 1] === fenceClose ? -1 : undefined);
  }

  const out: string[] = [];
  let buf: string[] = [];
  let size = 0;
  const wrap = (b: string[]) =>
    block.type === 'code' ? [fenceOpen, ...b, fenceClose].join('\n') : b.join('\n');

  for (const line of body) {
    if (size + line.length > maxLen && buf.length) {
      out.push(wrap(buf));
      buf = [];
      size = 0;
    }
    buf.push(line);
    size += line.length + 1;
  }
  if (buf.length) out.push(wrap(buf));
  return out;
}

type RawChunk = { text: string; heading: string };

/** 结构感知分块，返回原文片段及其章节路径 */
export function chunkMarkdownStructured(content: string): RawChunk[] {
  const blocks = parseBlocks(content);
  if (!blocks.length) return [];

  const chunks: RawChunk[] = [];
  const headingStack: { level: number; text: string }[] = [];
  let buf = '';
  let bufHeading = '';
  let lastWasAtomic = false;

  const currentHeading = () => headingStack.map((h) => h.text).join(' > ');

  const flush = () => {
    const text = buf.trim();
    buf = '';
    if (!text) return;
    // 过小的尾块并入同章节前块
    const prev = chunks[chunks.length - 1];
    if (
      text.length < MIN_TAIL_CHARS &&
      prev &&
      prev.heading === bufHeading &&
      prev.text.length + text.length + 2 <= MAX_CHARS * 1.25
    ) {
      prev.text = `${prev.text}\n\n${text}`;
      return;
    }
    chunks.push({ text, heading: bufHeading });
  };

  for (const block of blocks) {
    if (block.type === 'heading') {
      flush();
      while (headingStack.length && headingStack[headingStack.length - 1]!.level >= block.level) {
        headingStack.pop();
      }
      headingStack.push({ level: block.level, text: block.text });
      bufHeading = currentHeading();
      lastWasAtomic = false;
      continue;
    }

    const isAtomic = block.type === 'code' || block.type === 'table';

    if (block.text.length > MAX_CHARS) {
      flush();
      const pieces = isAtomic
        ? splitLongAtomic(block as { type: 'code' | 'table'; text: string }, MAX_CHARS)
        : splitLongText(block.text, MAX_CHARS);
      for (const piece of pieces) {
        chunks.push({ text: piece, heading: bufHeading });
      }
      lastWasAtomic = isAtomic;
      continue;
    }

    const merged = buf ? `${buf}\n\n${block.text}` : block.text;
    if (merged.length > MAX_CHARS) {
      const prevText = buf.trim();
      flush();
      // 同章节文本块之间加 overlap；代码/表格边界不重叠
      const overlap = !isAtomic && !lastWasAtomic && prevText ? tailOverlap(prevText) : '';
      buf = overlap ? `${overlap}\n\n${block.text}` : block.text;
      if (buf.length > MAX_CHARS) buf = block.text;
    } else {
      buf = merged;
    }
    lastWasAtomic = isAtomic;
  }

  flush();
  return chunks;
}

/** 构造「文档标题 > 章节路径」上下文前缀 */
export function buildContextPrefix(title: string, heading: string): string {
  const t = title.trim();
  if (t && heading) return `${t} > ${heading}`;
  return t || heading;
}

/** 生成页面全部分块（含 embedding 输入文本） */
export function buildPageChunks(title: string, content: string): PageChunk[] {
  const raw = chunkMarkdownStructured(content);

  if (!raw.length) {
    const t = title.trim();
    return t ? [{ text: t, heading: '', embedText: t }] : [];
  }

  return raw.map((chunk) => {
    const prefix = buildContextPrefix(title, chunk.heading);
    return {
      text: chunk.text,
      heading: chunk.heading,
      embedText: prefix ? `【${prefix}】\n${chunk.text}` : chunk.text,
    };
  });
}

export type FilePageChunk = PageChunk & {
  /** 该 chunk 覆盖的起始页码（1 起；一页可产出多个 chunk） */
  pageNo: number;
};

/**
 * 文件单页 OCR 文本 → chunk 列表。
 * 一页内仍走结构感知分块（公式/表格/标题保留），embedding 前缀带「文件名 · 第 n/N 页」
 * 页锚点 —— 引用定位（fileId, page）依赖 chunk 携带 page_no，不能只在展示层拼。
 */
export function buildFilePageChunks(
  fileName: string,
  pageNo: number,
  pageCount: number,
  pageText: string
): FilePageChunk[] {
  const pageLabel =
    pageCount > 1 ? `${fileName} · 第 ${pageNo}/${pageCount} 页` : fileName;
  const raw = chunkMarkdownStructured(pageText);
  if (!raw.length) {
    const t = pageText.trim();
    if (!t) return [];
    return [{ text: t, heading: '', embedText: `【${pageLabel}】\n${t}`, pageNo }];
  }
  return raw.map((chunk) => ({
    text: chunk.text,
    heading: chunk.heading,
    embedText: `【${pageLabel}】\n${chunk.text}`,
    pageNo,
  }));
}

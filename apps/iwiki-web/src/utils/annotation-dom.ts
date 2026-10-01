import type { PageAnnotation, SelectionInfo } from '@/types/comment';

const MARK_SELECTOR = 'mark[data-anno-id]';
/** 前后文长度：内容变动后靠它把批注重新定位到同一处 */
const CONTEXT_LENGTH = 40;

/** 读取当前选区（必须完整落在 container 内），返回渲染文本偏移与前后文 */
export function readSelection(container: HTMLElement): SelectionInfo | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) {
    return null;
  }
  const text = selection.toString();
  if (!text.trim()) return null;

  const before = document.createRange();
  before.selectNodeContents(container);
  before.setEnd(range.startContainer, range.startOffset);
  const startOffset = before.toString().length;
  const endOffset = startOffset + text.length;
  const full = container.textContent ?? '';

  return {
    text,
    prefix: full.slice(Math.max(0, startOffset - CONTEXT_LENGTH), startOffset),
    suffix: full.slice(endOffset, endOffset + CONTEXT_LENGTH),
    startOffset,
    endOffset,
  };
}

/** 去掉已有高亮包裹（保留文本），保证重复渲染不嵌套 */
export function clearHighlights(container: HTMLElement) {
  container.querySelectorAll(MARK_SELECTOR).forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  });
}

/**
 * 宽松定位：忽略两侧全部空白差异后匹配。
 *
 * 背景：readSelection 的 quote 来自 selection.toString()，浏览器会在块级边界
 * （段落断开）与 <br> 处插入换行；而渲染文本索引（buildTextIndex）是纯文本节点
 * 拼接，段落之间没有任何字符——跨段落选区存下的 quote 在精确匹配里永远失败，
 * 高亮/评论锚点就没了。这里把两侧空白都剥掉再匹配，并把压缩下标映射回原文下标。
 */
function locateLoose(full: string, quote: string): { start: number; end: number } | null {
  const compactQuote = quote.replace(/\s+/g, '');
  if (!compactQuote) return null;
  let compact = '';
  const map: number[] = [];
  for (let i = 0; i < full.length; i += 1) {
    if (/\s/.test(full[i]!)) continue;
    compact += full[i];
    map.push(i);
  }
  const idx = compact.indexOf(compactQuote);
  if (idx < 0) return null;
  const start = map[idx]!;
  const end = map[idx + compactQuote.length - 1]! + 1;
  return { start, end };
}

/** 在纯文本里定位批注：优先偏移命中，其次「前后文 + 引用」，再次直接搜引用，最后空白宽松匹配 */
function locate(full: string, annotation: PageAnnotation): { start: number; end: number } | null {
  const { quote } = annotation;
  if (!quote) return null;
  if (
    annotation.startOffset >= 0 &&
    full.slice(annotation.startOffset, annotation.startOffset + quote.length) === quote
  ) {
    return { start: annotation.startOffset, end: annotation.startOffset + quote.length };
  }
  if (annotation.prefix || annotation.suffix) {
    const idx = full.indexOf(`${annotation.prefix}${quote}${annotation.suffix}`);
    if (idx >= 0) {
      const start = idx + annotation.prefix.length;
      return { start, end: start + quote.length };
    }
  }
  const idx = full.indexOf(quote);
  if (idx >= 0) return { start: idx, end: idx + quote.length };
  return locateLoose(full, quote);
}

interface TextIndexEntry {
  node: Text;
  start: number;
  end: number;
}

/**
 * 一次遍历建立「文本节点 → 全局偏移」索引。
 * 高亮时所有批注共用这份索引，避免每条批注都重新遍历一遍 DOM。
 */
function buildTextIndex(container: HTMLElement): { entries: TextIndexEntry[]; full: string } {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const entries: TextIndexEntry[] = [];
  let text = '';
  let node = walker.nextNode() as Text | null;
  while (node) {
    const start = text.length;
    text += node.data;
    entries.push({ node, start, end: text.length });
    node = walker.nextNode() as Text | null;
  }
  return { entries, full: text };
}

/**
 * 高亮会拆分文本节点，因此包裹成功后只需重建「被包裹位置之后」的索引：
 * 该位置之前的节点对象与偏移都没变，可直接复用，避免每条批注都全量重扫 DOM。
 */
function rebuildIndexTail(
  container: HTMLElement,
  previous: { entries: TextIndexEntry[]; full: string },
  cutOffset: number
): { entries: TextIndexEntry[]; full: string } {
  const kept = previous.entries.filter((entry) => entry.end <= cutOffset);
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const tail: TextIndexEntry[] = [];
  let fullText = '';
  let offset = 0;
  let node = walker.nextNode() as Text | null;
  while (node) {
    const start = offset;
    const end = offset + node.data.length;
    // >= 而非 >：跨切分点的文本节点（end == cutOffset，被包裹动作一分为二）偏移仍然有效，
    // 丢弃它会让之后所有位于切分点之前的批注定位失败（切片为空、静默丢失高亮）
    if (end >= cutOffset) tail.push({ node, start, end });
    fullText += node.data;
    offset = end;
    node = walker.nextNode() as Text | null;
  }
  return {
    entries: [...kept, ...tail],
    full: previous.full.slice(0, cutOffset) + fullText.slice(cutOffset),
  };
}

/** 用 <mark> 包裹 [start,end) 区间的文本。
 *  逐文本节点切片各包一个 mark（同 data-anno-id）：定位只需第一个 mark 的位置，
 *  而单个 Range 跨块级提取会把 <p> 等块级元素拆进 <mark> 造成非法嵌套，
 *  切片包裹（尤其配合跨段落的宽松定位）不会破坏文档结构。 */
function wrapRange(
  container: HTMLElement,
  index: TextIndexEntry[],
  start: number,
  end: number,
  annotation: PageAnnotation,
  ownIds: Set<string>
): boolean {
  const slices = index
    .filter((entry) => entry.end > start && entry.start < end)
    .map((entry) => ({
      node: entry.node,
      start: Math.max(0, start - entry.start),
      end: Math.min(entry.node.data.length, end - entry.start),
    }));
  if (!slices.length) return false;

  const anchorClass = annotation.commentId ? ' anno-mark--comment' : '';
  const className = `anno-mark anno-mark--${annotation.scope}${anchorClass}${
    ownIds.has(annotation.id) ? ' anno-mark--own' : ''
  }`;
  const title = `【${annotation.userName || '匿名'}】${annotation.body.replace(/\s+/g, ' ').slice(0, 120)}`;

  let wrapped = 0;
  for (const slice of slices) {
    const mark = document.createElement('mark');
    mark.className = className;
    mark.dataset.annoId = annotation.id;
    if (annotation.commentId) mark.dataset.annoComment = annotation.commentId;
    mark.title = title;
    try {
      const range = document.createRange();
      range.setStart(slice.node, slice.start);
      range.setEnd(slice.node, slice.end);
      const frag = range.extractContents();
      mark.appendChild(frag);
      range.insertNode(mark);
      wrapped += 1;
    } catch {
      // 单片包裹失败（节点已被前序操作移除等）：跳过该片段
    }
  }
  return wrapped > 0;
}

/** 把批注渲染成高亮；返回未能定位（内容已改动）的批注 id */
export function applyHighlights(
  container: HTMLElement,
  annotations: PageAnnotation[],
  ownAnnotationIds: Set<string>
): string[] {
  clearHighlights(container);
  let index = buildTextIndex(container);
  const targets = annotations
    .map((annotation) => {
      const span = locate(index.full, annotation);
      return span ? { ...span, annotation } : null;
    })
    .filter((item): item is { start: number; end: number; annotation: PageAnnotation } => !!item)
    .sort((a, b) => b.start - a.start);

  const failed: string[] = [];
  for (const target of targets) {
    const ok = wrapRange(
      container,
      index.entries,
      target.start,
      target.end,
      target.annotation,
      ownAnnotationIds
    );
    if (ok) {
      // 位置之后（含被包裹处）的索引已失效，重建这一段即可
      index = rebuildIndexTail(container, index, target.start);
    } else {
      failed.push(target.annotation.id);
    }
  }
  // 已被高亮的批注从失败列表里剔除
  const highlighted = new Set(
    [...container.querySelectorAll(MARK_SELECTOR)].map((el) => (el as HTMLElement).dataset.annoId ?? '')
  );
  return annotations
    .map((a) => a.id)
    .filter((id) => !highlighted.has(id) && !failed.includes(id));
}

/** 找出完全覆盖选区的批注（用于「取消批注」） */
export function findCoveringAnnotations(
  annotations: PageAnnotation[],
  selection: SelectionInfo
): PageAnnotation[] {
  return annotations.filter(
    (a) =>
      a.startOffset >= 0 &&
      a.startOffset <= selection.startOffset &&
      a.startOffset + a.quote.length >= selection.endOffset
  );
}

/** 命中选区的批注（与选区有交集即可，用于判断是否显示「取消批注」） */
export function findOverlappingAnnotations(
  annotations: PageAnnotation[],
  selection: SelectionInfo
): PageAnnotation[] {
  return annotations.filter((a) => {
    if (a.startOffset < 0) return false;
    const end = a.startOffset + a.quote.length;
    return a.startOffset < selection.endOffset && end > selection.startOffset;
  });
}

/**
 * 从 Markdown 源里删除选中文字（剪切）。
 * 渲染文本与源码可能不同（如 **粗体** 渲染成粗体），因此按「引用 + 前后文」直接匹配源码，
 * 匹配不到时返回 null，由调用方提示用户。
 */
export function removeQuoteFromSource(source: string, selection: SelectionInfo): string | null {
  const { text, prefix, suffix } = selection;
  if (!text) return null;
  const withContext = `${prefix}${text}${suffix}`;
  const contextIdx = prefix || suffix ? source.indexOf(withContext) : -1;
  const start = contextIdx >= 0 ? contextIdx + prefix.length : source.indexOf(text);
  if (start < 0) return null;
  return source.slice(0, start) + source.slice(start + text.length);
}

/** 复制到剪贴板：Clipboard API 优先，非安全上下文回退 execCommand */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 回退到 execCommand */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

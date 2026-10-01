/**
 * 搜索结果高亮工具：
 * 把正文压平成片段并按命中关键词切分为「命中 / 非命中」片段，
 * 供组件用 v-for 渲染（不依赖 v-html，天然规避 XSS）。
 */

export type HighlightSegment = { text: string; hit: boolean };

/** 去掉 Markdown 标记符号，压缩空白，便于展示为一行摘要 */
function cleanText(text: string): string {
  return text
    .replace(/[#*`[\]()>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function queryTerms(query: string): string[] {
  return [...new Set(query.trim().toLowerCase().split(/\s+/).filter(Boolean))];
}

/** 按命中关键词把文本切分为高亮片段（不命中的部分原样返回） */
export function highlightSegments(text: string, query: string): HighlightSegment[] {
  const terms = queryTerms(query);
  if (!terms.length || !text) return [{ text, hit: false }];

  const lower = text.toLowerCase();
  const ranges: { start: number; end: number }[] = [];
  for (const term of terms) {
    let from = 0;
    while (ranges.length < 200) {
      const idx = lower.indexOf(term, from);
      if (idx === -1) break;
      ranges.push({ start: idx, end: idx + term.length });
      from = idx + term.length;
    }
  }
  if (!ranges.length) return [{ text, hit: false }];

  ranges.sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number }[] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }

  const out: HighlightSegment[] = [];
  let cursor = 0;
  for (const r of merged) {
    if (r.start > cursor) out.push({ text: text.slice(cursor, r.start), hit: false });
    out.push({ text: text.slice(r.start, r.end), hit: true });
    cursor = r.end;
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor), hit: false });
  return out;
}

/**
 * 从正文取一段包含首个命中词的摘要，并高亮命中词。
 * 未命中时退化为正文开头截断。
 */
export function buildSnippet(content: string, query: string, max = 120): HighlightSegment[] {
  const text = cleanText(content ?? '');
  if (!text) return [];

  const terms = queryTerms(query);
  if (!terms.length) {
    return [{ text: text.length > max ? `${text.slice(0, max)}…` : text, hit: false }];
  }

  const lower = text.toLowerCase();
  let first = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx !== -1 && (first === -1 || idx < first)) first = idx;
  }
  if (first === -1) {
    return [{ text: text.length > max ? `${text.slice(0, max)}…` : text, hit: false }];
  }

  const start = Math.max(0, first - Math.floor(max * 0.3));
  const end = Math.min(text.length, start + max);
  const slice = `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
  return highlightSegments(slice, query);
}

/**
 * 清洗 LLM 生成的 Mermaid，降低 Mermaid 11+ 因未加引号特殊字符导致的 Syntax error。
 */

function needsQuote(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    return false;
  }
  return /->|-->|--|[()[\]{}|=;<>/\\#"]/.test(t) || /^\s|\s$/.test(text) || /\+\+/.test(t);
}

function quoteLabel(text: string): string {
  const t = text.trim();
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    return t;
  }
  return `"${t.replace(/"/g, '#quot;')}"`;
}

function quoteShape(id: string, open: string, close: string, text: string): string {
  if (!needsQuote(text)) return `${id}${open}${text}${close}`;
  return `${id}${open}${quoteLabel(text)}${close}`;
}

export function sanitizeMermaidSource(raw: string): string {
  let s = raw.replace(/\r\n/g, '\n').trim();
  if (!s) return s;

  s = s.replace(
    /(\b[\w.-]+)\s+--\s+([^>\n]+?)\s+-->\s+(\b[\w.-]+)/g,
    (_m, a: string, label: string, b: string) => {
      const L = label.trim();
      if (!L) return `${a} --> ${b}`;
      return `${a} -->|${needsQuote(L) ? quoteLabel(L) : L}| ${b}`;
    }
  );

  s = s.replace(/\|([^|\n]+)\|/g, (_m, label: string) => {
    const L = label.trim();
    if (!needsQuote(L)) return `|${L}|`;
    return `|${quoteLabel(L)}|`;
  });

  // 圆角矩形 ([text]) / 体育馆 [[text]] 先于普通 []
  s = s.replace(/(\b[\w.-]+)\(\[([^\]\n]*)\]\)/g, (_m, id: string, text: string) =>
    quoteShape(id, '([', '])', text)
  );
  s = s.replace(/(\b[\w.-]+)\[\[([^\]\n]*)\]\]/g, (_m, id: string, text: string) =>
    quoteShape(id, '[[', ']]', text)
  );
  s = s.replace(/(\b[\w.-]+)\[([^\]\n]*)\]/g, (_m, id: string, text: string) =>
    quoteShape(id, '[', ']', text)
  );
  s = s.replace(/(\b[\w.-]+)\{([^\}\n]*)\}/g, (_m, id: string, text: string) =>
    quoteShape(id, '{', '}', text)
  );
  s = s.replace(/(\b[\w.-]+)\(([^)\n]*)\)/g, (_m, id: string, text: string) => {
    // 跳过已处理的 ([...])
    if (text.startsWith('[')) return `${id}(${text})`;
    return quoteShape(id, '(', ')', text);
  });
  s = s.replace(/(\b[\w.-]+)\(\(([^)\n]*)\)\)/g, (_m, id: string, text: string) =>
    quoteShape(id, '((', '))', text)
  );

  return s;
}

/**
 * 清洗 LLM 生成的 Mermaid，降低 Mermaid 11+ 因未加引号特殊字符导致的 Syntax error。
 * 常见杀手：节点文案中的 ->、()、=、" ；边上的 -- label --> 且含 = / ()。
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
  // Mermaid 双引号内用 #quot; 转义 "
  return `"${t.replace(/"/g, '#quot;')}"`;
}

function quoteShape(
  id: string,
  open: string,
  close: string,
  text: string
): string {
  if (!needsQuote(text)) return `${id}${open}${text}${close}`;
  return `${id}${open}${quoteLabel(text)}${close}`;
}

/** 单段 mermaid 源码清洗 */
export function sanitizeMermaidSource(raw: string): string {
  let s = raw.replace(/\r\n/g, '\n').trim();
  if (!s) return s;

  // 1) 边上的 -- label --> 改为 -->|label|，避免 = () / 等拆坏语法
  s = s.replace(
    /(\b[\w.-]+)\s+--\s+([^>\n]+?)\s+-->\s+(\b[\w.-]+)/g,
    (_m, a: string, label: string, b: string) => {
      const L = label.trim();
      if (!L) return `${a} --> ${b}`;
      return `${a} -->|${needsQuote(L) ? quoteLabel(L) : L}| ${b}`;
    }
  );

  // 2) 已有 |label| 若含特殊字符则加引号
  s = s.replace(/\|([^|\n]+)\|/g, (_m, label: string) => {
    const L = label.trim();
    if (!needsQuote(L)) return `|${L}|`;
    return `|${quoteLabel(L)}|`;
  });

  // 3) 节点形状：圆角/体育场先于普通 []，再 () / (( ))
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
  s = s.replace(/(\b[\w.-]+)\(\(([^)\n]*)\)\)/g, (_m, id: string, text: string) =>
    quoteShape(id, '((', '))', text)
  );
  s = s.replace(/(\b[\w.-]+)\(([^)\n]*)\)/g, (_m, id: string, text: string) => {
    if (text.startsWith('[')) return `${id}(${text})`;
    return quoteShape(id, '(', ')', text);
  });

  return s;
}

/** 清洗 Markdown 中所有 ```mermaid 代码块 */
export function sanitizeMermaidInMarkdown(md: string): string {
  return md.replace(/```mermaid\s*\n([\s\S]*?)```/gi, (_m, body: string) => {
    return '```mermaid\n' + sanitizeMermaidSource(body) + '\n```';
  });
}

/**
 * 规范化入库/展示用的 Markdown，修复 Skill/脚本常见脏数据：
 * - BOM、\r\n
 * - 字面量 \\n（整篇不成行 → 阅读端像纯文本）
 * - 整篇外包 ``` / ```markdown 围栏
 */

export function normalizeMarkdownContent(raw: string): string {
  let s = String(raw ?? '');
  if (!s) return '';

  s = s.replace(/^\uFEFF/, '');

  const realNl = (s.match(/\n/g) || []).length;
  const literalNl = (s.match(/\\n/g) || []).length;
  // 字面 \\n 明显多于真换行 → 按转义还原（Skill/双重 JSON 编码常见）
  if (literalNl >= 2 && literalNl > realNl) {
    s = s
      .replace(/\\r\\n/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\\r/g, '');
  }

  s = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const trimmed = s.trim();
  const wrapped = trimmed.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i);
  if (wrapped) {
    s = wrapped[1];
  }

  return s;
}

/**
 * 规范化 Markdown 正文（与前端 @sse/ui normalize 对齐）
 * 修复 Skill/双重编码导致的字面 \\n、BOM、外包围栏。
 */
export function normalizeMarkdownContent(raw: string): string {
  let s = String(raw ?? '');
  if (!s) return '';

  s = s.replace(/^\uFEFF/, '');

  const realNl = (s.match(/\n/g) || []).length;
  const literalNl = (s.match(/\\n/g) || []).length;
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

export type EditorMode = 'rich' | 'markdown' | 'block';

export function parseEditorMode(v: unknown): EditorMode | null {
  if (v === 'rich' || v === 'markdown' || v === 'block') return v;
  return null;
}

/** 创建时默认：有正文或显式 markdown → markdown；否则 rich */
export function resolveCreateEditorMode(
  explicit: unknown,
  content: string
): EditorMode {
  const parsed = parseEditorMode(explicit);
  if (parsed) return parsed;
  return content.trim() ? 'markdown' : 'rich';
}

/**
 * 「按页评论」锚点（embed-page）的解析与构造。
 *
 * 万能文档里 PDF 嵌入块的页级评论：annotation.anchor_json 存
 * {"kind":"embed-page","blockId":"<块id>","embedKind":"pdf","page":3}，
 * quote 存人类可读的《文件名》第 N 页（仅展示）。查看页右栏据此把
 * 评论卡定位到嵌入块在正文中的位置，并按「当前显示页」显隐。
 */
export interface EmbedPageAnchor {
  blockId: string;
  page: number;
}

export function buildEmbedPageAnchorJson(blockId: string, embedKind: string, page: number): string {
  return JSON.stringify({ kind: 'embed-page', blockId, embedKind, page });
}

/** 非按页评论锚点（划词/块级/空值/坏 JSON）一律返回 null，调用方走原路径 */
export function parseEmbedPageAnchor(anchorJson: string | null | undefined): EmbedPageAnchor | null {
  if (!anchorJson) return null;
  try {
    const parsed = JSON.parse(anchorJson) as { kind?: string; blockId?: string; page?: unknown };
    if (
      parsed &&
      parsed.kind === 'embed-page' &&
      typeof parsed.blockId === 'string' &&
      parsed.blockId &&
      typeof parsed.page === 'number' &&
      Number.isFinite(parsed.page) &&
      parsed.page >= 1
    ) {
      return { blockId: parsed.blockId, page: parsed.page };
    }
  } catch {
    /* 非 JSON：划词锚点的旧格式，走原路径 */
  }
  return null;
}

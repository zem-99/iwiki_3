/**
 * 万能文档的「富内容嵌入块」节点。
 *
 * 一个节点承载四种内容（用 kind 区分），避免为每种格式各写一套节点：
 * - pdf ：页面内 pdfjs 预览 / 附件卡片
 * - ppt ：上传 pptx → 服务端 LibreOffice 转 PDF → 复用 pdf 渲染器（转换失败自动降级卡片）
 * - html：iframe 内嵌（sandbox 隔离）/ 附件卡片
 * - file：纯附件卡片（其他任意文件）
 *
 * Markdown 投影语法（块级独立行）：
 *   {{embed:kind|fileId|name|mode|srcFileId|size}}
 * name 用 encodeURIComponent 编码，避免文件名里的 | 破坏解析。
 */

export type EmbedKind = 'pdf' | 'ppt' | 'html' | 'file';
export type EmbedMode = 'render' | 'card';

export interface EmbedAttrs {
  kind: EmbedKind;
  /** 块唯一 id：块级评论的锚点标识（插入时生成） */
  blockId: string;
  /** 用于渲染/下载的文件 id（ppt 为转换后的 pdf） */
  fileId: string;
  /** 原始文件 id（ppt 为源 pptx，用于下载原件；其他与 fileId 相同） */
  srcFileId: string;
  /** 展示名（原始文件名） */
  name: string;
  /** 渲染模式：页面内渲染 / 附件卡片 */
  mode: EmbedMode;
  /** 文件字节数（附件卡片展示用） */
  size: number;
}

export const DEFAULT_EMBED_ATTRS: EmbedAttrs = {
  kind: 'file',
  blockId: '',
  fileId: '',
  srcFileId: '',
  name: '',
  mode: 'card',
  size: 0,
};

const KINDS: EmbedKind[] = ['pdf', 'ppt', 'html', 'file'];

export function isEmbedKind(value: unknown): value is EmbedKind {
  return typeof value === 'string' && (KINDS as string[]).includes(value);
}

/** 节点 attrs → Markdown 投影 */
export function embedToMarkdown(attrs: Partial<EmbedAttrs>): string {
  const kind = isEmbedKind(attrs.kind) ? attrs.kind : 'file';
  const parts = [
    kind,
    String(attrs.fileId ?? ''),
    encodeURIComponent(String(attrs.name ?? '')),
    attrs.mode === 'render' ? 'render' : 'card',
    String(attrs.srcFileId ?? ''),
    String(attrs.size ?? 0),
    String(attrs.blockId ?? ''),
  ];
  return `{{embed:${parts.join('|')}}}`;
}

/** Markdown 投影 → 节点 attrs（解析失败返回 null） */
export function parseEmbedMarkdown(raw: string): EmbedAttrs | null {
  const parts = raw.split('|');
  if (!isEmbedKind(parts[0])) return null;
  const kind = parts[0];
  const fileId = String(parts[1] ?? '').trim();
  if (!fileId) return null;
  let name = String(parts[2] ?? '');
  try {
    name = decodeURIComponent(name);
  } catch {
    /* 保底用原串 */
  }
  const mode: EmbedMode = parts[3] === 'render' ? 'render' : 'card';
  const srcFileId = String(parts[4] ?? '').trim() || fileId;
  const size = Number(parts[5] ?? 0) || 0;
  const blockId = String(parts[6] ?? '').trim() || `embed-${fileId}`;
  return { kind, fileId, srcFileId, name: name || '未命名文件', mode, size, blockId };
}

/** 匹配 Markdown 里的嵌入语法（块级） */
export const EMBED_MARKDOWN_RE = /\{\{embed:([^}]+)\}\}/;

/**
 * 文件访问地址。
 * - pdf/ppt/附件：静态服务 /api/uploads/files/<filename>
 * - html：受控通道 /api/uploads/html/<filename>（响应头强制 CSP sandbox）
 */
/**
 * 文件直链前缀：默认 `/api`（开发环境的 Vite 代理）。
 * 生产/测试环境后端被 Nginx 挂在 `/iwiki-api` 下，必须由宿主 app 注入，
 * 否则生成出来的直链会落到前端路由上（返回 index.html），
 * 导致 PDF/PPT 预览失败、微软 Office viewer 报 "File not found"。
 */
let fileBasePath = '/api';

/** 由宿主 app 在启动时调用（例如 setFileBasePath(import.meta.env.VITE_API_BASE || '/api')） */
export function setFileBasePath(base: string) {
  if (base) fileBasePath = base.replace(/\/+$/, '');
}

export function getFileBasePath(): string {
  return fileBasePath;
}

export function fileUrlById(fileId: string, kind: EmbedKind = 'file'): string {
  if (!fileId) return '';
  if (/^https?:\/\//.test(fileId)) return fileId;
  if (kind === 'html') return `${fileBasePath}/uploads/html/${encodeURIComponent(fileId)}`;
  return `${fileBasePath}/uploads/files/${encodeURIComponent(fileId)}`;
}

/** 人类可读的文件大小 */
export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

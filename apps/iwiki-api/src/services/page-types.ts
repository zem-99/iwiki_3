import type { Page } from '../types.js';

export const PAGE_TYPES = ['doc', 'md', 'diagram', 'table', 'slides', 'canvas', 'resume', 'universal', 'asset'] as const;
export type PageType = (typeof PAGE_TYPES)[number];

export type PageConfig = Record<string, unknown>;

export function parsePageType(value: unknown): PageType {
  return typeof value === 'string' && (PAGE_TYPES as readonly string[]).includes(value)
    ? (value as PageType)
    : 'doc';
}

export function parsePageConfig(value: unknown): PageConfig {
  if (typeof value !== 'string') return isConfig(value) ? value : {};
  try {
    const parsed: unknown = JSON.parse(value);
    return isConfig(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function isConfig(value: unknown): value is PageConfig {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 只影响呈现、不影响正文结构的 pageConfig 键。
 *
 * 「文档字体」（font）这类设置纯粹是阅读偏好：一篇 Markdown 不会因为选了字体就变成结构化文档。
 * 不排除掉它的话，富文档/Markdown 会被判成「结构化配置无法自动合并」——正文的三方合并被跳过，
 * 基线版本一变就直接报 409，用户刷新也没用（草稿里存的基线还是旧的）；
 * 回滚历史版本时还会因为找不到配置快照而直接失败。
 */
export const VIEW_ONLY_CONFIG_KEYS = new Set(['font']);

/** 除纯呈现配置外，pageConfig 里是否还有结构化内容 */
export function hasStructuredConfig(config: PageConfig | null | undefined): boolean {
  if (!config) return false;
  return Object.keys(config).some((key) => !VIEW_ONLY_CONFIG_KEYS.has(key));
}

export function pageTypeLabel(type: PageType): string {
  return {
    doc: '富文档',
    md: 'Markdown',
    diagram: '流程图',
    table: '表格',
    slides: 'PPT',
    canvas: '图文画布',
    resume: '简历',
    universal: '万能文档',
    asset: '文件页',
  }[type] ?? '文档';
}

export function normalizePageConfig(type: PageType, value: unknown): PageConfig {
  const config = isConfig(value) ? value : {};
  if (type === 'canvas') {
    return {
      version: 1,
      pageSize: { width: 794, height: 1123 },
      elements: [],
      grid: 8,
      ...config,
    };
  }
  // 流程图默认给一张空画布（节点 + 连线）；旧版 Mermaid 配置里的 code 会原样保留
  if (type === 'diagram') return { version: 2, nodes: [], edges: [], ...config };
  if (type === 'table') return { version: 1, sheets: [{ id: 'sheet-1', name: 'Sheet 1', rows: [] }], ...config };
  // 新建 PPT 默认给出封面页，避免打开就是空列表
  if (type === 'slides') return {
    version: 1,
    slides: [{ id: 'slide-1', title: '标题', body: '在这里输入内容', notes: '' }],
    ...config,
  };
  // 万能文档：底座就是富文档的块文档（pageConfig.doc），额外内容以嵌入块形式存在
  if (type === 'universal') return { ...config };
  if (type === 'resume') return {
    version: 2,
    template: 'single',
    profile: { name: '' },
    contacts: [],
    sections: [{ id: 'sec-1', title: 'Education', items: [{ id: 'item-1', type: 'item' }] }],
    ...config,
  };
  return config;
}

export function pageTypeFromPage(page: Pick<Page, 'editorMode'> & { pageType?: PageType }): PageType {
  if (page.pageType) return parsePageType(page.pageType);
  return page.editorMode === 'markdown' ? 'md' : 'doc';
}

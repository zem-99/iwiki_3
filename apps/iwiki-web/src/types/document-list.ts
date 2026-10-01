/** 知识库文档列表条目（/spaces/:spaceId/documents） */
export interface SpaceDocument {
  id: string;
  spaceId: string;
  spaceName: string;
  parentId: string | null;
  title: string;
  editorId: string;
  editorName: string;
  updatedAt: string;
  published: boolean;
  collabMode?: 'collab' | 'normal';
  /** 正文 UTF-8 字节数 */
  sizeBytes: number;
  /** AI Agent 生成的 note（按正文 AI 标记头部识别，无表结构变更） */
  aiGenerated?: boolean;
  /** 当前用户最近一次打开时间，空串表示未访问过 */
  lastViewedAt: string;
  favorited: boolean;
  pinned: boolean;
}

export type SpaceDocumentSort = 'recent' | 'updated' | 'size' | 'title';
export type SpaceDocumentPublished = 'all' | 'published' | 'draft';
export type SpaceDocumentFavorited = 'all' | 'yes' | 'no';

export interface SpaceDocumentPage {
  spaceId: string;
  sort: SpaceDocumentSort;
  published: SpaceDocumentPublished;
  favorited: SpaceDocumentFavorited;
  q: string;
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  /** 命中扫描上限（5000 篇）时为 true，列表不完整 */
  truncated: boolean;
  documents: SpaceDocument[];
}

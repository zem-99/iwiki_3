/** 文档评论（Markdown 正文） */
export type CommentType = 'comment' | 'question';
export interface PageComment {
  commentType?: CommentType;
  id: string;
  pageId: string;
  userId: string;
  userName: string;
  avatarUrl?: string;
  /** 楼中楼：回复的顶层评论 id；顶层评论为 null */
  parentId: string | null;
  content: string;
  createdAt: string;
  updatedAt: string;
}

/** 行内批注；scope=author 为发布者批注（全员可见），mine 为本人批注（仅自己可见） */
export interface PageAnnotation {
  id: string;
  pageId: string;
  commentId: string | null;
  userId: string;
  userName: string;
  quote: string;
  prefix: string;
  suffix: string;
  startOffset: number;
  endOffset: number;
  body: string;
  /** 评论锚点（结构化锚点 JSON；协同文档存 Yjs 相对位置编码，普通批注为空串） */
  anchorJson: string;
  scope: 'author' | 'mine';
  /** 是否当前用户自己的批注（决定能否编辑/删除） */
  own: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PageCommentsResponse {
  enabled: boolean;
  publisherId: string;
  comments: PageComment[];
  annotations: PageAnnotation[];
  /** 是否因上限被截断（旧评论仍在库里，只是不显示） */
  truncated: { comments: boolean; annotations: boolean };
  limits: PageCommentLimits;
  usage: { comments: number; annotations: number };
}

export interface PageAnnotationsResponse {
  publisherId: string;
  annotations: PageAnnotation[];
  truncated: boolean;
}

/** 按文档可调的评论/批注上限 */
export interface PageCommentLimits {
  maxComments: number;
  maxAnnotations: number;
}

export interface PageCommentLimitsResponse {
  limits: PageCommentLimits;
  usage: { comments: number; annotations: number };
}

/** 选区信息：渲染文本中的偏移 + 前后文，用于批注定位与剪切 */
export interface SelectionInfo {
  text: string;
  prefix: string;
  suffix: string;
  startOffset: number;
  endOffset: number;
}

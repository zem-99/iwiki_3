export type Visibility = 'public' | 'private' | 'restricted' | 'team';
export type TeamMemberRole = 'owner' | 'admin' | 'member';
export type SpaceAccessRole = 'viewer' | 'editor';
export type RequestStatus = 'pending' | 'approved' | 'rejected';

/** open=免审批直接加入；approval=需管理员审批；closed=仅管理员添加 */
export type TeamJoinMode = 'open' | 'approval' | 'closed';
/** 团队成员（role=member）在空间内的写权限 */
export type SpaceMemberAccess = 'viewer' | 'editor';

export interface User {
  id: string;
  name: string;
  role: string;
  email?: string;
  avatarUrl?: string;
  /** SSE Market 历史身份；新用户可能是 SSO sub */
  oauthId?: string;
  /** UniSSO 稳定身份（OIDC sub） */
  ssoSub?: string;
  /** 账号绑定的 SSE Market 用户 id（可选） */
  sseSub?: string;
  /** 主组织（默认进入的组织） */
  organizationId?: string;
  onboardingCompleted: boolean;
  onboardingStep: number;
}

export interface Team {
  id: string;
  name: string;
  description: string;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
  myRole?: TeamMemberRole;
  memberCount?: number;
  /** 加入模式，缺省视为 approval */
  joinMode?: TeamJoinMode;
}

/** 邀请码（可指定角色、有效期、使用次数） */
export interface TeamInvite {
  code: string;
  teamId: string;
  teamName?: string;
  role: TeamMemberRole;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  expiresAt?: string | null;
  maxUses?: number | null;
  usedCount: number;
  revoked: boolean;
  /** 是否已不可用（过期 / 用尽 / 已撤销） */
  expired?: boolean;
}

/** 自助申请入组记录 */
export interface TeamJoinRequest {
  id: string;
  teamId: string;
  teamName?: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  userAvatarUrl?: string;
  message: string;
  status: RequestStatus;
  createdAt: string;
  decidedAt?: string | null;
  decidedBy?: string | null;
}

export interface DocumentTemplate {
  id: string;
  teamId: string;
  name: string;
  description: string;
  content: string;
  editorMode: EditorMode;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Space {
  id: string;
  teamId: string;
  name: string;
  description: string;
  updatedAt: string;
  visibility: Visibility;
  allowedUserIds: string[];
  allowedTeams?: { teamId: string; role: SpaceAccessRole }[];
  ownerId?: string;
  isPersonal?: boolean;
  parentId?: string | null;
  /** 根知识库：出现在知识库列表/首页；子空间不直接出现在根列表 */
  isRoot?: boolean;
  /** 团队成员（role=member）在该空间的写权限；缺省 editor */
  memberAccess?: SpaceMemberAccess;
  /** 空间级「全员可编辑」（开放共建）：开启后任何登录用户可编辑空间内 public 文档 */
  openEdit?: boolean;
  /** 当前用户可见的文档数（仅空间列表接口返回，避免前端拉整棵树统计） */
  pageCount?: number;
}

export type EditorMode = 'rich' | 'markdown' | 'block';
export type PageType = 'doc' | 'md' | 'diagram' | 'table' | 'slides' | 'canvas' | 'resume' | 'universal' | 'asset';
/** collab=共享在线文档（Yjs 多人实时协作，最后发布者为准）；normal=普通文档（单人编辑，保存走三路合并） */
export type CollabMode = 'collab' | 'normal';

export interface Page {
  id: string;
  deletedAt?: string | null;
  spaceId: string;
  parentId: string | null;
  title: string;
  content: string;
  updatedAt: string;
  editor: string;
  editorId: string;
  visibility: Visibility;
  allowedUserIds: string[];
  /** 文档级用户组授权（组成员动态生效） */
  allowedTeams?: { teamId: string; role: SpaceAccessRole }[];
  editorUserIds?: string[];
  editors?: { id: string; name: string }[];
  viewCount: number;
  /** 0=草稿（仅创建者/可编辑者可见），1=已发布。旧数据默认已发布 */
  published?: boolean;
  /** 「所有人可编辑」：visibility=public 时置 1 表示能进入该空间的人皆可编辑（对标腾讯文档档位） */
  allowAllEdit?: boolean;
  /** rich=所见即所得；markdown=源码双栏 */
  editorMode?: EditorMode;
  /** 协作模式，缺省视为 collab（兼容历史数据） */
  collabMode?: CollabMode;
  pageType?: PageType;
  pageConfig?: Record<string, unknown>;
  /**
   * 权限来源：
   * - `inherit`＝跟随父文档 / 所属空间，创建与移动时自动重算成自己的权限字段；
   * - `custom`＝用户在权限弹窗里手动设置过，之后移动文档不再被自动覆盖。
   * 存量数据默认 `custom`：不改变任何现有文档的权限，避免一次性放开。
   */
  permissionMode?: PermissionMode;
  /** 正文版本号：每次正文写入 +1，客户端用它判断本地正文缓存是否过期（updatedAt 只到天） */
  latestRevNo?: number;
}

/** inherit=跟随父文档/空间（自动重算）；custom=用户手动设置过 */
export type PermissionMode = 'inherit' | 'custom';

export interface Draft {
  pageId: string;
  userId: string;
  title: string;
  content: string;
  visibility: Visibility;
  allowedUserIds: string[];
  updatedAt: string;
}

export interface AccessRequest {
  id: string;
  pageId: string;
  userId: string;
  userName: string;
  status: RequestStatus;
  createdAt: string;
}

export interface UserPost {
  id: string;
  userId: string;
  title: string;
  content: string;
  createdAt: string;
}

export interface ReadRecord {
  pageId: string;
  spaceId: string;
  readAt: string;
}

/** 文档收藏记录；pinned=1 表示在收藏列表里置顶 */
export interface FavoriteRecord {
  pageId: string;
  spaceId: string;
  pinned: boolean;
  favoritedAt: string;
}

/** 文档评论（Markdown 正文） */
export interface PageComment {
  id: string;
  pageId: string;
  userId: string;
  userName: string;
  avatarUrl?: string;
  /** 楼中楼：回复的顶层评论 id；顶层评论为 null */
  parentId: string | null;
  content: string;
  commentType: 'comment' | 'question';
  createdAt: string;
  updatedAt: string;
}

export type KnowledgeTopic = 'research' | 'postgraduate' | 'career';

/** Static topic discussions keep real ownership; the alias is display-only. */
export interface TopicComment extends PageComment {
  pageId: KnowledgeTopic;
  hash: string;
  title: string;
  quote: string;
  anchorJson: string;
  resolved: boolean;
}

export interface QaQuestion {
  id: string;
  source: 'page' | 'topic';
  content: string;
  quote: string;
  title: string;
  href: string;
  authorName: string;
  createdAt: string;
  replyCount: number;
  replies: PageComment[];
  pageId?: string;
  topic?: KnowledgeTopic;
  hash?: string;
  classification?: { theme: string; group: string };
  updatedAt?: string;
  match?: { text: string; source: 'question' | 'reply'; replyId?: string; updatedAt: string; terms: string[] };
}

/**
 * 行内批注：quote / 前后文用于在渲染结果里重新定位。
 * scope=author 表示发布者的批注（全员可见），mine 表示当前用户自己的批注（仅本人可见）。
 */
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
  /** 评论锚点的结构化锚点（协同文档存 Yjs 相对位置编码，JSON 字符串；普通批注为空） */
  anchorJson: string;
  scope: 'author' | 'mine';
  /** 是否当前用户自己的批注（决定能否编辑/删除，与 scope 的可见性含义分开） */
  own: boolean;
  createdAt: string;
  updatedAt: string;
}

/** 操作审计日志（谁、在什么时候、对什么做了什么、结果如何） */
export interface AuditLog {
  id: string;
  userId: string;
  userName: string;
  method: string;
  path: string;
  action: string;
  targetType: string;
  targetId: string;
  status: number;
  ip: string;
  detail: string;
  durationMs: number;
  createdAt: string;
}

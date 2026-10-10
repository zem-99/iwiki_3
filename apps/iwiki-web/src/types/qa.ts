import type { PageComment, CommentType } from './comment';
export type ResearchModuleId = 'meetings' | 'groups' | 'materials';
export interface ResearchModuleResponse { module: {id: ResearchModuleId; title: string; status: 'reserved'; items: never[]} }
export interface TopicComment extends PageComment { hash: string; title: string; quote: string; anchorJson: string; resolved: boolean }
export interface TopicCommentInput { hash: string; title: string; quote: string; content: string; commentType: CommentType; parentId?: string | null; anchorJson?: string }
export interface QaQuestion { id: string; source: 'page' | 'topic'; content: string; quote: string; title: string; href: string; authorName: string; createdAt: string; replyCount: number; replies: PageComment[]; topic?: string; hash?: string; pageId?: string }

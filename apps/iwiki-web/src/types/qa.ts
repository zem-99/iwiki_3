import type { PageComment, CommentType } from './comment';
export type ResearchModuleId = 'meetings' | 'groups' | 'materials';
export interface ResearchModuleResponse { module: {id: ResearchModuleId; title: string; status: 'reserved'; items: never[]} }
export interface TopicComment extends PageComment { hash: string; title: string; quote: string; anchorJson: string; resolved: boolean }
export interface TopicCommentInput { hash: string; title: string; quote: string; content: string; commentType: CommentType; parentId?: string | null; anchorJson?: string }
export interface QaQuestion { id: string; source: 'page' | 'topic'; content: string; quote: string; title: string; href: string; authorName: string; createdAt: string; replyCount: number; replies: PageComment[]; topic?: string; hash?: string; pageId?: string; classification?: { theme: string; group: string } }
export interface QaDirectory {
  themes: { id: string; name: string; description: string; count: number }[];
  groups: { id: string; theme: string; name: string; count: number }[];
  scenes: { id: string; name: string; hint: string; count: number }[];
  uncategorized: number;
}
export interface QaGuide {
  id: string; title: string; theme: string; group: string; summary: string; steps: string[];
  sources: { id: string; title: string; href: string }[];
}

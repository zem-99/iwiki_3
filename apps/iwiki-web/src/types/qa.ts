import type { PageComment, CommentType } from './comment';
export type ResearchModuleId = 'meetings' | 'groups' | 'materials';
export interface ResearchMeetingItem {
  id: string;
  title: string;
  groupName: string;
  subgroupName: string;
  professorName: string;
  weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  startTime: string;
  endTime: string;
  timezone: string;
  meetingMode: 'online' | 'offline' | 'hybrid';
  location: string;
  meetingCode: string;
  joinUrl: string;
  joinNote: string;
  audienceNote: string;
  validFrom: string;
  validUntil: string | null;
}
export interface ResearchModuleResponse {
  module:
    | { id: ResearchModuleId; title: string; status: 'reserved'; items: never[] }
    | { id: ResearchModuleId; title: string; status: 'available'; items: ResearchMeetingItem[] };
}
export interface TopicComment extends PageComment { hash: string; title: string; quote: string; anchorJson: string; resolved: boolean }
export interface TopicCommentInput { hash: string; title: string; quote: string; content: string; commentType: CommentType; parentId?: string | null; anchorJson?: string }
export interface QaQuestion { id: string; source: 'page' | 'topic'; content: string; quote: string; title: string; href: string; authorName: string; createdAt: string; replyCount: number; replies: PageComment[]; topic?: string; hash?: string; pageId?: string; classification?: { theme: string; group: string }; match?: {text:string;source:'question'|'reply';replyId?:string;updatedAt:string;terms:string[]} }
export interface QaDirectory {
  themes: { id: string; name: string; description: string; count: number }[];
  groups: { id: string; theme: string; name: string; count: number }[];
  scenes: { id: string; name: string; hint: string; count: number }[];
  uncategorized: number;
}
export interface QaGuide {
  id: string; title: string; theme: string; group: string; summary: string; steps: string[];
  latestSourceAt?: string;
  sources: { id: string; title: string; href: string }[];
}

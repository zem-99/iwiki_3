export interface GuideSource {
  postId: number;
  kind: 'post' | 'comment' | 'reply';
  recordId: number;
  date: string;
  label: string;
  url: string;
}
export interface GuideNote { label: string; text: string; source: GuideSource }
export interface GuideEntry {
  id: string; name: string; group: string; regions?: string[]; tags: string[];
  sections: { text: string; source: GuideSource; region?: string }[];
  notes: GuideNote[]; warning?: string;
}
export interface GuideQuestion { question: string; answer: string; source: GuideSource }
export interface GuideTopic {
  id: string; title: string; category: string; description: string;
  symbol: string; accent: string; kind: 'list' | 'qa' | 'destinations';
  intro: string; notices: string[]; sources: number[]; entries: GuideEntry[];
  qa: GuideQuestion[]; unanswered: string[];
  steps?: { title: string; text: string; source: GuideSource }[];
  years?: { label: string; total: number; rows: { school: string; count: number; detail: string }[]; additionalRows?: { school: string; count: number; detail: string }[]; source: GuideSource }[];
}
export interface CounselorGuide {
  title: string; description: string; updatedAt: string;
  authors: { name: string; avatar: string }[];
  topics: GuideTopic[];
  sources: { id: number; title: string; date: string; author: string; body: string; images: string[]; url: string; internal: boolean }[];
}

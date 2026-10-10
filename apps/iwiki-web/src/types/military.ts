export type MilitaryQuestion = {
  id: string; groupId: string; type: 'single' | 'multi' | 'judge'; number: number;
  stem: string; options: string[]; answer: string[] | null; explanation: string | null;
};
export type MilitaryPracticeCategory = 'chapter' | 'bank' | 'paper';
export type MilitaryGroup = { id: string; title: string; category: 'chapter' | 'bank' | 'paper' | 'appendix'; count: number };
export type MilitaryBank = {
  source: { url: string; author: string; importedOn: string; sha256: string };
  groups: MilitaryGroup[]; questions: MilitaryQuestion[];
};
export type MilitaryAttempt = { choices: string[]; correct: boolean };
export type MilitaryProgress = {
  attempts: Record<string, MilitaryAttempt>; groupId: string;
  type: 'all' | 'single' | 'multi' | 'judge'; order: 'sequence' | 'random'; scope: 'all' | 'wrong' | 'favorites'; index: number;
};
export type MilitaryKind = '课件' | '真题' | '复习笔记' | '其他资料';
export type MilitaryResourceDraft = { title: string; kind: MilitaryKind; year: number | null; note: string };
export type MilitaryUpload = { id: string; originalName: string; mime: string; sizeBytes: number };
export type MilitaryResource = MilitaryResourceDraft & {
  id: string; originalName: string; mime: string; sizeBytes: number;
  authorId: string; authorName: string; createdAt: string; updatedAt: string;
  version: number; canManage: boolean; previewable: boolean;
};
export interface MilitaryClient {
  listResources(filters: { kind?: MilitaryKind; search?: string }, signal?: AbortSignal): Promise<MilitaryResource[]>;
  upload(file: File, signal?: AbortSignal): Promise<MilitaryUpload>;
  register(draft: MilitaryResourceDraft, uploadId: string, signal?: AbortSignal): Promise<MilitaryResource>;
  update(id: string, draft: MilitaryResourceDraft, version: number, signal?: AbortSignal): Promise<MilitaryResource>;
  remove(id: string, version: number, signal?: AbortSignal): Promise<void>;
  file(id: string, preview: boolean, signal?: AbortSignal): Promise<Blob>;
}

export type ConflictItem = {
  startLine: number;
  endLine: number;
  oursContent: string[];
  theirsContent: string[];
};

export type MergeResult = {
  hasConflict: boolean;
  mergedText: string;
  conflictList: ConflictItem[];
};

export type WikiRevisionRow = {
  rev_id: number;
  page_id: string;
  rev_no: number;
  editor_uid: string;
  is_snapshot: number;
  full_content: Buffer | null;
  reverse_diff: Buffer | null;
  create_ts: number;
  expire_mark: number;
};

export const SNAPSHOT_INTERVAL = 10;
export const MAX_INCREMENTAL_REVS = 50;
export const LOCK_TTL_MS = 5 * 60 * 1000;
export const CONFLICT_DRAFT_TTL_MS = 5 * 60 * 1000;
export const MAX_LINES = 20_000;

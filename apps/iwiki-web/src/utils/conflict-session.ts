const CONFLICT_SESSION_PREFIX = 'iwiki-conflict-session:';

export type ConflictSession = {
  pageId: string;
  spaceId: string;
  baseRevNo: number;
  mergedDraft: string;
  title: string;
  visibility: string;
  allowedUserIds: string[];
  allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
};

export function saveConflictSession(session: ConflictSession) {
  sessionStorage.setItem(CONFLICT_SESSION_PREFIX + session.pageId, JSON.stringify(session));
}

export function loadConflictSession(pageId: string): ConflictSession | null {
  const raw = sessionStorage.getItem(CONFLICT_SESSION_PREFIX + pageId);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ConflictSession;
  } catch {
    return null;
  }
}

export function clearConflictSession(pageId: string) {
  sessionStorage.removeItem(CONFLICT_SESSION_PREFIX + pageId);
}

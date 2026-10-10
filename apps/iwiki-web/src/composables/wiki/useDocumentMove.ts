import { ref, readonly } from 'vue';

const movingPageId = ref('');
export function useDocumentMove() {
  return { movingPageId: readonly(movingPageId), openDocumentMove: (id: string) => { movingPageId.value = id; }, closeDocumentMove: () => { movingPageId.value = ''; } };
}

/** Reject self/descendants; the server remains authoritative for uncached ancestry and permissions. */
export function wouldCreatePageCycle(pageId: string, parentId: string | null, getPage: (id: string) => { parentId?: string | null } | undefined): boolean {
  const seen = new Set<string>();
  let cursor = parentId;
  while (cursor) {
    if (cursor === pageId || seen.has(cursor)) return true;
    seen.add(cursor); cursor = getPage(cursor)?.parentId ?? null;
  }
  return false;
}

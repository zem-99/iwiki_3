import { db } from '../../db/init.js';
import { getResearchDocumentConfig } from './config.js';

/**
 * A bound professor document is stricter than a generic Page.  Return undefined
 * for an ordinary Page; otherwise return whether the user has a research identity
 * that may participate in the existing Page editor ACL.
 *
 * This is only the research-side gate. `canEditPage()` additionally requires the
 * user to be the Page owner/editor (platform administrators keep their existing
 * platform capability). Therefore research roles never bypass the Page ACL.
 */
export function getBoundProfessorDocumentEditorEligibility(
  pageId: string,
  userId: string,
): boolean | undefined {
  const binding = db.prepare(
    `SELECT p.user_id AS professor_user_id
       FROM research_professor_document_bindings b
       JOIN research_professors p ON p.id = b.professor_id
      WHERE b.document_id = ?`,
  ).get(pageId) as { professor_user_id: string | null } | undefined;

  if (!binding) return undefined;
  if (binding.professor_user_id === userId) return true;

  const isResearchAdmin = Boolean(
    db.prepare('SELECT 1 FROM research_space_admins WHERE user_id = ?').get(userId),
  );
  if (isResearchAdmin) return true;

  return getResearchDocumentConfig().syncActorUserId === userId;
}

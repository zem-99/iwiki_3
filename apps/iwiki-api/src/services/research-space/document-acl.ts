import { db } from '../../db/init.js';
import { getResearchDocumentConfig } from './config.js';
import { isResearchAdmin } from './access.js';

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
  // Ordinary Page ACL stays usable before the additive research schema exists.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='research_professor_document_bindings'").get()) return undefined;
  const binding = db.prepare(
    `SELECT p.user_id AS professor_user_id, page.space_id
       FROM research_professor_document_bindings b
       JOIN research_professors p ON p.id = b.professor_id
       JOIN pages page ON page.id = b.document_id
      WHERE b.document_id = ?`,
  ).get(pageId) as { professor_user_id: string | null; space_id: string } | undefined;

  if (!binding) return undefined;
  const config = getResearchDocumentConfig();
  if (!config.professorSpaceId || binding.space_id !== config.professorSpaceId) return false;
  if (binding.professor_user_id === userId) return true;

  if (isResearchAdmin(userId,db)) return true;

  return getResearchDocumentConfig().syncActorUserId === userId;
}

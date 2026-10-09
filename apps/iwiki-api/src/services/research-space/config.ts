export interface ResearchDocumentConfig {
  professorSpaceId: string | null;
  syncActorUserId: string | null;
}

function optionalEnv(name: string): string | null {
  const value = process.env[name]?.trim();
  return value || null;
}

/**
 * Deployment-owned identifiers for the professor-document bridge.
 *
 * They deliberately remain environment configuration: neither a real Space nor a
 * service user may be baked into source code or persisted as part of a binding URL.
 */
export function getResearchDocumentConfig(): ResearchDocumentConfig {
  return {
    professorSpaceId: optionalEnv('RESEARCH_PROFESSOR_SPACE_ID'),
    syncActorUserId: optionalEnv('RESEARCH_SYNC_ACTOR_USER_ID'),
  };
}

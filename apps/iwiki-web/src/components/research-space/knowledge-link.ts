import type { KnowledgeTargetDto } from '@/types/research-space';

export function knowledgeHref(target: KnowledgeTargetDto | null | undefined): string | null {
  if (!target?.clickable || !target.target?.href) return null;
  return target.target.href.startsWith('/') && !target.target.href.startsWith('//') ? target.target.href : null;
}

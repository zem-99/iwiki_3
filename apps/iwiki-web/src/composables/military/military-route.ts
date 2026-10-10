import { militaryBank, militaryCategoryForGroup } from '../../utils/military/bank';
import type { MilitaryKind, MilitaryPracticeCategory } from '../../types/military';

export const MILITARY_KINDS: MilitaryKind[] = ['课件', '真题', '复习笔记', '其他资料'];
export type MilitaryQuery = { section: 'overview' | 'practice' | 'resources'; group: string; scope: 'all' | 'wrong' | 'favorites'; kind: MilitaryKind | ''; category?: MilitaryPracticeCategory };
export function normalizeMilitaryQuery(query: Record<string, unknown>): MilitaryQuery {
  const group = militaryBank.groups.find(g => g.id === query.group);
  const category = militaryCategoryForGroup(group?.id ?? '') || (['chapter','bank','paper'].includes(query.category as string) ? query.category as MilitaryPracticeCategory : '');
  const resources = query.section === 'resources';
  const favorites = !resources && query.scope === 'favorites';
  return {
    section: resources ? 'resources' : favorites || group || category ? 'practice' : 'overview',
    group: favorites ? '__favorites__' : group?.id ?? (category ? '' : militaryBank.groups[0].id),
    scope: favorites ? 'favorites' : query.scope === 'wrong' ? 'wrong' : 'all',
    kind: MILITARY_KINDS.includes(query.kind as MilitaryKind) ? query.kind as MilitaryKind : '',
    ...(!resources && !favorites && category ? {category} : {}),
  };
}
export function militaryRouteQuery(selection: MilitaryQuery): Record<string,string> {
  if (selection.section === 'resources') return {section:'resources', ...(selection.kind ? {kind:selection.kind} : {})};
  if (selection.section === 'overview') return {};
  if (selection.scope === 'favorites') return {section:'practice',scope:'favorites'};
  const category = militaryCategoryForGroup(selection.group) || selection.category;
  return {section:'practice', ...(category ? {category} : {}), ...(selection.group ? {group:selection.group} : {}), scope:selection.scope};
}

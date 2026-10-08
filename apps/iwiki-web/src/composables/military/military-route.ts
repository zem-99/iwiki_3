import { militaryBank } from '../../utils/military/bank';
import type { MilitaryKind } from '../../types/military';

export const MILITARY_KINDS: MilitaryKind[] = ['课件', '真题', '复习笔记', '其他资料'];
export type MilitaryQuery = { section: 'practice' | 'resources'; group: string; scope: 'all' | 'wrong'; kind: MilitaryKind | '' };
export function normalizeMilitaryQuery(query: Record<string, unknown>): MilitaryQuery {
  return {
    section: query.section === 'resources' ? 'resources' : 'practice',
    group: militaryBank.groups.some(group => group.id === query.group) ? query.group as string : militaryBank.groups[0].id,
    scope: query.scope === 'wrong' ? 'wrong' : 'all',
    kind: MILITARY_KINDS.includes(query.kind as MilitaryKind) ? query.kind as MilitaryKind : '',
  };
}
export function militaryRouteQuery(selection: MilitaryQuery): Record<string,string> {
  return selection.section === 'resources'
    ? { section: 'resources', ...(selection.kind ? {kind: selection.kind} : {}) }
    : { section: 'practice', group: selection.group, scope: selection.scope };
}

import snapshot from '../../data/military-bank.json';
import docxSnapshot from '../../data/military-docx-bank.json';
import type { MilitaryAttempt, MilitaryBank, MilitaryProgress, MilitaryQuestion, MilitaryPracticeCategory } from '../../types/military';
import { gradeMilitaryAnswer, validMilitaryChoices } from './grading';

// Snapshot consumers get the shared bank; all filtering and ordering return copies.
export const originalMilitaryBank: MilitaryBank = snapshot as MilitaryBank;
export const docxMilitaryBank: MilitaryBank = docxSnapshot as MilitaryBank;
// Keep the original source hash so adding stable, prefixed IDs preserves existing progress.
export const militaryBank: MilitaryBank = {
  source: originalMilitaryBank.source,
  groups: [...originalMilitaryBank.groups, ...docxMilitaryBank.groups],
  questions: [...originalMilitaryBank.questions, ...docxMilitaryBank.questions],
};
export const MILITARY_PRACTICE_CATEGORIES: {id: MilitaryPracticeCategory; title: string; description: string}[] = [
  {id:'chapter',title:'章节刷',description:'按原有章节循序练习，逐章巩固知识点'},
  {id:'bank',title:'题库刷',description:'军理试题（最新版）· 单选、多选与判断题'},
  {id:'paper',title:'真题刷',description:'集中练习期末真题与回忆卷，熟悉考试题型'},
];
export function militaryCategoryForGroup(id: string): MilitaryPracticeCategory | '' {
  const group = militaryBank.groups.find(g => g.id === id);
  return !group ? '' : group.category === 'appendix' ? 'paper' : group.category;
}
export function militaryGroupsForCategory(category: MilitaryPracticeCategory | '') {
  return militaryBank.groups.filter(g => militaryCategoryForGroup(g.id) === category);
}
export function militarySourceForGroup(id: string) {
  return militaryCategoryForGroup(id) === 'bank' ? docxMilitaryBank.source : originalMilitaryBank.source;
}

export function filterMilitaryQuestions(
  bank: MilitaryBank,
  filters: Pick<MilitaryProgress, 'groupId' | 'type' | 'scope'>,
  attempts: Record<string, MilitaryAttempt> = {},
  favorites: readonly string[] = [],
): MilitaryQuestion[] {
  const favoriteIds = new Set(favorites);
  return bank.questions.filter(q => (q.groupId === filters.groupId || (filters.scope === 'favorites' && filters.groupId === '__favorites__'))
    && (filters.type === 'all' || q.type === filters.type)
    && (filters.scope === 'all' || (filters.scope === 'favorites' ? favoriteIds.has(q.id) : (validMilitaryChoices(q,attempts[q.id]?.choices)
      && gradeMilitaryAnswer(q,attempts[q.id].choices) === false))));
}

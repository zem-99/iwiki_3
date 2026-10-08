import snapshot from '../../data/military-bank.json';
import type { MilitaryAttempt, MilitaryBank, MilitaryProgress, MilitaryQuestion } from '../../types/military';
import { gradeMilitaryAnswer, validMilitaryChoices } from './grading';

// Snapshot consumers get the shared bank; all filtering and ordering return copies.
export const militaryBank: MilitaryBank = snapshot as MilitaryBank;

export function filterMilitaryQuestions(
  bank: MilitaryBank,
  filters: Pick<MilitaryProgress, 'groupId' | 'type' | 'scope'>,
  attempts: Record<string, MilitaryAttempt> = {},
): MilitaryQuestion[] {
  return bank.questions.filter(q => q.groupId === filters.groupId
    && (filters.type === 'all' || q.type === filters.type)
    && (filters.scope === 'all' || (validMilitaryChoices(q,attempts[q.id]?.choices)
      && gradeMilitaryAnswer(q,attempts[q.id].choices) === false)));
}

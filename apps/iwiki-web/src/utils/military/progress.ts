import type { MilitaryAttempt, MilitaryBank, MilitaryProgress } from '../../types/military';
import { militaryBank, filterMilitaryQuestions } from './bank';
import { gradeMilitaryAnswer, validMilitaryChoices } from './grading';

export type MilitaryProgressWarning = 'unavailable' | 'invalid' | null;
export type MilitaryProgressResult = { progress: MilitaryProgress; warning: MilitaryProgressWarning };

export function militaryProgressKey(userId: string, bank: MilitaryBank = militaryBank): string {
  return `iwiki:military:v1:${bank.source.sha256}:${encodeURIComponent(userId)}`;
}

export function createMilitaryProgress(bank: MilitaryBank = militaryBank): MilitaryProgress {
  return { attempts: {}, groupId: bank.groups[0]?.id ?? '', type: 'all', order: 'sequence', scope: 'all', index: 0 };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function loadMilitaryProgressResult(
  storage: Pick<Storage, 'getItem'>, userId: string, bank: MilitaryBank,
): MilitaryProgressResult {
  const defaults = createMilitaryProgress(bank);
  let stored: string | null;
  try { stored = storage.getItem(militaryProgressKey(userId,bank)); }
  catch { return { progress: defaults, warning: 'unavailable' }; }
  if (stored === null) return { progress: defaults, warning: null };
  let value: unknown;
  try { value = JSON.parse(stored); }
  catch { return { progress: defaults, warning: 'invalid' }; }
  if (!isRecord(value)) return { progress: defaults, warning: 'invalid' };

  let invalid = false;
  const attempts: Record<string, MilitaryAttempt> = {};
  const byId = new Map(bank.questions.map(q => [q.id,q]));
  if (isRecord(value.attempts)) {
    for (const [id,attempt] of Object.entries(value.attempts)) {
      const q = byId.get(id);
      if (!q || !isRecord(attempt) || !validMilitaryChoices(q,attempt.choices)) { invalid = true; continue; }
      const correct = gradeMilitaryAnswer(q,attempt.choices);
      if (correct === null) { invalid = true; continue; }
      attempts[id] = { choices: [...attempt.choices], correct };
    }
  } else invalid = true;

  const groupId = typeof value.groupId === 'string' && (bank.groups.some(g => g.id === value.groupId) || value.groupId === '__favorites__') ? value.groupId : defaults.groupId;
  const type = value.type === 'single' || value.type === 'multi' || value.type === 'judge' || value.type === 'all' ? value.type : defaults.type;
  const order = value.order === 'random' || value.order === 'sequence' ? value.order : defaults.order;
  const scope = value.scope === 'wrong' || value.scope === 'all' || value.scope === 'favorites' ? value.scope : defaults.scope;
  if (groupId !== value.groupId || type !== value.type || order !== value.order || scope !== value.scope) invalid = true;
  const count = filterMilitaryQuestions(bank,{groupId,type,scope},attempts).length;
  const rawIndex = typeof value.index === 'number' && Number.isSafeInteger(value.index) && value.index >= 0 ? value.index : 0;
  const index = Math.min(rawIndex,Math.max(0,count - 1));
  if (index !== value.index) invalid = true;
  return { progress: { attempts,groupId,type,order,scope,index }, warning: invalid ? 'invalid' : null };
}

export function loadMilitaryProgress(
  storage: Pick<Storage, 'getItem'>, userId: string, bank: MilitaryBank,
): MilitaryProgress {
  return loadMilitaryProgressResult(storage,userId,bank).progress;
}

export function saveMilitaryProgress(
  storage: Pick<Storage, 'setItem'>, userId: string, value: MilitaryProgress,
): boolean {
  try { storage.setItem(militaryProgressKey(userId),JSON.stringify(value)); return true; }
  catch { return false; }
}

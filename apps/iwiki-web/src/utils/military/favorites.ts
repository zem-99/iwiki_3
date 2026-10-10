import type { MilitaryBank } from '../../types/military';
import { militaryBank } from './bank';

export function militaryFavoritesKey(accountId: string) {
  return `iwiki:military:favorites:v1:${encodeURIComponent(accountId)}`;
}
export function loadMilitaryFavorites(storage: Pick<Storage,'getItem'>, accountId: string, bank: MilitaryBank = militaryBank): string[] {
  const raw = storage.getItem(militaryFavoritesKey(accountId));
  if (raw === null) return [];
  const value: unknown = JSON.parse(raw);
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string')) throw new Error('Invalid favorites');
  const known = new Set(bank.questions.map(q => q.id));
  return [...new Set(value.filter(id => known.has(id)))];
}
export function saveMilitaryFavorites(storage: Pick<Storage,'setItem'>, accountId: string, ids: readonly string[]) {
  storage.setItem(militaryFavoritesKey(accountId), JSON.stringify([...new Set(ids)]));
}

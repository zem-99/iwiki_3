import type { MilitaryQuestion } from '../../types/military';

export function validMilitaryChoices(q: MilitaryQuestion, choices: unknown): choices is string[] {
  return Array.isArray(choices) && choices.length > 0
    && new Set(choices).size === choices.length
    && choices.every(choice => typeof choice === 'string' && /^[A-Z]$/.test(choice)
      && choice.charCodeAt(0) - 65 < q.options.length)
    && (q.type !== 'single' || choices.length === 1);
}

export function isGradeable(q: MilitaryQuestion): boolean {
  return q.options.length > 0 && validMilitaryChoices(q, q.answer);
}

export function gradeMilitaryAnswer(q: MilitaryQuestion, choices: string[]): boolean | null {
  if (!isGradeable(q)) return null;
  return validMilitaryChoices(q,choices) && choices.length === q.answer!.length
    && choices.every(choice => q.answer!.includes(choice));
}

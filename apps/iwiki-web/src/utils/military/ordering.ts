import type { MilitaryQuestion } from '../../types/military';

export function orderMilitaryQuestions(
  questions: MilitaryQuestion[], order: 'sequence' | 'random', random: () => number = Math.random,
): MilitaryQuestion[] {
  const result = [...questions];
  if (order === 'random') {
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
  }
  return result;
}

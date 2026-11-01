/** Editorial event metadata; edition remains the stable key of existing projects.
 * User confirmed custom event artwork and year-only dates for this edition.
 * Original article covers can be supplied later without changing collection keys.
 */
export interface CompetitionExhibit {
  edition: string;
  title: string;
  subtitle: string;
  year: string;
  dateLabel: string;
  dateTime?: string;
  articleUrl?: string;
  cover?: string;
  theme: "business" | "agent" | "general";
}
export const competitionExhibits: readonly CompetitionExhibit[] = [
  {
    edition: '2026 中山大学“人工智能+未来商业”创意挑战赛',
    title: 'AI + 商业创意挑战赛',
    subtitle: '人工智能 × 未来商业',
    year: '2026',
    dateLabel: '2026 年',
    dateTime: '2026',
    articleUrl: 'https://mp.weixin.qq.com/s/fHsWPISBZGmGFYAlptlsHA',
    theme: 'business',
  },
  {
    edition: '2026 火山杯 Agent 创新赛·中大站',
    title: '2026火山杯Agent创新大赛（中大站）',
    subtitle: '智能体创新 · 中大站',
    year: '2026',
    dateLabel: '2026 年',
    dateTime: '2026',
    articleUrl: 'https://mp.weixin.qq.com/s/tcrJ1FxIyRiPV4FLq5Jafw',
    theme: 'agent',
  },
];
export function competitionFor(edition: string): CompetitionExhibit {
  return competitionExhibits.find(event => event.edition === edition) ?? {
    edition, title: edition, subtitle: '赛事优秀作品', year: edition.match(/20\d{2}/)?.[0] ?? '',
    dateLabel: edition.match(/20\d{2}/)?.[0] ? `${edition.match(/20\d{2}/)![0]} 年` : '时间待补充',
    theme: 'general',
  };
}
export function competitionTitle(edition: string): string {
  return competitionFor(edition).title;
}

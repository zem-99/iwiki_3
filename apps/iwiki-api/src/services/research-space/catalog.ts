import type Database from 'better-sqlite3';
import catalogSource from '../../research-assets/competition-catalog.json' with { type: 'json' };
import { researchDb } from './projects-competitions-common.js';

export interface CatalogAward { bonusLevel: string; award: string }
export interface CatalogCompetition {
  competitionName: string; organizer: string; classLevel: string; bonusLevel: string;
  awards: CatalogAward[]; previousEventDate: string; note: string;
}

/** Full workbook catalog, grouped so consumers can render award rows with rowspans. */
export function listCompetitionCatalog(database: Database.Database = researchDb) {
  const rows = database.prepare(`SELECT * FROM research_competition_catalog
    ORDER BY category,group_order,award_order`).all() as Array<Record<string, unknown>>;
  const grouped = new Map<string, CatalogCompetition & { category: string; groupKey: string }>();
  for (const row of rows) {
    const key = String(row.group_key);
    let group = grouped.get(key);
    if (!group) {
      group = { category: String(row.category), groupKey: key, competitionName: String(row.competition_name),
        organizer: String(row.organizer), classLevel: String(row.class_level), bonusLevel: String(row.bonus_level),
        awards: [], previousEventDate: String(row.previous_event_date), note: String(row.note) };
      grouped.set(key, group);
    }
    group.awards.push({ bonusLevel: String(row.bonus_level), award: String(row.award) });
  }
  return { technology: [...grouped.values()].filter((group) => group.category === '科技类'),
    nonTechnology: [...grouped.values()].filter((group) => group.category === '非科技类'),
    notices: catalogSource.notices };
}

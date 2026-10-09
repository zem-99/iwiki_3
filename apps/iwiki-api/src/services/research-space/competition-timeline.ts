import { getResearchDocumentConfig } from './config.js';
import type Database from 'better-sqlite3';
import { readCompetitionTimelineWorkbook } from './competition-timeline-workbook.js';
import { researchDb } from './projects-competitions-common.js';
import { listContentTimelineNodes } from './content-completion.js';

/** Reads timeline dates from the committed workbook at request time; dates are not copied into the database. */
export function listCompetitionTimeline(database: Database.Database = researchDb) {
  const metadata = database.prepare(`SELECT category,competition_name,organizer,class_level,group_key
    FROM research_competition_catalog ORDER BY category,group_order,award_order`).all() as Array<Record<string, unknown>>;
  const byName = new Map<string, { category: string; organizer: string; classLevel: string; groupKey: string }>();
  for (const row of metadata) {
    const name = String(row.competition_name).trim();
    if (!byName.has(name)) byName.set(name, { category: String(row.category), organizer: String(row.organizer), classLevel: String(row.class_level), groupKey: String(row.group_key) });
  }
  const seen = new Set<string>();
  const contentNodes = listContentTimelineNodes().flatMap((row) => (row ? [row] : []));
  const items = [...readCompetitionTimelineWorkbook(), ...contentNodes].filter((row) => {
    const key = `${row.category}\u0000${row.competitionName}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map((row) => {
    const info = byName.get(row.competitionName);
    const sourceKey = 'groupKey' in row ? String(row.groupKey) : null;
    const scope = getResearchDocumentConfig().professorSpaceId;
    const page = sourceKey && scope ? database.prepare(`SELECT p.id,p.space_id FROM research_activities a
      JOIN pages p ON p.id=a.page_id JOIN spaces s ON s.id=p.space_id
      WHERE a.external_key=? AND a.status IN ('published','ended') AND p.space_id=?
        AND p.visibility='public' AND p.deleted_at IS NULL AND s.visibility='public' AND s.is_personal=0`)
      .get(sourceKey,scope) as {id:string;space_id:string} | undefined : undefined;
    const documentUrl = page ? `/space/${encodeURIComponent(page.space_id)}/page/${encodeURIComponent(page.id)}` : null;
    return { ...row, category: info?.category ?? row.category, organizer: info?.organizer ?? ('organizer' in row ? row.organizer : ''),
      classLevel: info?.classLevel ?? ('classLevel' in row ? row.classLevel : ''), groupKey: info?.groupKey ?? sourceKey ?? '', documentUrl };
  });
  return items.sort((left, right) => {
    if (!left.previousEventDate) return right.previousEventDate ? 1 : String(left.competitionName ?? '').localeCompare(String(right.competitionName ?? ''), 'zh-CN');
    if (!right.previousEventDate) return -1;
    return left.previousEventDate.localeCompare(right.previousEventDate) || String(left.competitionName ?? '').localeCompare(String(right.competitionName ?? ''), 'zh-CN');
  });
}

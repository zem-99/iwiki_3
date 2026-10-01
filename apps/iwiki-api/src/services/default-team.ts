import { db } from '../db/init.js';

export const DEFAULT_TEAM_ID = 'team-default';

/** 内部占位团队，满足外键约束；不对产品暴露 */
export function ensureDefaultTeam() {
  const row = db.prepare('SELECT id FROM teams WHERE id = ?').get(DEFAULT_TEAM_ID);
  if (!row) {
    db.prepare('INSERT INTO teams (id, name, description) VALUES (?, ?, ?)').run(
      DEFAULT_TEAM_ID,
      '',
      ''
    );
  }
}

export function getDefaultTeamId() {
  ensureDefaultTeam();
  return DEFAULT_TEAM_ID;
}

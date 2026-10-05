import type Database from 'better-sqlite3';
import { db } from '../../db/init.js';
import { ResearchSpaceError } from './errors.js';

export function isResearchAdmin(userId: string, database: Database.Database = db): boolean {
  return Boolean(database.prepare("SELECT 1 FROM research_space_role_memberships WHERE user_id=? AND role='research_admin'").get(userId)) || Boolean(
    database.prepare('SELECT 1 FROM research_space_admins WHERE user_id = ?').get(userId),
  );
}

export function assertResearchAdmin(userId: string, database: Database.Database = db): void {
  if (!isResearchAdmin(userId, database)) {
    throw new ResearchSpaceError('FORBIDDEN', '需要科研空间管理员权限');
  }
}

export function isProfessorSelf(
  professorId: string,
  userId: string,
  database: Database.Database = db,
): boolean {
  return Boolean(
    database
      .prepare('SELECT 1 FROM research_professors WHERE id = ? AND user_id = ?')
      .get(professorId, userId),
  );
}

export function assertProfessorSelf(
  professorId: string,
  userId: string,
  database: Database.Database = db,
): void {
  if (!isProfessorSelf(professorId, userId, database)) {
    throw new ResearchSpaceError('FORBIDDEN', '只能管理本人导师记录');
  }
}

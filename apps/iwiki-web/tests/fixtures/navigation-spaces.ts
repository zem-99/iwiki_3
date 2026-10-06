import type Database from 'better-sqlite3';

/** Synthetic preview rows only; never imported by production application code. */
export function seedNavigationSpaces(db: Database.Database, userId: string) {
  for (const [id, name, parent] of [
    ['synthetic-root', '合成课程资源库', null],
    ['synthetic-g1', '大一', 'synthetic-root'],
    ['synthetic-g2', '大二', 'synthetic-root'],
    ['synthetic-g3', '大三', 'synthetic-root'],
    ['synthetic-ordinary', '普通知识库', null],
  ]) {
    // Match the host create-space route: top-level knowledge bases are explicit
    // roots, while grade spaces belong only under their parent. The schema's
    // default 0 deliberately does not infer root status after migration.
    db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id,is_root) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, 'synthetic-team', name, 'public', '2026-10-05', userId, parent, parent === null ? 1 : 0);
  }
}

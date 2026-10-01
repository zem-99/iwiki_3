/**
 * 删除指定空间及其全部子空间、文档。
 * 用法：npx tsx scripts/delete-space-tree.ts --name 小说
 *       npx tsx scripts/delete-space-tree.ts --id space-xxxx
 * 加 --apply 才会真正删除；默认只预览。
 */
import { db, initSchema } from '../src/db/init.js';

initSchema();

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const nameIdx = args.indexOf('--name');
const idIdx = args.indexOf('--id');
const name = nameIdx >= 0 ? args[nameIdx + 1] : '';
const idArg = idIdx >= 0 ? args[idIdx + 1] : '';

if (!name && !idArg) {
  console.error('用法: --name 小说  或  --id space-xxxx  [--apply]');
  process.exit(1);
}

const roots = name
  ? (db.prepare(`SELECT id, name, parent_id, is_personal FROM spaces WHERE name = ?`).all(name) as {
      id: string;
      name: string;
      parent_id: string | null;
      is_personal: number;
    }[])
  : (db.prepare(`SELECT id, name, parent_id, is_personal FROM spaces WHERE id = ?`).all(idArg) as {
      id: string;
      name: string;
      parent_id: string | null;
      is_personal: number;
    }[]);

if (!roots.length) {
  console.error('未找到空间');
  process.exit(1);
}

function collectTree(rootId: string) {
  const rows = db
    .prepare(
      `WITH RECURSIVE tree AS (
         SELECT id, name, parent_id, is_personal FROM spaces WHERE id = ?
         UNION ALL
         SELECT s.id, s.name, s.parent_id, s.is_personal
         FROM spaces s JOIN tree t ON s.parent_id = t.id
       )
       SELECT id, name, parent_id, is_personal FROM tree`
    )
    .all(rootId) as { id: string; name: string; parent_id: string | null; is_personal: number }[];
  return rows;
}

for (const root of roots) {
  const tree = collectTree(root.id);
  const ids = tree.map((s) => s.id);
  const placeholders = ids.map(() => '?').join(',');
  const pageCount = (
    db.prepare(`SELECT count(1) as c FROM pages WHERE space_id IN (${placeholders})`).get(...ids) as {
      c: number;
    }
  ).c;
  console.log('将删除空间树：');
  console.log(tree);
  console.log(`文档数: ${pageCount}`);
  if (tree.some((s) => s.is_personal)) {
    console.error('包含个人空间，已跳过。请用 --id 指定非个人空间。');
    continue;
  }
  if (!apply) {
    console.log('预览模式。确认后加 --apply 执行删除。');
    continue;
  }
  const tx = db.transaction(() => {
    db.pragma('foreign_keys = ON');
    db.prepare(`DELETE FROM page_views WHERE space_id IN (${placeholders})`).run(...ids);
    db.prepare(
      `UPDATE code_wikis SET wiki_space_id = NULL WHERE wiki_space_id IN (${placeholders})`
    ).run(...ids);
    db.prepare(`DELETE FROM spaces WHERE id IN (${placeholders})`).run(...ids);
  });
  tx();
  console.log(`已删除 ${ids.length} 个空间、其下文档已 CASCADE 清除。`);
}

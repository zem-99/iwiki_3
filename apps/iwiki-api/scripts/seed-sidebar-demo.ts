/**
 * 本地体验：创建「侧栏溢出测试」空间 + 25 篇文档（侧栏只显示 12，末项 …）
 * 用法：npx tsx scripts/seed-sidebar-demo.ts
 */
import { db, initSchema } from '../src/db/init.js';
import { nanoid } from 'nanoid';

initSchema();

const editorId =
  (db.prepare('SELECT id FROM users LIMIT 1').get() as { id: string } | undefined)?.id ??
  'user-oauth-561';
const team = db.prepare('SELECT id FROM teams LIMIT 1').get() as { id: string } | undefined;
if (!team) {
  console.error('无 team，请先启动过一次 API 完成初始化');
  process.exit(1);
}

const spaceId = 'space-sidebar-demo';
const now = new Date().toISOString().slice(0, 10);

const existing = db.prepare('SELECT id FROM spaces WHERE id = ?').get(spaceId);
if (!existing) {
  db.prepare(
    `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, is_personal)
     VALUES (?, ?, ?, ?, 'public', ?, 0)`
  ).run(spaceId, team.id, '侧栏溢出测试', '用于体验侧栏「…」与完整目录（25 篇）', now);
} else {
  db.prepare('UPDATE spaces SET updated_at = ? WHERE id = ?').run(now, spaceId);
}

const cols = db.prepare('PRAGMA table_info(pages)').all() as { name: string }[];
const hasMode = cols.some((c) => c.name === 'editor_mode');

db.prepare(`DELETE FROM pages WHERE space_id = ? AND title LIKE '演示文档 %'`).run(spaceId);

const insertSql = hasMode
  ? `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, editor_mode)
     VALUES (?, ?, NULL, ?, ?, 'public', ?, 0, ?, 'markdown')`
  : `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at)
     VALUES (?, ?, NULL, ?, ?, 'public', ?, 0, ?)`;
const insert = db.prepare(insertSql);

const total = 25;
const tx = db.transaction(() => {
  for (let i = 1; i <= total; i++) {
    const n = String(i).padStart(2, '0');
    const title = `演示文档 ${n}`;
    const content = [
      `# ${title}`,
      '',
      `这是侧栏溢出测试文档第 ${i} 篇。`,
      '',
      '#### 小节',
      '',
      '超过 12 条后侧栏应出现 **…**，点击可进入完整目录。',
      '',
      '```mermaid',
      'flowchart TD',
      `  A[文档${n}] --> B[完整目录]`,
      '```',
      '',
    ].join('\n');
    const id = `page-demo-${nanoid(8)}`;
    if (hasMode) insert.run(id, spaceId, title, content, editorId, now);
    else insert.run(id, spaceId, title, content, editorId, now);
  }
});
tx();

const count = db
  .prepare(`SELECT count(1) as c FROM pages WHERE space_id = ?`)
  .get(spaceId) as { c: number };
console.log(`OK space=${spaceId} pages=${count.c}`);

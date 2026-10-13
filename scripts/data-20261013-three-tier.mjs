/**
 * 三层知识库模型数据落地（2026-10-13，幂等可重复执行）：
 *   1. 确保 schema 最新（spaces.open_edit 迁移）
 *   2. 新建「公共知识库」根空间（open_edit=1，全员可 agent 一把梭的开放共建区）
 *   3. 关键共享空间描述补全（仅 description 为空时填——幂等）
 *   4. 删除零页测试残留空间（仅当无文档且无子空间时才删——双保险）
 *
 * 用法：node scripts/data-20261013-three-tier.mjs [--data-dir <iwiki-api/data>]
 * 生产：备份后 ssh 上 `node scripts/data-20261013-three-tier.mjs` 同款执行。
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
let dataDir = 'apps/iwiki-api/data';
const argIdx = process.argv.indexOf('--data-dir');
if (argIdx > -1 && process.argv[argIdx + 1]) dataDir = process.argv[argIdx + 1];
if (!existsSync(resolve(dataDir, 'iwiki.db'))) {
  console.error(`[data] 找不到 ${resolve(dataDir, 'iwiki.db')}，用 --data-dir 指定`);
  process.exit(1);
}

// 打开库（better-sqlite3 从仓库根解析）
const { createRequire } = await import('node:module');
const require = createRequire(resolve(here, '..') + '/');
const Database = require('better-sqlite3');
const db = new Database(resolve(dataDir, 'iwiki.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const report = { created: [], described: [], deleted: [], skipped: [] };

/* 1. schema：open_edit 列（与 db/init.ts 迁移同款；initSchema 也做，这里兜底脚本单独跑的场景） */
const cols = db.prepare('PRAGMA table_info(spaces)').all().map((c) => c.name);
if (!cols.includes('open_edit')) {
  db.exec(`ALTER TABLE spaces ADD COLUMN open_edit INTEGER NOT NULL DEFAULT 0`);
  report.created.push('schema: spaces.open_edit');
}

/* 2. 公共知识库（幂等：按固定 id 查存在即跳过） */
const PUB_ID = 'space-public-kb';
const pubDesc =
  '全院共建的公共知识库：任何同学都可以在这里发布与完善笔记，管理员会定期把成熟内容汇聚进五大知识板块（科研/课程/成长/学生工作/军理）。';
if (!db.prepare('SELECT 1 FROM spaces WHERE id = ?').get(PUB_ID)) {
  db.prepare(
    `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, parent_id, is_personal, is_root, member_access, open_edit)
     VALUES (?, 'team-default', '公共知识库', ?, 'public', ?, NULL, 0, 1, 'editor', 1)`
  ).run(PUB_ID, pubDesc, new Date().toISOString().slice(0, 10));
  report.created.push(`空间: 公共知识库 (${PUB_ID}, open_edit=1)`);
} else {
  report.skipped.push('公共知识库已存在');
}

/* 3. 关键共享空间描述补全（名字精确匹配 + description 为空才写） */
const DESCRIPTIONS = [
  ['软工集市平台公共文档', '软工集市平台面向全院同学的公共文档：产品说明、使用指南与公告。'],
  ['软工集市技术团队公开文档', '软工集市技术团队的对外公开技术文档：架构、接口与运维说明。'],
  ["SSE Market Dream! We're IchiGo", '软工集市项目组的里程碑与活动记录空间。'],
  ['gpt-sovits平台解析', 'GPT-SoVITS 语音合成平台的源码解析与部署笔记（科研板块）。'],
  ['iwiki项目开发', 'iWiki 平台自身的开发过程文档：设计、决策与迭代记录。'],
  ['软工中级实训项目', '软件工程中级实训的课程项目空间：小组、任务与交付物。'],
  ['实习帮帮', '实习信息共享与经验交流空间（学生成长板块）。'],
  ['软件工程学院', '学院级公共文档：制度、办事指南与通知存档。'],
];
const fillDesc = db.prepare('UPDATE spaces SET description = ? WHERE name = ? AND description = ?');
for (const [name, desc] of DESCRIPTIONS) {
  const r = fillDesc.run(desc, name, '');
  if (r.changes > 0) report.described.push(`${name}：${desc.slice(0, 18)}…`);
}

/* 4. 删零页测试残留（名字+可见性圈定；仅当无文档、无子空间才真删） */
const JUNK = [
  ['产品组', 'public'],
  ['会议', 'team'],
  ['会议纪要', 'public'],
  ['会议纪要', 'team'],
  ['数据库管理平台', 'public'],
  ['生活指南', 'public'],
  ['知识库', 'private'],
  ['成长经验', 'private'],
  ['软工集市iwiki平台', 'public'],
  ['项目更新', 'public'],
];
const findJunk = db.prepare(
  `SELECT id, name, visibility FROM spaces
   WHERE name = ? AND visibility = ? AND COALESCE(is_personal, 0) = 0
     AND NOT EXISTS (SELECT 1 FROM pages p WHERE p.space_id = spaces.id AND p.deleted_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM spaces c WHERE c.parent_id = spaces.id)`
);
const delAllowed = db.prepare('DELETE FROM space_allowed_users WHERE space_id = ?');
const delTeams = db.prepare('DELETE FROM space_allowed_teams WHERE space_id = ?');
const delQuota = db.prepare('DELETE FROM space_quotas WHERE space_id = ?');
const delRoles = db.prepare('DELETE FROM space_assignment_roles WHERE space_id = ?');
const delSpace = db.prepare('DELETE FROM spaces WHERE id = ?');
for (const [name, visibility] of JUNK) {
  for (const row of findJunk.all(name, visibility)) {
    const tx = db.transaction(() => {
      delAllowed.run(row.id);
      delTeams.run(row.id);
      delQuota.run(row.id);
      delRoles.run(row.id);
      delSpace.run(row.id);
    });
    tx();
    report.deleted.push(`${row.name} (${row.id}, ${row.visibility})`);
  }
}

console.log('[data] 三层知识库数据落地完成');
console.log('  新建 :', report.created.join(' | ') || '—');
console.log('  补描述:', report.described.join(' | ') || '—');
console.log('  删除 :', report.deleted.join(' | ') || '—');
console.log('  跳过 :', report.skipped.join(' | ') || '—');

// 简单读取 .env 是否存在（与 api 行为一致的环境提示，不做别的）
try {
  readFileSync(resolve(dataDir, '..', '.env'), 'utf8');
} catch {
  /* 无 .env 属正常 */
}
db.close();

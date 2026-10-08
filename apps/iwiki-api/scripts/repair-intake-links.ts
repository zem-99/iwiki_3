/**
 * 一次性数据修复：早期 material-intake 把 URL 内的 `.`、`_` 一并转义成 `\.`、`\_`，
 * 阅读端 markdown-it 的 linkify 只能认出 `https://www` 这半截，链接指向错误地址。
 * 本脚本只还原导入页正文里 URL 区段的转义，并走应用自身的修订写入路径（appendRevision），
 * 因此版本历史、updated_at 与实际编辑一致。
 *
 * 用法（服务器上执行，默认 dry-run，只打印将要修改的页面）：
 *   IWIKI_DATA_DIR=/root/SSE_Market/iWiki/data node --import tsx apps/iwiki-api/scripts/repair-intake-links.ts
 *   IWIKI_DATA_DIR=/root/SSE_Market/iWiki/data node --import tsx apps/iwiki-api/scripts/repair-intake-links.ts --apply
 * 可选：--page <pageId>（可重复，只修指定页面）、--actor <uid>（修订署名，默认沿用页面编者）。
 */
const args = process.argv.slice(2);
function flag(name: string, fallback = '') {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1] ?? fallback;
}
const apply = args.includes('--apply');
const actor = flag('--actor');
const explicitIds = args.reduce<string[]>((list, arg, index) => {
  return arg === '--page' && args[index + 1] ? [...list, args[index + 1]] : list;
}, []);
if (!process.env.IWIKI_DATA_DIR) throw new Error('Explicit IWIKI_DATA_DIR is required');

const { db, initSchema } = await import('../src/db/init.js');
initSchema();
const { appendRevision } = await import('../src/services/collab/revision-writer.js');
const { unescapeIntakeMarkdown } = await import('../src/services/material-intake.js');

type Row = { id: string; title: string; content: string; editor_id: string };
const rows = (explicitIds.length
  ? explicitIds.map((id) => db.prepare('SELECT id,title,content,editor_id FROM pages WHERE id = ?').get(id))
  : db
      .prepare("SELECT id,title,content,editor_id FROM pages WHERE id LIKE 'page-intake-%' AND editor_mode='markdown'")
      .all()) as Array<Row | undefined>;

const report = { apply, scanned: rows.length, changed: 0, pages: [] as Array<{ id: string; title: string; urls: number }> };
for (const row of rows) {
  if (!row) continue;
  const repaired = unescapeIntakeMarkdown(row.content ?? '');
  if (repaired === row.content) continue;
  report.changed += 1;
  report.pages.push({ id: row.id, title: row.title, urls: (repaired.match(/https?:\/\//gi) ?? []).length });
  if (apply) appendRevision(row.id, actor || row.editor_id, repaired);
}
console.log(JSON.stringify(report, null, 2));
db.close();

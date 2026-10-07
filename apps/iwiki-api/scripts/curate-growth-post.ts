/**
 * 将已有 iWiki 页面收录到“精华帖子”，不复制正文、不新建页面。
 *
 * 默认仅预览：
 *   npm run curate:experience -- --page page-xxx --topic postgraduate
 *
 * 确认目标数据目录后执行：
 *   npm run curate:experience -- --page page-xxx --topic postgraduate --apply \
 *     --source-url https://ssemarket.cn/... --author 作者名 --year 2026
 *
 * 取消收录：
 *   npm run curate:experience -- --page page-xxx --remove --apply
 */
import { db, initSchema } from '../src/db/init.js';

const topics = new Set(['study', 'postgraduate', 'career', 'campus']);

function readArg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith('--') ? value : undefined;
}

function parseConfig(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

const pageId = readArg('--page');
const topic = readArg('--topic');
const sourceUrl = readArg('--source-url');
const author = readArg('--author');
const year = readArg('--year');
const apply = process.argv.includes('--apply');
const remove = process.argv.includes('--remove');

if (!pageId) {
  console.error('缺少 --page <页面ID>。');
  process.exit(1);
}
if (!remove && (!topic || !topics.has(topic))) {
  console.error('--topic 必须是 study、postgraduate、career、campus 之一。');
  process.exit(1);
}
if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) {
  console.error('--source-url 仅接受 http/https 链接。');
  process.exit(1);
}
if (year && !/^\d{4}$/.test(year)) {
  console.error('--year 必须是四位年份。');
  process.exit(1);
}

initSchema();

const page = db.prepare(
  `SELECT p.id, p.title, p.page_config, p.deleted_at, s.name AS space_name
     FROM pages p
     JOIN spaces s ON s.id = p.space_id
    WHERE p.id = ?`
).get(pageId) as
  | { id: string; title: string; page_config: string; deleted_at: string | null; space_name: string }
  | undefined;

if (!page || page.deleted_at) {
  console.error(`未找到可收录页面：${pageId}`);
  process.exit(1);
}

const config = parseConfig(page.page_config);
if (remove) {
  delete config.experienceFeatured;
  delete config.experienceTopic;
  delete config.experienceSourceUrl;
  delete config.experienceSourceAuthor;
  delete config.experienceSourceYear;
} else {
  config.experienceFeatured = true;
  config.experienceTopic = topic;
  if (sourceUrl) config.experienceSourceUrl = sourceUrl;
  if (author) config.experienceSourceAuthor = author;
  if (year) config.experienceSourceYear = year;
}

console.log(`页面：${page.title} (${page.id})`);
console.log(`空间：${page.space_name}`);
console.log(remove ? '操作：取消精华收录' : `操作：收录到 ${topic}`);
if (!remove && sourceUrl) console.log(`原帖：${sourceUrl}`);

if (!apply) {
  console.log('\n当前是预览模式；确认目标数据目录与页面无误后，增加 --apply 执行。');
  process.exit(0);
}

db.prepare('UPDATE pages SET page_config = ?, updated_at = ? WHERE id = ?').run(
  JSON.stringify(config),
  new Date().toISOString(),
  page.id
);

console.log(remove ? '完成：已取消收录。' : '完成：已加入精华帖子。');

/**
 * 一次性数据修复：清掉「快照正文 = 某个旧版本」的 yjs_docs 行。
 *
 * 背景：协同房间快照（yjs_docs）曾能反向覆盖版本链 —— 陈旧快照会在下一次
 * 房间落盘时被写成新版本，静默回退别人刚发布的内容（2026-10-05 线上事故）。
 * 修复后的代码不再信任落后快照（createRoom 会就地收敛），但这些历史行仍是
 * 「定时炸弹」，且会让回档可用性判断（旧实现）永久拒绝回档，所以清掉。
 *
 * 安全前提（脚本会逐条校验，全部满足才动）：
 *   1. 用 Y.Doc 解码快照，取 Y.Text('content') 的正文；
 *   2. 该正文与**该页某个历史版本逐字节相同**（信息都在版本链里，删了不丢东西）；
 *   3. 且 ≠ 最新版本正文（否则快照就是最新的，没必要动）；
 *   4. 页面存在、未删除、非结构化类型（doc/md）；
 *   5. 快照 updated_at 超过 24 小时（离线跑 + 时间兜底：确保没有活着的客户端
 *      会带着这个快照重连）。collab 且 rev=0 的页面**不动**（快照可能是唯一内容载体）。
 *
 * 用法：
 *   npx tsx apps/iwiki-api/scripts/fix-stale-yjs-docs.mjs            # dry-run（默认）
 *   npx tsx apps/iwiki-api/scripts/fix-stale-yjs-docs.mjs --apply    # 真正删除
 * 环境变量 IWIKI_DATA_DIR 指定数据库目录（默认取服务端同一套解析逻辑）。
 */
import { createRequire } from 'node:module';

process.env.IWIKI_DATA_DIR ||= process.argv.includes('--db')
  ? process.argv[process.argv.indexOf('--db') + 1]
  : process.env.IWIKI_DATA_DIR;

const APPLY = process.argv.includes('--apply');
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

const { db } = await import('../src/db/init.js');
const { loadRevisionText, getLatestRevNo } = await import('../src/services/collab/revision-loader.js');
const Y = await import('yjs');

const norm = (s) => String(s ?? '').replace(/\s+$/gm, '').trim();

// 不依赖 base_rev_no 列：迁移可能还没跑（本脚本也允许在升级前的库上 dry-run）
const rows = db
  .prepare('SELECT page_id, ydoc_state, updated_at FROM yjs_docs')
  .all();

const plan = [];
const skipped = [];

for (const row of rows) {
  const page = db
    .prepare('SELECT title, content, page_type, collab_mode, deleted_at FROM pages WHERE id = ?')
    .get(row.page_id);
  if (!page || page.deleted_at) {
    skipped.push(`${row.page_id}  页面不存在/已删除（留给 ON DELETE CASCADE 或人工处理）`);
    continue;
  }
  const type = page.page_type ?? 'doc';
  if (type !== 'doc' && type !== 'md') {
    skipped.push(`${row.page_id}  结构化页面（${type}），不做文本对账`);
    continue;
  }
  let text;
  try {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, new Uint8Array(row.ydoc_state));
    text = norm(doc.getText('content').toString());
    doc.destroy();
  } catch (e) {
    skipped.push(`${row.page_id}  快照解码失败：${e instanceof Error ? e.message : e}`);
    continue;
  }

  const latest = getLatestRevNo(row.page_id);
  if (latest <= 0) {
    skipped.push(`${row.page_id}  版本链为空（rev=0）${page.collab_mode === 'collab' ? '，协同页快照可能是唯一内容载体' : ''}`);
    continue;
  }
  let latestText = '';
  try {
    latestText = norm(loadRevisionText(row.page_id, latest));
  } catch (e) {
    skipped.push(`${row.page_id}  最新版本读不出来：${e instanceof Error ? e.message : e}`);
    continue;
  }
  if (text === latestText) {
    skipped.push(`${row.page_id}  快照就是最新版本（rev${latest}），无需处理`);
    continue;
  }
  // 快照是否等于某个历史版本？
  let matchRev = 0;
  for (let r = latest - 1; r >= Math.max(1, latest - 40); r--) {
    try {
      if (norm(loadRevisionText(row.page_id, r)) === text) {
        matchRev = r;
        break;
      }
    } catch {
      /* 该版本不可读，跳过 */
    }
  }
  if (!matchRev) {
    skipped.push(`${row.page_id}  快照与任何历史版本都不相同（可能含未落盘的独有内容）——不动`);
    continue;
  }
  if (Date.now() - Number(row.updated_at) < MAX_AGE_MS) {
    skipped.push(`${row.page_id}  快照 24 小时内更新过（可能有活跃客户端）——不动`);
    continue;
  }
  plan.push({ pageId: row.page_id, matchRev, latest, title: page.title, collabMode: page.collab_mode });
}

console.log(`${APPLY ? '【APPLY】' : '【DRY-RUN】'} 候选 ${plan.length} 条，跳过 ${skipped.length} 条\n`);
for (const item of plan) {
  console.log(`  将删除  ${item.pageId}  《${item.title}》  mode=${item.collabMode}  快照=rev${item.matchRev}（落后最新 rev${item.latest} 共 ${item.latest - item.matchRev} 版）`);
}
if (skipped.length) {
  console.log('\n跳过明细：');
  for (const s of skipped) console.log(`  - ${s}`);
}
if (APPLY && plan.length) {
  const del = db.prepare('DELETE FROM yjs_docs WHERE page_id = ?');
  const tx = db.transaction(() => {
    for (const item of plan) del.run(item.pageId);
  });
  tx();
  console.log(`\n已删除 ${plan.length} 行 yjs_docs（内容仍在版本链里，可通过历史版本恢复）。`);
} else if (!APPLY) {
  console.log('\n（dry-run 未做任何写入；确认无误后加 --apply 执行）');
}

/**
 * 演练：协同房间「陈旧快照」不会再回退版本链（线上事故回归测试）。
 *
 * 用法（先对**生产库副本**起一个 API，绝不要指向生产库）：
 *   cp /root/SSE_Market/iWiki/api/data/iwiki.db /tmp/prod-copy/
 *   IWIKI_DATA_DIR=/tmp/prod-copy IWIKI_UPLOAD_DIR=/tmp/prod-copy-uploads PORT=3022 \
 *     npx tsx apps/iwiki-api/src/index.ts &
 *   IWIKI_DATA_DIR=/tmp/prod-copy API=http://127.0.0.1:3022 TOKEN=user-oauth-561 \
 *     npx tsx apps/iwiki-api/scripts/rehearse-collab-overwrite.mts
 *
 * 场景：
 *   S1 陈旧快照 + 只连一次就断开 → 不产生任何新版本（旧代码会写出「rev2 的旧正文」）
 *   S2 陈旧快照 + 输入内容后断开 → 恰好 +1 版本，且 = 链上最新正文 + 新输入（不含旧快照内容）
 *   S3 有人在线时 REST 发布 → 在线端收敛到新正文；房间快照 base_rev_no 跟着走
 */
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import WebSocket from 'ws';

const API = process.env.API ?? 'http://127.0.0.1:3022';
const TOKEN = process.env.TOKEN ?? 'user-oauth-561';
const WS_BASE = API.replace(/^http/, 'ws');
const SPACE_ID = process.env.SPACE_ID ?? '';

process.env.IWIKI_DATA_DIR ??= process.env.IWIKI_DATA_DIR;
const { db } = await import('../src/db/init.js');
const { appendRevision } = await import('../src/services/collab/revision-writer.js');
const { getLatestRevNo, loadRevisionText } = await import('../src/services/collab/revision-loader.js');

const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

async function rest(path: string, init: RequestInit = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}`, ...(init.headers ?? {}) },
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

/** 建一页 collab 测试页，并用权威路径追加版本 v1..v5（内容各不相同） */
async function makePage(tag: string): Promise<{ pageId: string; versions: string[] }> {
  const spaceId = SPACE_ID || (await rest('/api/spaces')).data.spaces instanceof Array
    ? SPACE_ID
    : SPACE_ID;
  const spaces = (await rest('/api/spaces')).data.spaces as { id: string; name: string; isPersonal?: boolean }[] | undefined;
  const targetSpace = spaceId || spaces?.find((s) => s.isPersonal)?.id || spaces?.[0]?.id;
  if (!targetSpace) throw new Error('找不到可用空间（用 SPACE_ID 指定）');
  const created = await rest('/api/pages', {
    method: 'POST',
    body: JSON.stringify({ spaceId: targetSpace, title: `演练-协同回退-${tag}-${Date.now()}`, content: `v1 ${tag}` }),
  });
  const pageId = (created.data.page as { id: string }).id;
  db.prepare("UPDATE pages SET collab_mode='collab' WHERE id=?").run(pageId);
  // 每版正文互不相同（不累加）：这样「旧快照独有的段落」才能被断言检出
  const body = (i: number) => `第 ${i} 版正文（${tag}）：unique-${tag}-v${i} 这一段只会出现在第 ${i} 版里`;
  const versions = [body(1)];
  for (let i = 2; i <= 5; i += 1) {
    appendRevision(pageId, TOKEN, body(i));
    versions.push(body(i));
  }
  return { pageId, versions };
}

/** 把 yjs_docs 播成「旧版本的正文」快照（模拟线上事故现场） */
function plantStaleSnapshot(pageId: string, text: string) {
  const doc = new Y.Doc();
  doc.getText('content').insert(0, text);
  db.prepare(
    `INSERT INTO yjs_docs (page_id, ydoc_state, updated_at, base_rev_no) VALUES (?, ?, ?, NULL)
     ON CONFLICT(page_id) DO UPDATE SET ydoc_state=excluded.ydoc_state, updated_at=excluded.updated_at, base_rev_no=NULL`
  ).run(pageId, Buffer.from(Y.encodeStateAsUpdate(doc)), Date.now() - 3600_000);
}

async function connect(pageId: string, opts: { type?: string } = {}) {
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(`${WS_BASE}/ws/collab`, pageId, doc, {
    WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    params: { token: TOKEN },
    connect: true,
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS 同步超时')), 15000);
    provider.on('sync', () => { clearTimeout(timer); resolve(); });
  });
  return { doc, provider };
}

const snapshotText = (pageId: string): string => {
  const row = db.prepare('SELECT ydoc_state FROM yjs_docs WHERE page_id = ?').get(pageId) as { ydoc_state: Buffer };
  const d = new Y.Doc();
  Y.applyUpdate(d, new Uint8Array(row.ydoc_state));
  return d.getText('content').toString();
};
const snapshotBase = (pageId: string): number | null => {
  const row = db.prepare('SELECT base_rev_no FROM yjs_docs WHERE page_id = ?').get(pageId) as { base_rev_no: number | null } | undefined;
  return row?.base_rev_no ?? null;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 轮询等待条件成立（落盘是「去抖 + 写队列」的异步链路，固定 sleep 容易假失败） */
async function waitFor(fn: () => boolean, timeoutMs = 8000, stepMs = 400): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return true;
    await sleep(stepMs);
  }
  return fn();
}

/* ---------------- S1：陈旧快照 + 只连一次就断开 ---------------- */
{
  const { pageId, versions } = await makePage('S1');
  plantStaleSnapshot(pageId, versions[1]!); // 快照 = 第 2 版（落后 3 个版本）
  const before = getLatestRevNo(pageId);
  const { doc, provider } = await connect(pageId);
  await sleep(2500); // 等建房对账后的快照落盘
  const clientText = doc.getText('content').toString();
  check(
    'S1 连接后客户端拿到的就是链上最新正文（不复活旧快照）',
    clientText.includes('第 5 版正文') && !clientText.includes('第 2 版正文'),
    clientText.slice(0, 60)
  );
  const snapshotOk = await waitFor(() => snapshotText(pageId).includes('第 5 版正文'));
  check('S1 房间快照已收敛为链上最新', snapshotOk, snapshotText(pageId).slice(0, 60));
  await provider.disconnect();
  provider.destroy();
  await sleep(3500); // 等去抖落盘（SAVE_DEBOUNCE_MS=2000）
  const after = getLatestRevNo(pageId);
  check('S1 只连一次就断开：没有产生新版本（旧代码会写出旧正文）', after === before, `rev ${before} → ${after}`);
  check('S1 快照 base_rev_no 已对齐最新版本', snapshotBase(pageId) === before, `base=${snapshotBase(pageId)} latest=${before}`);
}

/* ---------------- S2：陈旧快照 + 输入后断开 ---------------- */
{
  const { pageId, versions } = await makePage('S2');
  plantStaleSnapshot(pageId, versions[1]!);
  const before = getLatestRevNo(pageId);
  const { doc, provider } = await connect(pageId);
  // 等房间完成收敛（快照文本应已变成 v5 那一版）
  await sleep(1500);
  doc.getText('content').insert(doc.getText('content').length, '\n\n【在线新增的一段】');
  await sleep(3000);
  await provider.disconnect();
  provider.destroy();
  await sleep(3500);
  const after = getLatestRevNo(pageId);
  const latest = loadRevisionText(pageId, after);
  check('S2 输入后恰好 +1 个版本', after === before + 1, `rev ${before} → ${after}`);
  check('S2 新版本保留了链上最新内容', latest.includes('第 5 版正文'), latest.slice(0, 60));
  check('S2 新版本包含在线新增内容', latest.includes('【在线新增的一段】'), '');
  check('S2 新版本不含旧快照独有内容', !latest.includes('第 2 版正文'), latest.slice(0, 60));
}

/* ---------------- S3：在线时 REST 发布 → 在线端收敛 ---------------- */
{
  const { pageId, versions } = await makePage('S3');
  const { doc, provider } = await connect(pageId);
  await sleep(1200);
  // 走真实 REST 发布路径（三路合并 + 桥接同步房间），不要直接 appendRevision
  const published = `${versions[4]}\n\n【REST 发布的新内容】`;
  const saved = await rest(`/api/wiki/page/${pageId}/save`, {
    method: 'POST',
    body: JSON.stringify({ baseRevNo: getLatestRevNo(pageId), draftContent: published }),
  });
  check('S3 REST 发布成功', saved.status === 200, `status=${saved.status}`);
  await sleep(1500);
  check('S3 在线端收到外部发布的新正文', doc.getText('content').toString().includes('【REST 发布的新内容】'), '');
  await provider.disconnect();
  provider.destroy();
  await sleep(3500);
  const latestRev = getLatestRevNo(pageId);
  check('S3 断开后没有把房间内容写回成新版本（内容已一致）', latestRev === 6, `latest=${latestRev}`);
  check('S3 版本链上就是发布的那一版', loadRevisionText(pageId, latestRev).includes('【REST 发布的新内容】'), '');
  check('S3 房间快照与最新版本一致', snapshotText(pageId).includes('【REST 发布的新内容】'), '');
}

console.log('\n==== SUMMARY ====');
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}`);
console.log(`失败 ${results.filter((r) => !r.ok).length}/${results.length}`);
process.exit(results.some((r) => !r.ok) ? 1 : 0);

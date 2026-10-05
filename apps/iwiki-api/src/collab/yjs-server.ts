import { assertManagedPageMutation } from '../services/course-resources/managed-page-policy.js';
/**
 * 实时协同编辑（Yjs over WebSocket）
 *
 * 协议：y-websocket 的 sync/awareness 二进制协议，挂载在 /ws/collab/:pageId。
 * 认证：复用 REST 的 resolveUser（Bearer token = 用户 ID 或 iwk_ API Token），
 *       前端通过 ?token= 传入。
 * 持久化：每个文档一个 Y.Doc 房间；更新去抖后写入 SQLite yjs_docs，
 *         并将正文快照写回 pages.content / wiki_revision，保证阅读页与版本历史一致。
 *
 * 设计取舍：
 * - Yjs 的 CRDT 合并天然无冲突，替代「保存时三路合并」的实时场景；
 *   原三路合并（POST /api/wiki/page/:pageId/save）保留为离线/falback 路径，不受影响。
 * - 单个 Node 进程内内存房间 + SQLite 落盘，无需额外服务（与项目 SQLite-only 约束一致）。
 */
import type { IncomingMessage, Server as HttpServer } from 'http';
import type { Duplex } from 'stream';
import { WebSocketServer, WebSocket } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { db } from '../db/init.js';
import { resolveUser } from '../middleware/auth.js';
import { addPageEditor, canEditPage, canViewPage, getGrantedPageIds, getSpaceRow, mapPage, mapSpace } from '../services/permission.js';
import { enqueueWrite } from '../services/collab/write-queue.js';
import { appendRevision } from '../services/collab/revision-writer.js';
import { getLatestPageText, getLatestRevNo, loadRevisionText } from '../services/collab/revision-loader.js';
import { threeWayMerge } from '../services/collab/merge-service.js';
import { normalizeMarkdownContent } from '../services/markdown-normalize.js';
import { broadcastPageMetaChange } from '../websocket-server-new.js';
import { replaceDocText, ROOM_SERVER_ORIGIN } from './room-text.js';
import { registerCollabRoomHook, type ExternalWriteReason } from './room-bridge.js';

/** y-websocket 消息类型 */
const messageSync = 0;
const messageAwareness = 1;
const messageQueryAwareness = 3;

const COLLAB_PATH_PREFIX = '/ws/collab/';
/** 编辑停止后多久落盘（毫秒） */
const SAVE_DEBOUNCE_MS = 2000;

type CollabUser = { id: string; name: string };
type CollabRole = 'editor' | 'viewer';

/**
 * 连接角色：可编辑 → editor（完整协同）；仅可查看 → viewer（只读在线状态）。
 * viewer 不参与共享 Y.Doc 的写入（见 handleMessage 里的隔离 doc），
 * 只广播/接收 awareness —— 用于「谁在线看文档 / 谁在线编辑」的实时状态。
 *
 * 普通文档（collab_mode='normal'）**不开 editor 协同**：这类文档的编辑走
 * 「编辑页 + REST 三路合并」，协同房间只会带来第二条真相来源（线上事故根因）。
 * 只保留 viewer（在线状态），不建共享房间。
 */
function resolveCollabRole(pageId: string, user: { id: string; role?: string }): CollabRole | null {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) return null;
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) return null;
  const space = mapSpace(spaceRow);
  if (canEditPage(page, space, user.id, user.role)) {
    assertManagedPageMutation(pageId,'collab');
    // 普通文档降级为 viewer：正文编辑走 REST（三路合并），协同只保留在线状态。
    // 老版本前端仍可能带着 collab 编辑器连上来，这里把它挡在「只读在线」一档。
    return page.collabMode === 'normal' ? 'viewer' : 'editor';
  }
  if (canViewPage(page, space, user.id, getGrantedPageIds(user.id))) return 'viewer';
  return null;
}

/** 与 REST 保存一致的编辑权限校验（文档存在 + 空间可见 + 可编辑） */
interface CollabRoom {
  pageId: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  /** 连接 → 该连接所控制的 awareness clientId 集合 */
  conns: Map<WebSocket, Set<number>>;
  /** 连接 → 角色（editor=可写，viewer=只读 presence） */
  connRoles: Map<WebSocket, CollabRole>;
  lastEditorUid: string;
  saveTimer: ReturnType<typeof setTimeout> | null;
  discarded: boolean;
  /** 当前房间正文对应的版本号（版本链是唯一权威，落盘前必须与它对账） */
  baseRevNo: number | null;
  /** Y 状态与 yjs_docs 行不一致（任何来源的 doc update 都会置位） */
  snapshotDirty: boolean;
  /**
   * 自上次落盘以来是否有「客户端来源」的编辑。
   * 只由 doc update 的 origin 是 WebSocket 判定——绝不能用「房间正文 ≠ 版本链」
   * 当证据：陈旧快照恰恰长得就是那样（把它当本地编辑就会重演静默回退事故）。
   */
  hasLocalEdits: boolean;
  /** 最后一个连接断开后的空闲销毁定时器（短暂重连仍复用同一房间） */
  idleTimer: ReturnType<typeof setTimeout> | null;
}

const rooms = new Map<string, CollabRoom>();

export function hasActiveCollabRoom(pageId: string): boolean {
  return rooms.has(pageId);
}

/**
 * 在线状态（供 REST GET /pages/:pageId/presence 与成员面板使用）：
 * 读当前房间 awareness 里的用户状态：state === 'editing' 表示光标在编辑区（正在编辑），
 * 其余（含缺省）一律视为 viewing（正在查看，在线的人含编辑者）。
 */
export function getRoomPresence(pageId: string): {
  id: string;
  name: string;
  role: CollabRole;
  state: 'editing' | 'viewing';
  color?: string;
  avatarUrl?: string;
  clientId: number;
}[] {
  const room = rooms.get(pageId);
  if (!room) return [];
  const out: {
    id: string;
    name: string;
    role: CollabRole;
    state: 'editing' | 'viewing';
    color?: string;
    avatarUrl?: string;
    clientId: number;
  }[] = [];
  room.awareness.getStates().forEach((raw, clientId) => {
    const state = raw as {
      user?: { id?: string; name?: string; color?: string; avatarUrl?: string; role?: string; state?: string };
    };
    if (!state.user?.id) return;
    out.push({
      id: state.user.id,
      name: state.user.name || '匿名用户',
      role: state.user.role === 'viewer' ? 'viewer' : 'editor',
      state: state.user.state === 'editing' ? 'editing' : 'viewing',
      color: state.user.color,
      avatarUrl: state.user.avatarUrl,
      clientId,
    });
  });
  return out;
}

/** Drop deleted documents without flushing stale editor state. */
export function discardCollabRoom(pageId: string): void {
  const room = rooms.get(pageId);
  if (!room) return;
  rooms.delete(pageId);
  room.discarded = true;
  if (room.saveTimer) clearTimeout(room.saveTimer);
  room.saveTimer = null;
  const connections = [...room.conns.keys()];
  room.conns.clear();
  for (const conn of connections) conn.close(1008, 'Document unavailable');
  room.awareness.destroy();
  room.doc.destroy();
}

function isPageActive(pageId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM pages WHERE id = ? AND deleted_at IS NULL').get(pageId));
}

function loadState(pageId: string): { state: Uint8Array; baseRevNo: number | null } | null {
  const row = db.prepare('SELECT ydoc_state, base_rev_no FROM yjs_docs WHERE page_id = ?').get(pageId) as
    | { ydoc_state: Buffer; base_rev_no: number | null }
    | undefined;
  if (!row?.ydoc_state) return null;
  return { state: new Uint8Array(row.ydoc_state), baseRevNo: row.base_rev_no ?? null };
}

/** 读某版本正文；读不出来（增量被清理等）返回 null，调用方按「链不可用」保守处理 */
function safeRevisionText(pageId: string, revNo: number): string | null {
  if (!Number.isSafeInteger(revNo) || revNo <= 0) return null;
  try {
    return loadRevisionText(pageId, revNo);
  } catch {
    return null;
  }
}

export type RoomSeedDecision =
  | { action: 'trust-snapshot'; baseRevNo: number; latestText: string }
  | { action: 'replace-with-chain'; baseRevNo: number; latestText: string }
  | { action: 'seed-from-chain'; baseRevNo: number; latestText: string }
  | { action: 'refuse'; baseRevNo: null; latestText: null };

/**
 * 建房前对账（纯函数，便于单测）：决定用「快照」还是「版本链最新正文」。
 * 规则：版本链是唯一权威——快照标记的版本就是最新、或正文本来就一致 → 信任快照；
 * 否则一律以链上正文为准（就地替换，绝不让陈旧快照反向覆盖）。
 */
export function decideRoomSeed(input: {
  storedBaseRevNo: number | null;
  snapshotText: string;
  hasSnapshot: boolean;
  latestRevNo: number;
  latestText: string | null;
}): RoomSeedDecision {
  if (input.latestText === null) return { action: 'refuse', baseRevNo: null, latestText: null };
  if (!input.hasSnapshot) {
    return { action: 'seed-from-chain', baseRevNo: input.latestRevNo, latestText: input.latestText };
  }
  const same =
    normalizeMarkdownContent(input.snapshotText) === normalizeMarkdownContent(input.latestText);
  // 旧行 base 可能为 null：靠正文比对兜底
  if (input.storedBaseRevNo === input.latestRevNo || same) {
    return { action: 'trust-snapshot', baseRevNo: input.latestRevNo, latestText: input.latestText };
  }
  return { action: 'replace-with-chain', baseRevNo: input.latestRevNo, latestText: input.latestText };
}

/** 读库后调用 decideRoomSeed（保留这一层是为了把 DB 读取与判定分开） */
function revisionForRoomSeed(
  pageId: string,
  stored: { state: Uint8Array; baseRevNo: number | null } | null,
  doc: Y.Doc
): RoomSeedDecision {
  const latest = getLatestRevNo(pageId);
  // 版本链为空（rev=0）：以 pages.content 为准，语义同 getLatestPageText
  const latestText = latest > 0 ? safeRevisionText(pageId, latest) : safeText(getLatestPageText, pageId);
  return decideRoomSeed({
    storedBaseRevNo: stored?.baseRevNo ?? null,
    snapshotText: stored ? doc.getText('content').toString() : '',
    hasSnapshot: Boolean(stored),
    latestRevNo: latest,
    latestText,
  });
}

function safeText(fn: (pageId: string) => string, pageId: string): string | null {
  try {
    return fn(pageId);
  } catch {
    return null;
  }
}

/** 结构化页面（表格/PPT/简历/画布/流程图）的正文是 XmlFragment，版本链只有 Markdown 投影，不做文本对账 */
function isStructuredPageType(pageId: string): boolean {
  const row = db.prepare('SELECT page_type FROM pages WHERE id = ?').get(pageId) as
    | { page_type: string | null }
    | undefined;
  const type = row?.page_type ?? 'doc';
  return type !== 'doc' && type !== 'md';
}

/** 快照落盘：Y.Doc 状态 + base_rev_no 在同一个事务里提交（崩溃也不会出现「快照指向不存在的版本」） */
function writeSnapshot(room: CollabRoom, revNo: number | null): void {
  const update = Y.encodeStateAsUpdate(room.doc);
  db.prepare(
    `INSERT INTO yjs_docs (page_id, ydoc_state, updated_at, base_rev_no)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(page_id) DO UPDATE SET
       ydoc_state = excluded.ydoc_state, updated_at = excluded.updated_at, base_rev_no = excluded.base_rev_no`
  ).run(room.pageId, Buffer.from(update), Date.now(), revNo);
  room.baseRevNo = revNo;
  room.snapshotDirty = false;
}

/**
 * 房间正文与版本链对账（落盘前调用，必须在 enqueueWrite 队列内、执行时重读链）。
 * 返回新的 baseRevNo；返回 null 表示「本次什么都不写」（保守放弃）。
 *
 * 取舍：**保留在线编辑者未落盘的输入**。把链上最新正文强推回房间会删掉编辑者
 * 眼前正在敲、且从未进过版本链的字（不可恢复的真丢失），比「版本链暂时落后」危险得多；
 * 冲突时选择不写、只告警，编辑者继续编辑或离开后会自动收敛。
 */
function reconcileRoomWithChain(room: CollabRoom, latest: number): number | null {
  const latestText = latest > 0 ? safeRevisionText(room.pageId, latest) : safeText(getLatestPageText, room.pageId);
  if (latestText === null) {
    console.warn(`[collab] 房间对账放弃：链上正文读不出来 pageId=${room.pageId} latest=${latest}`);
    return null;
  }
  const roomText = room.doc.getText('content').toString();
  if (normalizeMarkdownContent(roomText) === normalizeMarkdownContent(latestText)) return latest;

  const hasLiveEditor = [...room.connRoles.values()].some((role) => role === 'editor');
  if (!hasLiveEditor) {
    // 无人在线：以版本链为准直接收敛（房间内容若真有独有编辑，只可能来自未被落盘的窗口，此时以链为准）
    replaceDocText(room.doc, latestText, ROOM_SERVER_ORIGIN);
    console.warn(
      `[collab] 房间落后于版本链，已按链上 rev${latest} 收敛 pageId=${room.pageId}（原 base=${room.baseRevNo ?? 'null'}）`
    );
    return latest;
  }

  const baseText = room.baseRevNo ? safeRevisionText(room.pageId, room.baseRevNo) : null;
  if (baseText === null) {
    console.warn(
      `[collab] 房间对账放弃（基线版本读不出来，保留在线编辑）pageId=${room.pageId} base=${room.baseRevNo ?? 'null'} latest=${latest}`
    );
    return null;
  }
  const merge = threeWayMerge(baseText, roomText, latestText);
  if (!merge.hasConflict) {
    replaceDocText(room.doc, merge.mergedText, ROOM_SERVER_ORIGIN);
    const { newRevNo } = appendRevision(room.pageId, room.lastEditorUid || 'system', normalizeMarkdownContent(merge.mergedText));
    console.warn(
      `[collab] 房间落后于版本链，已三路合并并写入 rev${newRevNo} pageId=${room.pageId}（base=${room.baseRevNo} latest=${latest}）`
    );
    return newRevNo;
  }
  console.warn(
    `[collab] 房间与版本链冲突未自动解决（保留在线编辑，未写版本）pageId=${room.pageId} base=${room.baseRevNo} latest=${latest}`
  );
  return null;
}

/** 房间正文 → 版本链落盘（版本历史与阅读页保持一致） */
function persistRoom(room: CollabRoom): void {
  if (!isPageActive(room.pageId)) return;
  assertManagedPageMutation(room.pageId,'collab');
  const normalized = normalizeMarkdownContent(room.doc.getText('content').toString());
  const page = db.prepare('SELECT content, collab_mode FROM pages WHERE id = ?').get(room.pageId) as
    | { content: string; collab_mode: string }
    | undefined;
  if (!page) return;
  const prev = page.content ?? '';

  /*
   * 数据安全闸：正文原本非空、本次同步却变空 → 极可能是「空播种/同步失败」清空了内容。
   * 拒绝落盘（快照也不写，避免 Y 空而 pages.content 非空、两边永远分叉）并告警。
   */
  if (prev.trim() && !normalized.trim()) {
    console.warn(
      `[collab] 已拦截一次「非空→空」的自动落盘：pageId=${room.pageId}（保留原正文，避免内容被异常清空）`
    );
    return;
  }

  const editorUid = room.lastEditorUid || 'system';
  const isNormal = page.collab_mode === 'normal';
  void enqueueWrite(() => {
    if (room.discarded || !isPageActive(room.pageId)) return;
    try {
      assertManagedPageMutation(room.pageId,'collab');
      const latest = getLatestRevNo(room.pageId);
      let revNo: number | null = room.baseRevNo;
      if (room.baseRevNo !== latest) {
        // 版本链在我们不知情时前进过（外部发布 / 回档 / AI 编辑）→ 先对账再决定写不写
        revNo = reconcileRoomWithChain(room, latest);
        if (revNo === null) return; // 保守放弃：房间与链都不动，下次 persist 再试
      } else if (!isNormal && room.hasLocalEdits) {
        // 常规路径：normal 页面永不写版本（正文编辑走 REST 三路合并）
        const { newRevNo } = appendRevision(room.pageId, editorUid, normalized);
        revNo = newRevNo;
        if (editorUid !== 'system') {
          // 协同编辑不走 REST 保存：把实际编辑者记入 page_editors，成员面板「可编辑」才看得到他
          addPageEditor(room.pageId, editorUid);
          broadcastPageMetaChange(room.pageId);
        }
      }
      db.transaction(() => {
        writeSnapshot(room, revNo);
      })();
      room.hasLocalEdits = false;
    } catch (e) {
      console.warn('[collab] 快照/版本落盘失败:', e instanceof Error ? e.message : e);
    }
  });
}

function schedulePersist(room: CollabRoom): void {
  if (room.saveTimer) clearTimeout(room.saveTimer);
  room.saveTimer = setTimeout(() => {
    room.saveTimer = null;
    try {
      persistRoom(room);
    } catch (e) {
      console.warn('[collab] 持久化失败:', e instanceof Error ? e.message : e);
    }
  }, SAVE_DEBOUNCE_MS);
}

function send(conn: WebSocket, message: Uint8Array): void {
  if (conn.readyState !== WebSocket.OPEN) return;
  try {
    conn.send(message);
  } catch (e) {
    console.warn('[collab] 发送失败:', e instanceof Error ? e.message : e);
  }
}

/**
 * 建房间：**版本链是唯一权威**，yjs_docs 只是会话快照。
 *
 * - 旧快照先 `applyUpdate` 恢复（保留 delete set，重连的陈旧客户端不会复活旧内容），
 *   再按版本链对账：落后就在**同一 Y.Doc 上就地替换**为最新正文；
 * - 没有快照时用最新版本正文播种；
 * - **绝不空播种**：版本链读不出来（增量被清理等）时拒绝建房（返回 null），
 *   否则用户敲一个字就会把整篇文档写成一个词。
 */
function createRoom(pageId: string, user: CollabUser): CollabRoom | null {
  const doc = new Y.Doc();
  const stored = loadState(pageId);
  if (stored) Y.applyUpdate(doc, stored.state);

  const plan = revisionForRoomSeed(pageId, stored, doc);
  if (plan.action === 'refuse' || plan.latestText === null) {
    console.warn(`[collab] 拒绝建房（版本链正文读不出来）pageId=${pageId}`);
    doc.destroy();
    return null;
  }
  if (!isStructuredPageType(pageId)) {
    if (plan.action === 'seed-from-chain') {
      doc.transact(() => doc.getText('content').insert(0, plan.latestText!), ROOM_SERVER_ORIGIN);
    } else if (plan.action === 'replace-with-chain') {
      // 快照落后于版本链（外部发布 / 回档 / AI 编辑过）：就地收敛，房间不能反向覆盖
      const changed = replaceDocText(doc, plan.latestText, ROOM_SERVER_ORIGIN);
      if (changed) {
        console.warn(
          `[collab] 房间快照落后于版本链，已按链上 rev${plan.baseRevNo} 收敛 pageId=${pageId}（旧 base=${stored?.baseRevNo ?? 'null'}）`
        );
      }
    }
  }

  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null);

  const room: CollabRoom = {
    pageId,
    doc,
    awareness,
    conns: new Map(),
    connRoles: new Map(),
    lastEditorUid: user.id || 'system',
    saveTimer: null,
    discarded: false,
    baseRevNo: plan.baseRevNo,
    // 播种/收敛已经改过 doc：快照需要更新，但那不是「本地编辑」
    snapshotDirty: stored === null || plan.action === 'replace-with-chain' || plan.action === 'seed-from-chain',
    hasLocalEdits: false,
    idleTimer: null,
  };

  // 文档更新 → 广播给所有连接 + 去抖落盘
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    // 只有客户端连接发来的更新才算「本地编辑」；服务端收敛（ROOM_SERVER_ORIGIN）不算
    if (origin instanceof WebSocket && room.conns.has(origin)) room.hasLocalEdits = true;
    room.snapshotDirty = true;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageSync);
    syncProtocol.writeUpdate(encoder, update);
    const message = encoding.toUint8Array(encoder);
    room.conns.forEach((_ids, conn) => send(conn, message));
    schedulePersist(room);
  });

  // 感知（光标/在线状态）更新 → 广播
  awareness.on(
    'update',
    (
      { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
      origin: unknown
    ) => {
      if (origin instanceof WebSocket && room.conns.has(origin)) {
        const controlled = room.conns.get(origin)!;
        added.forEach((id) => controlled.add(id));
        removed.forEach((id) => controlled.delete(id));
      }
      const changed = added.concat(updated, removed);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, messageAwareness);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(awareness, changed)
      );
      const buff = encoding.toUint8Array(encoder);
      room.conns.forEach((_ids, conn) => {
        // 不回传给发起连接：y-websocket 收到远端 awareness 会再次广播
        // （_awarenessUpdateHandler 不区分来源），回传会与「同页双连接
        // （编辑协同 + 在线状态）」叠加成 awareness 回声风暴（每秒数百条），
        // 光标状态反复抖动，远端光标因此停滞在旧行。参考 y-websocket 官方
        // 服务端同样对发起者豁免。
        if (origin instanceof WebSocket && conn === origin) return;
        send(conn, buff);
      });
    }
  );

  rooms.set(pageId, room);
  /*
   * 播种/收敛发生在 update 监听注册之前，不会自动触发落盘：这里补一次，
   * 让 yjs_docs 快照（含 base_rev_no）马上与版本链一致——否则要等到下次编辑
   * 或断开才刷新，中间进程重启就又把陈旧快照读回来了（虽然会被再次对账拦住）。
   */
  if (room.snapshotDirty) schedulePersist(room);
  return room;
}

function getRoom(pageId: string, user: CollabUser): CollabRoom | null {
  const existing = rooms.get(pageId);
  if (existing) {
    if (user.id) existing.lastEditorUid = user.id;
    if (existing.idleTimer) {
      clearTimeout(existing.idleTimer);
      existing.idleTimer = null;
    }
    return existing;
  }
  return createRoom(pageId, user);
}

function handleMessage(
  conn: WebSocket,
  room: CollabRoom,
  /** 每条消息实时解析传入（调用方 resolveCollabRole），权限撤销即时生效 */
  role: CollabRole,
  message: Uint8Array
): void {
  const encoder = encoding.createEncoder();
  const decoder = decoding.createDecoder(message);
  const messageType = decoding.readVarUint(decoder);

  // viewer 只读在线状态：只处理 awareness，绝不处理 sync（不下载正文、不能写共享 doc）。
  // 这样 viewer 连接零内容流量，且任何伪造的 sync 写入都被直接丢弃。
  if (role === 'viewer') {
    switch (messageType) {
      case messageQueryAwareness: {
        encoding.writeVarUint(encoder, messageAwareness);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(
            room.awareness,
            Array.from(room.awareness.getStates().keys())
          )
        );
        send(conn, encoding.toUint8Array(encoder));
        break;
      }
      case messageAwareness: {
        awarenessProtocol.applyAwarenessUpdate(
          room.awareness,
          decoding.readVarUint8Array(decoder),
          conn
        );
        break;
      }
      default:
        break;
    }
    return;
  }

  switch (messageType) {
    case messageSync: {
      encoding.writeVarUint(encoder, messageSync);
      // 注意：客户端对 SyncStep1 总会回一个 SyncStep2（哪怕内容为空）。
      // 这里绝不能在收到 SyncStep2 后再回发 SyncStep1「再对齐一次」——
      // 那会形成 步1→步2→步1 的无限乒乓（实测每秒数百条消息），
      // 协同通道被占满，远端光标/在线状态更新被饿死。
      // 状态对齐由连接建立时的 SyncStep1 与 doc.on('update') 的增量推送保证。
      syncProtocol.readSyncMessage(decoder, encoder, room.doc, conn);
      if (encoding.length(encoder) > 1) send(conn, encoding.toUint8Array(encoder));
      break;
    }
    case messageQueryAwareness: {
      encoding.writeVarUint(encoder, messageAwareness);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(
          room.awareness,
          Array.from(room.awareness.getStates().keys())
        )
      );
      send(conn, encoding.toUint8Array(encoder));
      break;
    }
    case messageAwareness: {
      awarenessProtocol.applyAwarenessUpdate(
        room.awareness,
        decoding.readVarUint8Array(decoder),
        conn
      );
      break;
    }
    default:
      break;
  }
}

function closeConnection(room: CollabRoom, conn: WebSocket): void {
  const controlled = room.conns.get(conn);
  if (!controlled) return;
  room.conns.delete(conn);
  room.connRoles.delete(conn);
  awarenessProtocol.removeAwarenessStates(room.awareness, Array.from(controlled), null);
  if (room.conns.size === 0) {
    if (room.saveTimer) {
      clearTimeout(room.saveTimer);
      room.saveTimer = null;
    }
    /*
     * 条件落盘：只有「快照待更新」或「有客户端来源的编辑」才写。
     * 纯「打开再关闭」什么都不写——旧实现无条件落盘，于是「陈旧快照 + 打开一次」
     * 就能写出一个旧正文版本（线上事故的直接触发方式）。
     */
    if (room.snapshotDirty || room.hasLocalEdits) {
      try {
        persistRoom(room);
      } catch (e) {
        console.warn('[collab] 退出落盘失败:', e instanceof Error ? e.message : e);
      }
    }
    /*
     * 不立即销毁：短暂断线重连（网络抖动、双连接切换）应复用同一房间，
     * 这样服务端对正文的收敛（就地替换）能作用在同一个 Y.Doc 上，
     * 陈旧客户端才不会靠自己的旧状态「复活」内容。空闲超时才真正销毁。
     */
    scheduleRoomIdleDestroy(room);
  }
}

/** 房间空闲多久后销毁（保留窗口用于短暂重连复用） */
const ROOM_IDLE_TTL_MS = 30 * 60 * 1000;

function scheduleRoomIdleDestroy(room: CollabRoom): void {
  if (room.idleTimer) clearTimeout(room.idleTimer);
  room.idleTimer = setTimeout(() => {
    room.idleTimer = null;
    if (room.conns.size > 0 || room.discarded) return;
    if (rooms.get(room.pageId) === room) rooms.delete(room.pageId);
    room.doc.destroy();
  }, ROOM_IDLE_TTL_MS);
  room.idleTimer.unref?.();
}

/**
 * 外部写入（编辑页发布 / 冲突处理 / 回档 / 阅读页剪切 / AI）提交后由 room-bridge 调用：
 * 把新正文就地推进活跃房间并广播，在线协作者立即收敛，之后房间落盘也不会写回旧内容。
 */
function applyExternalWrite(pageId: string, text: string, revNo: number, reason: ExternalWriteReason): void {
  const room = rooms.get(pageId);
  if (!room || room.discarded) return; // 没有房间：过期的 yjs_docs 由 createRoom 对账自校正
  const changed = replaceDocText(room.doc, normalizeMarkdownContent(text), ROOM_SERVER_ORIGIN);
  room.baseRevNo = revNo;
  room.hasLocalEdits = false;
  room.snapshotDirty = true;
  if (changed) {
    console.warn(`[collab] 外部写入（${reason}）已同步进房间 pageId=${pageId} rev=${revNo}`);
  }
}

registerCollabRoomHook({
  hasRoom: (pageId) => rooms.has(pageId),
  applyExternalWrite,
});

function setupConnection(conn: WebSocket, pageId: string, user: CollabUser, role: CollabRole): void {
  const room = getRoom(pageId, user);
  if (!room) {
    // 版本链正文读不出来时拒绝建房（绝不空播种）
    conn.close(1013, 'Document unavailable');
    return;
  }
  room.conns.set(conn, new Set());
  room.connRoles.set(conn, role);

  if (role === 'editor') {
    // 编辑者：发送 SyncStep1 请对方回全量状态
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageSync);
    syncProtocol.writeSyncStep1(encoder, room.doc);
    send(conn, encoding.toUint8Array(encoder));
  }

  // 已有感知状态一并下发（viewer 也只关心这个）
  const states = room.awareness.getStates();
  if (states.size > 0) {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, messageAwareness);
    encoding.writeVarUint8Array(
      enc,
      awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(states.keys()))
    );
    send(conn, encoding.toUint8Array(enc));
  }

  conn.on('message', (data: WebSocket.RawData) => {
    if (room.discarded) return;
    if (!isPageActive(pageId)) {
      discardCollabRoom(pageId);
      return;
    }
    // 权限每条消息实时重算：被移出白名单 / 文档改回 private 后，已连接会话立即降级或断开
    let freshRole: CollabRole | null;
    try {freshRole = resolveCollabRole(pageId,user);}
    catch (error) {conn.close(1008,(error as Error).message);return;}
    if (!freshRole) {
      conn.close(1008, 'Document unavailable');
      return;
    }
    room.connRoles.set(conn, freshRole);
    try {
      const raw = Array.isArray(data)
        ? Buffer.concat(data as Buffer[])
        : data instanceof ArrayBuffer
          ? Buffer.from(data)
          : Buffer.from(data as Buffer);
      if (user.id && freshRole === 'editor') room.lastEditorUid = user.id;
      handleMessage(conn, room, freshRole, new Uint8Array(raw));
    } catch (e) {
      console.warn('[collab] 处理消息失败:', e instanceof Error ? e.message : e);
    }
  });
  conn.on('close', () => closeConnection(room, conn));
  conn.on('error', () => closeConnection(room, conn));
}

/** 升级阶段拒绝：回一个最小 HTTP 响应再断开，便于排查（而非直接 RST） */
function rejectUpgrade(socket: Duplex, status = 401, message = 'Unauthorized'): void {
  try {
    socket.write(
      `HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`
    );
  } catch {
    /* ignore */
  }
  socket.destroy();
}

/**
 * 处理 HTTP Upgrade：仅接管 /ws/collab/:pageId，其余返回 false 交由其它处理器，
 * 避免与通知通道 /ws 抢占同一 socket。
 */
export function setupCollabServer(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    let url: URL;
    try {
      url = new URL(req.url || '', `http://${req.headers.host}`);
    } catch {
      return;
    }
    if (!url.pathname.startsWith(COLLAB_PATH_PREFIX)) return;

    const pageId = decodeURIComponent(url.pathname.slice(COLLAB_PATH_PREFIX.length));
    const token = url.searchParams.get('token') || '';
    const user = resolveUser(token);

    if (!user) {
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }
    // 三态：可编辑→editor（完整协同）；可查看→viewer（只读在线状态）；都否→403
    let role: CollabRole | null;
    try {role = resolveCollabRole(pageId,user);}
    catch {rejectUpgrade(socket,409,'Managed document; use course maintenance form');return;}
    if (!pageId || !role) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      setupConnection(ws, pageId, { id: user.id, name: user.name }, role);
    });
  });

  return wss;
}

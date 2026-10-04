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
import { getLatestPageText } from '../services/collab/revision-loader.js';
import { normalizeMarkdownContent } from '../services/markdown-normalize.js';
import { broadcastPageMetaChange } from '../websocket-server-new.js';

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
    return 'editor';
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

function loadState(pageId: string): Uint8Array | null {
  const row = db.prepare('SELECT ydoc_state FROM yjs_docs WHERE page_id = ?').get(pageId) as
    | { ydoc_state: Buffer }
    | undefined;
  if (!row?.ydoc_state) return null;
  return new Uint8Array(row.ydoc_state);
}

/** Y.Doc 二进制状态 + 正文快照落盘（版本历史与阅读页保持一致） */
function persistRoom(room: CollabRoom): void {
  if (!isPageActive(room.pageId)) return;
  assertManagedPageMutation(room.pageId,'collab');
  const text = room.doc.getText('content').toString();
  const normalized = normalizeMarkdownContent(text);
  const page = db.prepare('SELECT content FROM pages WHERE id = ?').get(room.pageId) as
    | { content: string }
    | undefined;
  if (!page) return;
  const prev = page.content ?? '';

  // 数据安全闸：正文原本非空、本次同步却变空 → 极可能是「空播种/同步失败」把内容清空。
  // 拒绝自动覆盖且 yjs 状态也一并不落盘（否则重载后 Y 是空、pages.content 非空，两边永远分叉），
  // 保留原正文并告警；真正的清空请走显式操作（删除/手动清空）。
  if (prev.trim() && !normalized.trim()) {
    console.warn(
      `[collab] 已拦截一次「非空→空」的自动落盘：pageId=${room.pageId}（保留原正文，避免内容被异常清空）`
    );
    return;
  }

  const update = Y.encodeStateAsUpdate(room.doc);
  const now = Date.now();
  db.prepare(
    `INSERT INTO yjs_docs (page_id, ydoc_state, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(page_id) DO UPDATE SET ydoc_state = excluded.ydoc_state, updated_at = excluded.updated_at`
  ).run(room.pageId, Buffer.from(update), now);

  // 比较前先规范化：Y 文本与入库正文同口径，避免「仅规范化差异」每次都造新版本
  if (normalized === prev) return;
  // 双向皆空不必产生新版本
  if (!normalized.trim() && !prev.trim()) return;

  const editorUid = room.lastEditorUid || 'system';
  void enqueueWrite(() => {
    if (room.discarded || !isPageActive(room.pageId)) return;
    try {
      assertManagedPageMutation(room.pageId,'collab');
      appendRevision(room.pageId, editorUid, normalized);
      // 协同编辑不走 REST 保存：把实际编辑者记入 page_editors，否则成员面板「可编辑」永远看不到他
      if (editorUid !== 'system') {
        addPageEditor(room.pageId, editorUid);
        // 编辑人变更广播：打开该文档的其他客户端重拉 meta，成员面板/「编辑人」保持实时一致
        broadcastPageMetaChange(room.pageId);
      }
    } catch (e) {
      console.warn('[collab] 快照写入版本失败:', e instanceof Error ? e.message : e);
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

function createRoom(pageId: string, user: CollabUser): CollabRoom {
  const doc = new Y.Doc();
  const state = loadState(pageId);
  if (state) {
    Y.applyUpdate(doc, state);
  } else {
    // 首次连接：用「最新版本正文」初始化 CRDT，避免空文档覆盖已有内容
    let seed = '';
    try {
      seed = getLatestPageText(pageId);
    } catch {
      seed = '';
    }
    if (seed) doc.getText('content').insert(0, seed);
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
  };

  // 文档更新 → 广播给所有连接 + 去抖落盘
  doc.on('update', (update: Uint8Array) => {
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
  return room;
}

function getRoom(pageId: string, user: CollabUser): CollabRoom {
  const existing = rooms.get(pageId);
  if (existing) {
    if (user.id) existing.lastEditorUid = user.id;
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
    // 最后一个连接断开：立即落盘
    if (room.saveTimer) {
      clearTimeout(room.saveTimer);
      room.saveTimer = null;
    }
    try {
      persistRoom(room);
    } catch (e) {
      console.warn('[collab] 退出落盘失败:', e instanceof Error ? e.message : e);
    }
    rooms.delete(room.pageId);
    room.doc.destroy();
  }
}

function setupConnection(conn: WebSocket, pageId: string, user: CollabUser, role: CollabRole): void {
  const room = getRoom(pageId, user);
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

/**
 * 实时协同编辑客户端：Yjs Doc + y-websocket Provider。
 *
 * 后端挂载于 /ws/collab/:pageId（见 apps/iwiki-api/src/collab/yjs-server.ts）。
 * 认证复用现有 WebSocket 约定：?token=<iwiki-token>。
 */
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';

export interface CollabUser {
  id: string;
  name: string;
  avatarUrl?: string;
}

export interface CollabHandle {
  pageId: string;
  doc: Y.Doc;
  text: Y.Text;
  provider: WebsocketProvider;
  destroy: () => void;
}

const COLLAB_BASE_PATH = '/ws/collab';

/** 协同光标配色（按 userId 稳定取色） */
const PEER_COLORS = [
  '#2563eb',
  '#dc2626',
  '#16a34a',
  '#d97706',
  '#7c3aed',
  '#0891b2',
  '#db2777',
  '#65a30d',
];

export function colorForUser(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i += 1) {
    hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  }
  return PEER_COLORS[hash % PEER_COLORS.length]!;
}

function collabServerUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${COLLAB_BASE_PATH}`;
}

export interface CollabPresenceUser {
  id: string;
  name: string;
  avatarUrl?: string;
  role: 'editor' | 'viewer';
  state: 'editing' | 'viewing';
}

/**
 * 建立某文档的协同会话；provider 内建断线重连与 state vector 增量同步。
 * role/state 写入 awareness，供「谁在线看 / 谁在线编辑」使用：
 * - editor + editing：正在编辑；
 * - viewer + viewing：只读浏览（只连接 awareness，不下载正文）。
 */
export function createCollab(
  pageId: string,
  user: CollabUser,
  mode: { role?: 'editor' | 'viewer'; state?: 'editing' | 'viewing' } = {}
): CollabHandle {
  const doc = new Y.Doc();
  const token = localStorage.getItem('iwiki-token') || '';
  const provider = new WebsocketProvider(collabServerUrl(), pageId, doc, {
    params: token ? { token } : {},
  });
  const text = doc.getText('content');

  provider.awareness.setLocalStateField('user', {
    id: user.id,
    name: user.name || '匿名用户',
    color: colorForUser(user.id || 'anonymous'),
    avatarUrl: user.avatarUrl,
    role: mode.role ?? 'editor',
    state: mode.state ?? 'editing',
  });

  return {
    pageId,
    doc,
    text,
    provider,
    destroy() {
      try {
        provider.awareness.setLocalState(null);
      } catch {
        /* ignore */
      }
      try {
        provider.destroy();
      } catch {
        /* ignore */
      }
      try {
        doc.destroy();
      } catch {
        /* ignore */
      }
    },
  };
}

/**
 * 实时协同编辑 composable。
 *
 * 绑定策略（关键取舍）：
 * - 不侵入两个编辑器组件内部，而是把编辑器的 modelValue（Markdown 文本）
 *   与 Yjs Y.Text 双向绑定：本地输入 → 最小 diff 写入 Y.Text；
 *   Y.Text 远端变更 → 回写 content，编辑器照旧经 modelValue 渲染。
 *   因此富文本 / Markdown 两种编辑器都天然获得实时同步。
 * - 同步回路是幂等的：content watch 以「值相等即跳过」判重（远端回写后
 *   val 恒等于 text.toString()），不再使用 nextTick 竞态标志 —— 远端写入与
 *   本地输入发生在同一拍时，本地输入不会被误跳过。
 * - 首次同步（provider 'sync'）前的本地输入排队不写空 Y.Doc（避免与服务端
 *   状态拼接），sync 时合并；服务端 Y.Text 为空则用排队值/当前正文播种。
 *   首次同步后断线期间照常写本地 Y.Doc：y-websocket 缓存更新，重连 CRDT 合并。
 * - stop() 会先把最后一拍本地改动落进 Y.Text（未同步过则由本地草稿兜底）。
 * - 用 LOCAL_ORIGIN 标记本地事务，避免「本地→Yjs→observer→本地」的回环。
 */
import { computed, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue';
import type * as Y from 'yjs';
import { createCollab, type CollabHandle } from '@/services/yjs-client';

export interface CollabPeer {
  clientId: number;
  id: string;
  name: string;
  color: string;
  avatarUrl?: string;
  role?: 'editor' | 'viewer';
  state?: 'editing' | 'viewing';
  cursor?: { anchor: number; head: number };
}

export interface CollabUser {
  id: string;
  name: string;
  avatarUrl?: string;
}

/** 本地事务标记：observer 据此跳过自身写入 */
const LOCAL_ORIGIN = { source: 'iwiki-local' };

/** 计算 prev → next 的最小单段差异并写入 Y.Text（前后缀相同的部分不动） */
export function applyTextDiff(ytext: Y.Text, prev: string, next: string): void {
  if (prev === next) return;
  let start = 0;
  const minLen = Math.min(prev.length, next.length);
  while (start < minLen && prev[start] === next[start]) start += 1;

  let endPrev = prev.length;
  let endNext = next.length;
  while (endPrev > start && endNext > start && prev[endPrev - 1] === next[endNext - 1]) {
    endPrev -= 1;
    endNext -= 1;
  }

  const deleteCount = endPrev - start;
  const insertText = next.slice(start, endNext);
  if (deleteCount > 0) ytext.delete(start, deleteCount);
  if (insertText) ytext.insert(start, insertText);
}

export function useYjsCollab(opts: {
  pageId: Ref<string>;
  content: Ref<string>;
  enabled: Ref<boolean>;
  user: () => CollabUser;
  /**
   * 首次同步时是否优先保留本地内容。
   * 打开编辑页会先恢复「上次没发布就关掉的草稿」，随后才连 Yjs；
   * 若这里一律以服务端为准，草稿会在握手瞬间被冲掉，用户的改动就凭空消失了。
   * 由调用方按「草稿是否比服务端更新」决定。
   */
  preferLocal?: () => boolean;
}) {
  const connected = ref(false);
  const synced = ref(false);
  const peers = ref<CollabPeer[]>([]);
  /**
   * 结构化正文（块编辑器 Yjs 同步）：Y.Doc 上的 XmlFragment('doc')。
   * 与 Y.Text('content')（Markdown 投影）共存于同一个 Y.Doc，
   * 随 y-websocket 同一通道同步、随 yjs_docs 整体落盘，后端无需感知。
   */
  const docFragment = shallowRef<Y.XmlFragment | null>(null);
  /**
   * 是否为本房间「首 seeded 客户端」（可写连接中 clientID 最小者）：fragment 为空时
   * 只有它执行初始播种，避免两端同时播种造成内容重复。
   */
  const docSeederElected = ref(false);
  /**
   * 播种兜底：选举赢家（幽灵连接 / 陈旧页面）迟迟不播种时，同步完成后超过
   * SEED_FALLBACK_MS 且 fragment 仍为空，本端强制接管播种。与「永久死锁、
   * 房间内容永远出不来」相比，极小概率的双重播种（内容重复、可手动修复）是可接受的。
   */
  const seedFallback = ref(false);
  const docSeeder = computed(() => docSeederElected.value || seedFallback.value);
  let seedFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  const SEED_FALLBACK_MS = 8000;
  /** awareness 变更计数：驱动光标层重算（awareness 本身非响应式） */
  const awarenessTick = ref(0);
  /** 远端编辑者的视图偏好（字体等）：awareness 即时广播，ts 最新者生效；断连后保留最后值 */
  const remoteViewPrefs = ref<Record<string, unknown> | null>(null);

  let handle: CollabHandle | null = null;
  let stopWatch: (() => void) | null = null;
  let startedPageId = '';
  /** 首次同步完成前排队的本地正文：不写空 Y.Doc（避免与服务端状态拼接），sync 时合并 */
  let pendingLocal: string | null = null;
  /** 是否完成过至少一次 sync：之后断线期间继续写本地 Y.Doc（y-websocket 缓存，重连自动合并） */
  let hasSyncedOnce = false;
  /** 已应用的远端 viewPrefs 时间戳：只前进，防止旧广播回跳 */
  let lastViewPrefsTs = 0;

  function refreshPeers(): void {
    if (!handle) {
      peers.value = [];
      docSeederElected.value = false;
      awarenessTick.value += 1;
      return;
    }
    const states = handle.provider.awareness.getStates();
    // 播种选举：clientID 最小的「可写」客户端负责把初始内容写进空 fragment。
    // viewer 连接（只读在线状态，服务端丢弃其 sync）也占一个 clientID，
    // 若它赢得选举而它永远无法播种，会让整个房间播种死锁——必须排除。
    let minId = Infinity;
    states.forEach((raw, clientId) => {
      const state = raw as { user?: { role?: string } };
      if (state?.user?.role === 'viewer') return;
      if (clientId < minId) minId = clientId;
    });
    docSeederElected.value = minId === handle.doc.clientID;
    const list: CollabPeer[] = [];
    let latestPrefs: Record<string, unknown> | null = null;
    let latestTs = lastViewPrefsTs;
    states.forEach((raw, clientId) => {
      if (clientId === handle!.doc.clientID) return;
      const state = raw as {
        user?: { id?: string; name?: string; color?: string; avatarUrl?: string; role?: string; state?: string };
        cursor?: { anchor: number; head: number };
        viewPrefs?: Record<string, unknown>;
      };
      const prefs = state.viewPrefs;
      if (prefs && typeof prefs.ts === 'number' && prefs.ts > latestTs) {
        latestTs = prefs.ts;
        latestPrefs = prefs;
      }
      if (!state.user?.id) return;
      list.push({
        clientId,
        id: state.user.id,
        name: state.user.name || '匿名用户',
        color: state.user.color || '#3b82f6',
        avatarUrl: state.user.avatarUrl,
        role: state.user.role === 'viewer' ? 'viewer' : 'editor',
        state: state.user.state === 'editing' ? 'editing' : 'viewing',
        cursor: state.cursor,
      });
    });
    if (latestPrefs) {
      lastViewPrefsTs = latestTs;
      remoteViewPrefs.value = latestPrefs;
    }
    peers.value = list;
    awarenessTick.value += 1;
  }

  /** 广播本地视图偏好（字体等）：同一条已打开的 WS，亚百毫秒到达对端 */
  function setViewPrefs(prefs: { font?: string } | null): void {
    if (!handle) return;
    const ts = Date.now();
    // 自己的 ts 视为「已见过」：防止刚广播完又被对端更旧的 viewPrefs 覆盖
    if (ts > lastViewPrefsTs) lastViewPrefsTs = ts;
    handle.provider.awareness.setLocalStateField('viewPrefs', prefs ? { ...prefs, ts } : null);
  }

  /** 把本地正文并进 Y.Text（幂等：相等即跳过） */
  function flushLocalToText(): void {
    const h = handle;
    if (!h) return;
    const val = opts.content.value;
    const current = h.text.toString();
    if (val === current) return;
    h.doc.transact(() => applyTextDiff(h.text, current, val), LOCAL_ORIGIN);
  }

  function stop(): void {
    // content watch 即将被移除：最后一拍本地改动必须落进 Y.Text。
    // 从未同步过时不写（空 Y.Doc 会造成拼接），由退出时的本地草稿兜底。
    if (handle && hasSyncedOnce) flushLocalToText();
    stopWatch?.();
    stopWatch = null;
    if (handle) {
      handle.provider.awareness.off('change', refreshPeers);
      handle.destroy();
      handle = null;
    }
    connected.value = false;
    synced.value = false;
    peers.value = [];
    docFragment.value = null;
    docSeederElected.value = false;
    seedFallback.value = false;
    if (seedFallbackTimer) {
      clearTimeout(seedFallbackTimer);
      seedFallbackTimer = null;
    }
    startedPageId = '';
    pendingLocal = null;
    hasSyncedOnce = false;
    lastViewPrefsTs = 0;
    remoteViewPrefs.value = null;
  }

  function start(): void {
    if (!opts.enabled.value) return;
    const pageId = opts.pageId.value;
    if (!pageId) return;
    if (handle && startedPageId === pageId) return;
    if (handle) stop();
    startedPageId = pageId;

    const user = opts.user();
    // 进入编辑页面 ≠ 正在编辑：光标落入编辑区（focusin）后才置为 editing
    handle = createCollab(pageId, { id: user.id, name: user.name, avatarUrl: user.avatarUrl }, {
      role: 'editor',
      state: 'viewing',
    });
    const collab = handle;
    docFragment.value = collab.doc.getXmlFragment('doc');
    refreshPeers();

    collab.provider.on('status', (event: { status: string }) => {
      connected.value = event.status === 'connected';
    });

    collab.provider.on('sync', (isSynced: boolean) => {
      synced.value = Boolean(isSynced);
      if (!isSynced) return;
      hasSyncedOnce = true;
      // 播种兜底计时：选举赢家若长时间不播种且 fragment 仍为空，由本端接管（见 seedFallback 注释）
      if (seedFallbackTimer) clearTimeout(seedFallbackTimer);
      seedFallbackTimer = setTimeout(() => {
        seedFallbackTimer = null;
        if (handle && handle.doc.getXmlFragment('doc').length === 0) seedFallback.value = true;
      }, SEED_FALLBACK_MS);
      const remote = collab.text.toString();
      const queued = pendingLocal;
      pendingLocal = null;
      if (collab.text.length === 0) {
        // 服务端尚无内容：以排队值（优先）或当前正文作为初始 CRDT 状态播种
        const seed = queued ?? opts.content.value;
        if (seed) {
          collab.doc.transact(() => collab.text.insert(0, seed), LOCAL_ORIGIN);
        }
        return;
      }
      // 首次同步前排队的本地输入：并进远端（仅当 content 仍是排队状态；窗口极短）
      if (queued !== null && queued !== remote && opts.content.value === queued) {
        collab.doc.transact(() => applyTextDiff(collab.text, remote, queued), LOCAL_ORIGIN);
        return;
      }
      if (remote !== opts.content.value) {
        if (opts.preferLocal?.()) {
          // 本地是刚恢复的未发布草稿：保留它，并把差异推给服务端，
          // 让「我上次没发布的内容」真正同步上去，而不是被服务端正文覆盖掉。
          collab.doc.transact(
            () => applyTextDiff(collab.text, remote, opts.content.value),
            LOCAL_ORIGIN
          );
          return;
        }
        opts.content.value = remote;
      }
    });

    collab.text.observe((_event, transaction) => {
      if (transaction.origin === LOCAL_ORIGIN) return;
      // 直接赋值即可：下方 content watch 按「值相等即跳过」幂等，无需竞态标志
      opts.content.value = collab.text.toString();
    });

    collab.provider.awareness.on('change', refreshPeers);
    refreshPeers();

    // 本地输入 → Y.Text
    stopWatch = watch(opts.content, (val) => {
      const h = handle;
      if (!h) return;
      const current = h.text.toString();
      if (val === current) return;
      if (!hasSyncedOnce) {
        // 首次同步前不写空 Y.Doc（会与服务端状态拼接）：排队，sync 时合并
        pendingLocal = val;
        return;
      }
      // 断线期间照常写本地 Y.Doc：y-websocket 缓存更新，重连后 CRDT 自动合并
      h.doc.transact(() => applyTextDiff(h.text, current, val), LOCAL_ORIGIN);
    });
  }

  /** 焦点进入/离开编辑区时更新在线状态（awareness user.state） */
  function setEditorActive(active: boolean): void {
    if (!handle) return;
    const local = handle.provider.awareness.getLocalState() as {
      user?: { id?: string; name?: string; avatarUrl?: string; role?: string; state?: string } | null;
    } | null;
    const user = local?.user;
    if (!user) return;
    const next = active ? 'editing' : 'viewing';
    if (user.state === next) return;
    handle.provider.awareness.setLocalStateField('user', { ...user, state: next });
  }

  function setLocalCursor(anchor: number, head: number): void {
    if (!handle) return;
    handle.provider.awareness.setLocalStateField('cursor', { anchor, head });
  }

  /** 用当前编辑器的 selection 更新本地光标（供远端显示） */
  function clearLocalCursor(): void {
    if (!handle) return;
    handle.provider.awareness.setLocalStateField('cursor', null);
  }

  onBeforeUnmount(stop);

  return {
    start,
    stop,
    connected,
    synced,
    peers,
    awarenessTick,
    docFragment,
    docSeeder,
    remoteViewPrefs,
    setViewPrefs,
    setLocalCursor,
    clearLocalCursor,
    setEditorActive,
    getYText: () => handle?.text ?? null,
    /** 共享 Y.Doc：结构化协同（如 PPT 的 slides 数组）直接在上面挂自己的类型 */
    getYDoc: () => handle?.doc ?? null,
    getAwareness: () => handle?.provider.awareness ?? null,
  };
}

/**
 * 实时协同编辑 composable。
 *
 * 绑定策略（关键取舍）：
 * - 不侵入两个编辑器组件内部，而是把编辑器的 modelValue（Markdown 文本）
 *   与 Yjs Y.Text 双向绑定：本地输入 → 最小 diff 写入 Y.Text；
 *   Y.Text 远端变更 → 回写 content，编辑器照旧经 modelValue 渲染。
 *   因此富文本 / Markdown 两种编辑器都天然获得实时同步。
 * - 用 LOCAL_ORIGIN 标记本地事务，避免「本地→Yjs→observer→本地」的回环。
 * - 首次同步（provider 'sync'）时：服务端 Y.Text 为空则用当前正文播种，
 *   否则以服务端为准 —— 保证已有正文不被空文档覆盖，也不会重复拼接。
 */
import { nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue';
import type * as Y from 'yjs';
import { createCollab, type CollabHandle } from '@/services/yjs-client';

export interface CollabPeer {
  clientId: number;
  id: string;
  name: string;
  color: string;
  cursor?: { anchor: number; head: number };
}

export interface CollabUser {
  id: string;
  name: string;
}

/** 本地事务标记：observer 据此跳过自身写入 */
const LOCAL_ORIGIN = { source: 'iwiki-local' };

/** 计算 prev → next 的最小单段差异并写入 Y.Text（前后缀相同的部分不动） */
function applyTextDiff(ytext: Y.Text, prev: string, next: string): void {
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
  /** awareness 变更计数：驱动光标层重算（awareness 本身非响应式） */
  const awarenessTick = ref(0);

  let handle: CollabHandle | null = null;
  let applyingRemote = false;
  /**
   * 远端变更写入时 applyingRemote 会置真，那一帧内 watch 是被跳过的；
   * 原先期间的本地按键直接丢弃，这里记下来，等 nextTick 补写进 Y.Text。
   */
  let pendingLocal: string | null = null;
  let stopWatch: (() => void) | null = null;
  let startedPageId = '';

  function refreshPeers(): void {
    if (!handle) {
      peers.value = [];
      awarenessTick.value += 1;
      return;
    }
    const states = handle.provider.awareness.getStates();
    const list: CollabPeer[] = [];
    states.forEach((raw, clientId) => {
      if (clientId === handle!.doc.clientID) return;
      const state = raw as {
        user?: { id?: string; name?: string; color?: string };
        cursor?: { anchor: number; head: number };
      };
      if (!state.user?.id) return;
      list.push({
        clientId,
        id: state.user.id,
        name: state.user.name || '匿名用户',
        color: state.user.color || '#3b82f6',
        cursor: state.cursor,
      });
    });
    peers.value = list;
    awarenessTick.value += 1;
  }

  /** 把 applyingRemote 期间积压的本地改动补写进 Y.Text */
  function flushPendingLocal(): void {
    if (!handle || !synced.value || pendingLocal === null) return;
    const next = pendingLocal;
    pendingLocal = null;
    const current = handle.text.toString();
    if (next === current) return;
    handle.doc.transact(() => applyTextDiff(handle!.text, current, next), LOCAL_ORIGIN);
  }

  function stop(): void {
    pendingLocal = null;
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
    startedPageId = '';
  }

  function start(): void {
    if (!opts.enabled.value) return;
    const pageId = opts.pageId.value;
    if (!pageId) return;
    if (handle && startedPageId === pageId) return;
    if (handle) stop();
    startedPageId = pageId;

    const user = opts.user();
    handle = createCollab(pageId, { id: user.id, name: user.name });
    const collab = handle;

    collab.provider.on('status', (event: { status: string }) => {
      connected.value = event.status === 'connected';
    });

    collab.provider.on('sync', (isSynced: boolean) => {
      synced.value = Boolean(isSynced);
      if (!isSynced) return;
      const remote = collab.text.toString();
      if (collab.text.length === 0) {
        // 服务端尚无内容：以当前正文作为初始 CRDT 状态播种
        if (opts.content.value) {
          collab.doc.transact(() => collab.text.insert(0, opts.content.value), LOCAL_ORIGIN);
        }
      } else if (remote !== opts.content.value) {
        if (opts.preferLocal?.()) {
          // 本地是刚恢复的未发布草稿：保留它，并把差异推给服务端，
          // 让「我上次没发布的内容」真正同步上去，而不是被服务端正文覆盖掉。
          collab.doc.transact(
            () => applyTextDiff(collab.text, remote, opts.content.value),
            LOCAL_ORIGIN
          );
          return;
        }
        applyingRemote = true;
        opts.content.value = remote;
        void nextTick(() => {
          applyingRemote = false;
          flushPendingLocal();
        });
      }
    });

    collab.text.observe((_event, transaction) => {
      if (transaction.origin === LOCAL_ORIGIN) return;
      applyingRemote = true;
      opts.content.value = collab.text.toString();
      void nextTick(() => {
        applyingRemote = false;
        flushPendingLocal();
      });
    });

    collab.provider.awareness.on('change', refreshPeers);
    refreshPeers();

    // 本地输入 → Y.Text
    stopWatch = watch(opts.content, (val) => {
      if (!handle || !synced.value) return;
      // 远端正在写入：先把这次改动存着，别丢（下一帧 flushPendingLocal 补写）
      if (applyingRemote) {
        pendingLocal = val;
        return;
      }
      const current = handle.text.toString();
      if (val === current) return;
      handle.doc.transact(() => applyTextDiff(handle!.text, current, val), LOCAL_ORIGIN);
    });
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
    setLocalCursor,
    clearLocalCursor,
    getYText: () => handle?.text ?? null,
    getAwareness: () => handle?.provider.awareness ?? null,
  };
}

/**
 * 阅读页在线状态（谁在线看 / 谁在线编辑）。
 *
 * 以 viewer 身份连接协同房间：只收发 awareness，不下载正文、不参与写入。
 * 服务端对 viewer 连接直接丢弃 sync 消息（见 yjs-server.ts），因此这是纯在线状态通道。
 */
import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue';
import { createCollab, type CollabHandle, type CollabPresenceUser } from '@/services/yjs-client';

export interface PagePresencePeer {
  id: string;
  name: string;
  color: string;
  avatarUrl?: string;
  role: 'editor' | 'viewer';
  state: 'editing' | 'viewing';
}

export function usePagePresence(opts: {
  pageId: Ref<string>;
  enabled: Ref<boolean>;
  user: () => { id: string; name: string; avatarUrl?: string };
}) {
  const connected = ref(false);
  const peers = ref<PagePresencePeer[]>([]);
  const tick = ref(0);

  let handle: CollabHandle | null = null;
  let startedPageId = '';

  /** 是否有人正在编辑（光标在编辑区，供「他人正在编辑」提示条） */
  const someoneEditing = computed(() => peers.value.some((p) => p.state === 'editing'));

  function refresh() {
    if (!handle) {
      peers.value = [];
      tick.value += 1;
      return;
    }
    const states = handle.provider.awareness.getStates();
    const list: PagePresencePeer[] = [];
    states.forEach((raw, clientId) => {
      if (clientId === handle!.doc.clientID) return;
      const state = raw as {
        user?: {
          id?: string;
          name?: string;
          color?: string;
          avatarUrl?: string;
          role?: string;
          state?: string;
        };
      };
      if (!state.user?.id) return;
      list.push({
        id: state.user.id,
        name: state.user.name || '匿名用户',
        color: state.user.color || '#3b82f6',
        avatarUrl: state.user.avatarUrl,
        role: state.user.role === 'viewer' ? 'viewer' : 'editor',
        state: state.user.state === 'editing' ? 'editing' : 'viewing',
      });
    });
    peers.value = list;
    tick.value += 1;
  }

  function stop() {
    if (handle) {
      handle.provider.awareness.off('change', refresh);
      handle.destroy();
      handle = null;
    }
    connected.value = false;
    peers.value = [];
    startedPageId = '';
  }

  function start() {
    if (!opts.enabled.value) return;
    const pageId = opts.pageId.value;
    if (!pageId) return;
    if (handle && startedPageId === pageId) return;
    if (handle) stop();
    startedPageId = pageId;

    const user = opts.user();
    handle = createCollab(pageId, { id: user.id, name: user.name, avatarUrl: user.avatarUrl }, {
      role: 'viewer',
      state: 'viewing',
    });
    const collab = handle;
    collab.provider.on('status', (event: { status: string }) => {
      connected.value = event.status === 'connected';
    });
    collab.provider.awareness.on('change', refresh);
    refresh();
  }

  watch(() => opts.pageId.value, start);

  onBeforeUnmount(stop);

  return { start, stop, connected, peers, tick, someoneEditing };
}

import { defineStore } from 'pinia';
import { computed, ref, triggerRef } from 'vue';
import type { RagMessage } from '@/services/ai-rag';
import {
  cancelAgentRunIdempotent,
  type AgentStep,
  type AgentStreamEvent,
} from '@/services/ai-agent-client';
import { applyAgentEvent } from '@/services/agent-message';

const STORAGE_PREFIX = 'iwiki-ai-chat-v2';
const LEGACY_PREFIX = 'iwiki-ai-home';
const MAX_SESSIONS = 40;
/** 待补发取消意图的存储前缀：与聊天持久化同体系，同样按 userId 隔离 */
const CANCEL_STORAGE_PREFIX = 'iwiki-ai-chat-v2-cancel';

/** 取消请求未送达（网络失败）时写入正文的「本地已停止」文案；补发成功后替换为确认文案 */
export const CANCEL_PENDING_NOTE = '（本地已停止显示，取消请求待补发，联网后自动重试）';
/** 服务端已确认取消（补发成功）的文案 */
export const CANCEL_CONFIRMED_NOTE = '（取消请求已送达，服务端已确认停止）';

/**
 * 待补发的取消意图（需求12）：停止请求网络失败时按用户落盘，
 * 联网 / 面板挂载时幂等补发；服务端返回 404/410/已取消一律视为成功。
 */
export type PendingAgentCancel = {
  /** Agent 任务号，幂等键 */
  runId: string;
  /** 创建凭据：任务可能尚未在服务端登记，带票补发可留下取消墓碑 */
  creationToken?: string;
  /** 意图归属用户（与聊天持久化一致，按 userId 隔离，登出时清空） */
  ownerId: string;
  /** 定位消息：补发成功后把该消息文案改为确认态 */
  sessionId: string;
  messageId: string;
  /** 记录时间（epoch ms） */
  requestedAt: number;
  /** 补发尝试次数（诊断用，不参与幂等判断） */
  attempts: number;
  lastError?: string;
};

export type AiMountMode = 'global' | 'space' | 'document' | 'pages';

/** 本地文件（不在知识库里）：正文随请求一起带给模型，只存在本机会话里 */
export type AiLocalDoc = {
  id: string;
  name: string;
  /** 已按上限截断的纯文本正文 */
  text: string;
  /** 原文件字节数，仅用于展示 */
  size: number;
};

export type AiMountConfig = {
  mode: AiMountMode;
  /** space / pages 模式下的空间（pages 可选，用于筛选添加文档） */
  spaceId?: string;
  /** document 模式 */
  pageId?: string;
  /** pages 模式：显式挂载的文档 id */
  pageIds?: string[];
  /** 挂载时的文档标题：wiki store 里没有这篇时仍能显示标题、也能告诉模型 */
  pageTitles?: Record<string, string>;
  /** 附加的本地文件（切换挂载范围时保留） */
  localDocs?: AiLocalDoc[];
  /**
   * 用户手动设过挂载范围/挂过文件。
   * 空会话会跟随当前页面自动挂载，但绝不能把用户刚选好的范围冲掉——
   * 之前「新建对话里挂好文档 → 一发问就被重置成全库」，模型于是说读不到。
   */
  userSet?: boolean;
};

export type AiChatSession = {
  id: string;
  title: string;
  messages: RagMessage[];
  draft: string;
  mount: AiMountConfig;
  createdAt: number;
  updatedAt: number;
};

type PersistedPayload = {
  sessions: AiChatSession[];
  activeSessionId: string | null;
  /** 已删除会话的墓碑：别的标签页合并时不能把删掉的会话又带回来 */
  deletedSessionIds?: string[];
};

function storageKey(userId: string) {
  return `${STORAGE_PREFIX}:${userId}`;
}

/** 落盘版本号：只有一个随机串，用来在窗口获得焦点时廉价判断「别的标签页写过了吗」 */
function revKey(userId: string) {
  // 注意别跟主存储 key 前缀撞车（按前缀扫 key 的代码会把主存储读混）
  return `${STORAGE_PREFIX}-rev:${userId}`;
}

/** 墓碑上限：会话本身就有上限，墓碑留最近一批够用了 */
const MAX_DELETED_IDS = 60;

/** 会话里是否有「本标签页正在驱动」的流：有的话，内存版本永远优先于磁盘版本 */
function sessionHasLiveRun(session: AiChatSession, ownedRunIds: Set<string>): boolean {
  return session.messages.some(
    (m) => m.streaming && (!m.agentRun || ownedRunIds.has(m.agentRun.runId))
  );
}

/**
 * 同一条消息的两份副本取「更完整」的那份。
 * 光看时间戳不行：跑完的终态更新（补上回答正文、status=done）不一定刷新过 updatedAt，
 * 只按 updatedAt 比大小会把「还在跑」的旧副本当成更新的，另一头就永远看不到答案
 * （用户看到的现象：这边一直「正在处理…」，输入框还锁着）。
 * 规则：已结束的胜在跑的；都结束后正文长的胜；都一样就留本地的。
 */
function pickFitterMessage(local: RagMessage, incoming: RagMessage): RagMessage {
  const rank = (m: RagMessage) => {
    if (m.agentRun) return m.agentRun.status === 'running' ? 0 : 2;
    return m.streaming ? 0 : 1;
  };
  const rl = rank(local);
  const ri = rank(incoming);
  if (rl !== ri) return rl > ri ? local : incoming;
  const len = (m: RagMessage) => (m.content?.length ?? 0) + (m.thinking?.length ?? 0);
  const ll = len(local);
  const li = len(incoming);
  if (ll !== li) return ll > li ? local : incoming;
  return local;
}

/**
 * 两个标签页各持一份同一会话时，按消息维度合并：谁的消息更完整就用谁的，
 * 对方独有的一律补进来（对话宁可多一条，也别把用户说过的话弄丢）。
 */
function reconcileSession(base: AiChatSession, other: AiChatSession, baseIsEmptyAndNewer: boolean): AiChatSession {
  if (baseIsEmptyAndNewer) return base; // 对方刚清空过对话（清空比补齐更晚），别把旧消息又补回来
  const messages = [...base.messages];
  const indexById = new Map(messages.map((m, i) => [m.id, i]));
  let touched = false;
  for (const msg of other.messages) {
    const idx = indexById.get(msg.id);
    if (idx === undefined) {
      indexById.set(msg.id, messages.length);
      messages.push(msg);
      touched = true;
      continue;
    }
    const winner = pickFitterMessage(messages[idx]!, msg);
    if (winner !== messages[idx]) {
      messages[idx] = winner;
      touched = true;
    }
  }
  return touched ? { ...base, messages } : base;
}

/** 会话指纹：用来判断合并后到底有没有变化，避免两边互相写着玩 */
function sessionFingerprint(s: AiChatSession): string {
  const mount = s.mount ?? { mode: 'global' };
  return [
    s.updatedAt,
    s.title,
    s.draft,
    mount.mode,
    (mount.pageIds ?? []).join('+'),
    (mount.localDocs ?? []).length,
    s.messages
      .map((m) => `${m.id}:${m.agentRun?.status ?? '-'}:${m.content?.length ?? 0}:${m.thinking?.length ?? 0}`)
      .join(','),
  ].join('|');
}

/** 磁盘 → 内存的会话归一化（补齐缺省字段，流式标记从 agentRun 状态还原） */
function normalizeSession(s: AiChatSession): AiChatSession {
  return {
    ...s,
    messages: (s.messages ?? []).map((m) => ({ ...m, streaming: m.agentRun?.status === 'running' })),
    mount: s.mount ?? { mode: 'global' },
    title: s.title || deriveTitle(s.messages ?? []),
    createdAt: s.createdAt || Date.now(),
    updatedAt: s.updatedAt || Date.now(),
  };
}

function legacyKey(userId: string) {
  return `${LEGACY_PREFIX}:${userId}`;
}

function newId() {
  return `s-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function cancelStorageKey(userId: string) {
  return `${CANCEL_STORAGE_PREFIX}:${userId}`;
}

function readPendingCancels(userId: string): PendingAgentCancel[] {
  try {
    const raw = localStorage.getItem(cancelStorageKey(userId));
    const list = raw ? (JSON.parse(raw) as PendingAgentCancel[]) : [];
    if (!Array.isArray(list)) return [];
    return list.filter((item) => Boolean(item) && typeof item.runId === 'string' && item.runId);
  } catch {
    return [];
  }
}

function writePendingCancels(userId: string, list: PendingAgentCancel[]) {
  try {
    if (!list.length) localStorage.removeItem(cancelStorageKey(userId));
    else localStorage.setItem(cancelStorageKey(userId), JSON.stringify(list));
  } catch {
    /* 存储不可用（隐私模式/配额满）：内存里的意图仍在，本次会话内照常补发 */
  }
}

function toPersistedMessages(messages: RagMessage[]): RagMessage[] {
  return messages
    /*
     * 只丢「还没吐字的空占位」，有内容的一律落盘：
     * 之前失败/中断留下的 streaming 消息会被整条丢掉，重开页面后对话像凭空少了一段，
     * 用户以为「说了『继续』的话丢了」。
     */
    .filter((m) => !m.streaming || m.agentRun || Boolean(m.content?.trim() || m.thinking?.trim()))
    .map((m) => m.agentRun?.status === 'running' ? m : compactAgentPayload({ ...m, streaming: false }));
}

/** 落盘时压缩 agent 过程数据：保留完整过程展示，但控制 localStorage 体积（每步摘要 ≤2k 字符） */
function compactAgentPayload(msg: RagMessage): RagMessage {
  if (!msg.agentSteps?.length && !msg.kbCitations?.length && !msg.webCitations?.length) {
    return msg;
  }
  const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);
  return {
    ...msg,
    agentSteps: msg.agentSteps?.map((step) => ({
      ...step,
      summary: step.summary ? clip(step.summary, 2000) : undefined,
      error: step.error ? clip(step.error, 2000) : undefined,
      kbHits: step.kbHits
        ?.slice(0, 8)
        .map((h) => ({ ...h, excerpt: clip(h.excerpt, 200) })),
      webHits: step.webHits
        ?.slice(0, 8)
        .map((h) => ({ ...h, snippet: clip(h.snippet, 200) })),
    })),
    kbCitations: msg.kbCitations
      ?.slice(0, 20)
      .map((h) => ({ ...h, excerpt: clip(h.excerpt, 200) })),
    webCitations: msg.webCitations?.slice(0, 20),
  };
}

function deriveTitle(messages: RagMessage[]): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.content.trim());
  if (!firstUser) return '新对话';
  const t = firstUser.content.trim().replace(/\s+/g, ' ');
  return t.length > 28 ? `${t.slice(0, 28)}…` : t;
}

function createEmptySession(mount: AiMountConfig = { mode: 'global' }): AiChatSession {
  const now = Date.now();
  return {
    id: newId(),
    title: '新对话',
    messages: [],
    draft: '',
    mount: { ...mount, pageIds: mount.pageIds ? [...mount.pageIds] : undefined },
    createdAt: now,
    updatedAt: now,
  };
}

function migrateLegacy(userId: string): PersistedPayload | null {
  try {
    const raw = localStorage.getItem(legacyKey(userId));
    if (!raw) return null;
    const data = JSON.parse(raw) as { messages?: RagMessage[]; draft?: string };
    const session = createEmptySession({ mode: 'global' });
    session.messages = (data.messages ?? []).map((m) => ({ ...m, streaming: false }));
    session.draft = data.draft ?? '';
    session.title = deriveTitle(session.messages);
    session.updatedAt = Date.now();
    localStorage.removeItem(legacyKey(userId));
    return { sessions: [session], activeSessionId: session.id };
  } catch {
    return null;
  }
}

export const useAiHomeChatStore = defineStore('aiHomeChat', () => {
  const userId = ref<string | null>(null);
  const sessions = ref<AiChatSession[]>([]);
  const activeSessionId = ref<string | null>(null);
  const loaded = ref(false);
  /** 每次消息变更递增，保证 UI 一定刷新（嵌套数组 mutation 有时不触发） */
  const messagesRevision = ref(0);
  /** 已删除会话的墓碑（跟着落盘），防止别的标签页把删掉的会话合并回来 */
  const deletedSessionIds = ref<string[]>([]);
  /**
   * 本标签页正在驱动的 agent run。别的标签页跑的 run 只是「数据」，
   * 不能拿来判断本标签页忙不忙——否则一个标签页在跑，另一个标签页会以为自己也在跑，
   * 永远合并不了、输入框一直转圈。
   */
  const ownedRunIds = new Set<string>();
  /** 合并磁盘数据时置位，避免合并触发的刷新再次触发合并 */
  let mergingFromDisk = false;
  /** 本标签页正在跑任务时收到了外部更新：先记下，跑完再并 */
  let pendingExternalSync = false;
  /** 上次看到的落盘版本号，窗口获得焦点时用它廉价判断「别的标签页写过了吗」 */
  let lastSeenRev: string | null = null;

  const activeSession = computed(() =>
    sessions.value.find((s) => s.id === activeSessionId.value) ?? null
  );

  const messages = computed(() => {
    // 显式依赖 revision，避免只读到同一数组引用时不刷新
    void messagesRevision.value;
    return activeSession.value?.messages ?? [];
  });

  const draft = computed({
    get: () => activeSession.value?.draft ?? '',
    set: (value: string) => {
      const s = activeSession.value;
      if (!s) return;
      s.draft = value;
      s.updatedAt = Date.now();
    },
  });

  const sessionList = computed(() =>
    [...sessions.value].sort((a, b) => b.updatedAt - a.updatedAt)
  );

  function bumpMessages(_reason: string) {
    messagesRevision.value += 1;
    triggerRef(sessions);
    // 跑任务期间别的标签页写过：等这轮结束（本标签页没有在跑的了）再把差异并进来
    if (pendingExternalSync && !anySessionBusy()) {
      pendingExternalSync = false;
      mergeFromDisk();
    }
  }

  function anySessionBusy() {
    return sessions.value.some((s) => sessionHasLiveRun(s, ownedRunIds));
  }

  /** 本标签页写过的消息里有正在跑的 run → 记下归属；跑完就摘掉 */
  function noteRunOwnership(msg: RagMessage) {
    const run = msg.agentRun;
    if (!run) return;
    if (run.status === 'running') ownedRunIds.add(run.runId);
    else ownedRunIds.delete(run.runId);
  }

  /**
   * 把磁盘上的会话并进内存。
   * 「整页打开」的 AI 页和页面里的浮窗是两个标签页，各自有一份内存副本，
   * 谁后写谁覆盖——用户在前者里发的「继续」，回到另一个标签页一操作就没了。
   * 规则：同一会话取 updatedAt 更新的那份；本标签页正在跑的会话以内存为准；
   *      磁盘上多出来的会话补进来；删除墓碑优先（删掉的不会被复活）。
   */
  function mergeFromDisk(rawOverride?: string | null): boolean {
    if (!userId.value || !loaded.value || mergingFromDisk) return false;
    let data: PersistedPayload | null = null;
    try {
      const rev = localStorage.getItem(revKey(userId.value));
      /*
       * 只有「别的标签页写过」才值得解析整包：会话长了以后这份 JSON 是 MB 级，
       * 每次落盘都 getItem + JSON.parse 一遍会把页面拖慢。用版本号先筛一道。
       */
      if (rawOverride === undefined && rev !== null && rev === lastSeenRev) return false;
      const raw = rawOverride !== undefined ? rawOverride : localStorage.getItem(storageKey(userId.value));
      data = raw ? (JSON.parse(raw) as PersistedPayload) : null;
      lastSeenRev = rev;
    } catch {
      return false;
    }
    if (!data?.sessions?.length) return false;

    mergingFromDisk = true;
    let changed = false;
    try {
      const tombstones = new Set<string>([...(data.deletedSessionIds ?? []), ...deletedSessionIds.value]);
      if (tombstones.size) {
        deletedSessionIds.value = [...tombstones].slice(-MAX_DELETED_IDS);
        for (const id of tombstones) {
          const idx = sessions.value.findIndex((s) => s.id === id);
          if (idx >= 0) {
            sessions.value.splice(idx, 1);
            changed = true;
          }
        }
      }
      for (const incoming of data.sessions) {
        if (tombstones.has(incoming.id)) continue;
        const idx = sessions.value.findIndex((s) => s.id === incoming.id);
        if (idx < 0) {
          sessions.value.push(normalizeSession(incoming));
          changed = true;
          continue;
        }
        const local = sessions.value[idx]!;
        if (sessionHasLiveRun(local, ownedRunIds)) continue;
        const incomingNorm = normalizeSession(incoming);
        const before = sessionFingerprint(local);
        // 谁的时间戳新就以谁的为底（标题/草稿/挂载范围跟它走），消息再逐条取更完整的
        const incomingNewer = (incomingNorm.updatedAt ?? 0) > (local.updatedAt ?? 0);
        const base = incomingNewer ? incomingNorm : local;
        const other = incomingNewer ? local : incomingNorm;
        const merged = reconcileSession(
          base,
          other,
          base.messages.length === 0 && incomingNewer && local.messages.length > 0
        );
        // 本标签页刚打的字还没进对方的版本里：别让它被合并冲掉
        if (local.draft && !merged.draft) merged.draft = local.draft;
        if (sessionFingerprint(merged) !== before) {
          sessions.value.splice(idx, 1, merged);
          changed = true;
        }
      }
      if (!sessions.value.length) {
        const s = createEmptySession({ mode: 'global' });
        sessions.value = [s];
        activeSessionId.value = s.id;
        changed = true;
      } else if (!sessions.value.some((s) => s.id === activeSessionId.value)) {
        activeSessionId.value = sessions.value[0]!.id;
        changed = true;
      }
    } finally {
      mergingFromDisk = false;
    }
    if (changed) bumpMessages('merge-from-disk');
    return changed;
  }

  /**
   * 别的标签页（或同页浮窗的另一个实例）写了会话存储。
   * 本标签页正在跑就先记下，跑完再并；空闲就直接并。
   */
  function onExternalChange(raw?: string | null) {
    if (!loaded.value) return;
    if (anySessionBusy()) {
      pendingExternalSync = true;
      return;
    }
    mergeFromDisk(raw);
  }

  /** 窗口重新获得焦点：如果别的标签页写过（版本号变了）就补一次合并 */
  function syncOnFocus() {
    if (!userId.value || !loaded.value) return;
    let rev: string | null = null;
    try {
      rev = localStorage.getItem(revKey(userId.value));
    } catch {
      return;
    }
    if (rev === lastSeenRev) return;
    onExternalChange();
  }

  let crossTabBound = false;
  function bindCrossTabSync() {
    if (crossTabBound || typeof window === 'undefined') return;
    crossTabBound = true;
    /*
     * storage 事件只在「别的标签页」写 localStorage 时触发，天然不会自触发。
     * 浮窗和整页 AI 是两个标签页，靠它把两边的话对上，不然各写各的、
     * 用户在前者说的话，回到后者一操作就被旧副本覆盖掉。
     */
    window.addEventListener('storage', (event) => {
      if (!userId.value || event.key !== storageKey(userId.value) || event.newValue == null) return;
      onExternalChange(event.newValue);
    });
    // 切回本标签页时补一次（storage 事件在页面被切走时可能已经错过）
    window.addEventListener('focus', syncOnFocus);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) syncOnFocus();
    });
  }

  function getActiveMessages(): RagMessage[] | null {
    const s = sessions.value.find((x) => x.id === activeSessionId.value);
    return s?.messages ?? null;
  }

  function pushMessage(msg: RagMessage) {
    const s = ensureActive();
    noteRunOwnership(msg);
    s.messages.push(msg);
    s.updatedAt = Date.now();
    if (msg.role === 'user') s.title = deriveTitle(s.messages);
    bumpMessages(`push:${msg.role}:${msg.id}`);
  }

  function appendToMessage(id: string, field: 'content' | 'thinking', chunk: string) {
    const list = getActiveMessages();
    if (!list) return false;
    if (activeSession.value) activeSession.value.updatedAt = Date.now();
    const index = list.findIndex((m) => m.id === id);
    if (index < 0) return false;
    const current = list[index]!;
    list.splice(index, 1, {
      ...current,
      [field]: `${current[field] ?? ''}${chunk}`,
    });
    bumpMessages(`append:${field}:${id}`);
    return true;
  }

  function patchMessage(id: string, patch: Partial<RagMessage>) {
    const list = getActiveMessages();
    if (!list) return false;
    if (activeSession.value) activeSession.value.updatedAt = Date.now();
    const index = list.findIndex((m) => m.id === id);
    if (index < 0) return false;
    const next = { ...list[index]!, ...patch };
    noteRunOwnership(next);
    list.splice(index, 1, next);
    bumpMessages(`patch:${id}`);
    return true;
  }

  /** Agent 模式：向消息追加过程步骤卡片 */
  function pushAgentStep(msgId: string, step: AgentStep): boolean {
    const list = getActiveMessages();
    if (!list) return false;
    if (activeSession.value) activeSession.value.updatedAt = Date.now();
    const index = list.findIndex((m) => m.id === msgId);
    if (index < 0) return false;
    const current = list[index]!;
    list.splice(index, 1, {
      ...current,
      agentSteps: [...(current.agentSteps ?? []), step],
    });
    bumpMessages(`step+:${msgId}`);
    return true;
  }

  /** Agent 模式：更新某个过程步骤（完成/失败/展开数据） */
  function patchAgentStep(msgId: string, stepId: string, patch: Partial<AgentStep>): boolean {
    const list = getActiveMessages();
    if (!list) return false;
    if (activeSession.value) activeSession.value.updatedAt = Date.now();
    const index = list.findIndex((m) => m.id === msgId);
    if (index < 0) return false;
    const current = list[index]!;
    if (!current.agentSteps) return false;
    list.splice(index, 1, {
      ...current,
      agentSteps: current.agentSteps.map((s) => (s.id === stepId ? { ...s, ...patch } : s)),
    });
    bumpMessages(`step~:${stepId}`);
    return true;
  }

  /** 流式期间合并落盘的最小间隔 */
  const PERSIST_THROTTLE_MS = 800;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * 节流落盘：Agent 每来一条事件就整包序列化写一次 localStorage，
   * 一次长回答几千条事件 = 几千次全量读写，页面越用越卡（打字、拖鼠标都顿）。
   * 流式过程中按 800ms 合并写一次，收尾时由调用方再走一次即时 persist 兜底。
   */
  function persistThrottled() {
    if (persistTimer !== null) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      try {
        persist();
      } catch (error) {
        console.warn('[ai-home-chat] 流式落盘失败:', error);
      }
    }, PERSIST_THROTTLE_MS);
  }

  function flushPersist() {
    if (persistTimer !== null) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
  }

  function persist() {
    flushPersist();
    if (!userId.value) return;
    /*
     * 写之前先把磁盘上更新的内容并进来：本标签页的内存副本可能比磁盘旧
     * （另一个标签页刚发过消息），直接覆盖写就会把对方的内容抹掉。
     */
    mergeFromDisk();
    const payload: PersistedPayload = {
      sessions: sessions.value.map((s) => ({
        ...s,
        // Agent 的正文、工具结果与游标在同一次 setItem 中提交。
        messages: toPersistedMessages(s.messages),
        mount: {
          ...s.mount,
          pageIds: s.mount.pageIds ? [...s.mount.pageIds] : undefined,
        },
      })),
      activeSessionId: activeSessionId.value,
      deletedSessionIds: deletedSessionIds.value.length ? [...deletedSessionIds.value] : undefined,
    };
    localStorage.setItem(storageKey(userId.value), JSON.stringify(payload));
    try {
      const rev = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(revKey(userId.value), rev);
      lastSeenRev = rev;
    } catch {
      /* 版本号写不进去只影响「焦点补合并」的廉价判断，不影响主存储 */
    }
  }

  function updateSessionMessage(ownerId: string, sessionId: string, messageId: string, update: (message: RagMessage) => RagMessage) {
    if (userId.value !== ownerId) return false;
    const session = sessions.value.find((item) => item.id === sessionId);
    const index = session?.messages.findIndex((item) => item.id === messageId) ?? -1;
    if (!session || index < 0) return false;
    const previous = session.messages[index]!;
    const next = update(previous);
    if (next === previous) return true;
    noteRunOwnership(next);
    // 终态更新（补正文、status=done/error）也要刷新时间戳，跨标签页合并才认得出「这份更新」
    session.updatedAt = Date.now();
    session.messages.splice(index, 1, next);
    const running = next.streaming || next.agentRun?.status === 'running';
    if (running) {
      // 流式中：节流写，避免每条事件都整包落盘把页面拖卡
      persistThrottled();
    } else {
      try { persist(); }
      catch (error) {
        session.messages.splice(index, 1, previous);
        throw error;
      }
    }
    bumpMessages(`agent:${messageId}`);
    return true;
  }

  function applySessionAgentEvent(ownerId: string, sessionId: string, messageId: string, event: AgentStreamEvent) {
    return updateSessionMessage(ownerId, sessionId, messageId, (message) => applyAgentEvent(message, event));
  }

  /* ---------- 取消请求补发（需求12）----------
   * 停止请求网络失败时按 userId 持久化「待取消意图」，联网 / 面板挂载时幂等补发；
   * 补发成功（含服务端 404/410/已取消）清除意图并把文案改为确认态。
   * 不参与流式协议与断线续传：run_id / Last-Event-ID / 5 分钟保留期语义均未改动。 */
  const pendingCancels = ref<PendingAgentCancel[]>([]);
  /** 正在补发的任务号：online、挂载、切换用户等多个触发点并发时只发一次 */
  const cancellingRunIds = new Set<string>();

  function persistPendingCancels() {
    if (!userId.value) return;
    writePendingCancels(userId.value, pendingCancels.value);
  }

  /** 记录待补发意图（同一 runId 去重：保留首次时间与尝试次数，刷新消息定位与凭据） */
  function recordPendingCancel(intent: {
    runId: string;
    creationToken?: string;
    sessionId: string;
    messageId: string;
    reason?: string;
  }) {
    const owner = userId.value;
    if (!owner || !intent.runId) return;
    const existing = pendingCancels.value.find((item) => item.runId === intent.runId);
    if (existing) {
      existing.sessionId = intent.sessionId;
      existing.messageId = intent.messageId;
      existing.creationToken = intent.creationToken ?? existing.creationToken;
      existing.lastError = intent.reason ?? existing.lastError;
    } else {
      pendingCancels.value.push({
        runId: intent.runId,
        creationToken: intent.creationToken,
        ownerId: owner,
        sessionId: intent.sessionId,
        messageId: intent.messageId,
        requestedAt: Date.now(),
        attempts: 0,
        lastError: intent.reason,
      });
    }
    persistPendingCancels();
  }

  function clearPendingCancel(runId: string) {
    const index = pendingCancels.value.findIndex((item) => item.runId === runId);
    if (index < 0) return;
    pendingCancels.value.splice(index, 1);
    persistPendingCancels();
  }

  /** 补发成功：该消息文案从「本地已停止显示」改为「服务端已确认取消」 */
  function confirmCancelledMessage(intent: PendingAgentCancel) {
    updateSessionMessage(intent.ownerId, intent.sessionId, intent.messageId, (message) => ({
      ...message,
      content: message.content.includes(CANCEL_PENDING_NOTE)
        ? message.content.replace(CANCEL_PENDING_NOTE, CANCEL_CONFIRMED_NOTE)
        : `${message.content}${message.content ? '\n\n' : ''}${CANCEL_CONFIRMED_NOTE}`,
    }));
  }

  /** 幂等补发：成功清除意图，失败保留意图等待下次触发（联网 / 挂载 / 切换用户） */
  async function flushPendingCancels() {
    const owner = userId.value;
    if (!owner || !loaded.value || !pendingCancels.value.length) return;
    for (const intent of [...pendingCancels.value]) {
      if (intent.ownerId !== owner || cancellingRunIds.has(intent.runId)) continue;
      cancellingRunIds.add(intent.runId);
      let failed = false;
      try {
        // 404/410/已取消都按成功处理：服务端没有可停止的任务，重复补发也必须能收敛
        await cancelAgentRunIdempotent(intent.runId, intent.creationToken);
      } catch (error) {
        failed = true;
        intent.attempts += 1;
        intent.lastError = error instanceof Error ? error.message : '网络异常';
        persistPendingCancels();
      } finally {
        cancellingRunIds.delete(intent.runId);
      }
      if (failed) continue;
      // 期间切换账号/登出：不动下一个用户的意图列表
      if (userId.value !== owner) continue;
      clearPendingCancel(intent.runId);
      try {
        confirmCancelledMessage(intent);
      } catch (error) {
        // 文案改写失败（如存储写满）不影响补发结果：意图已清除，不再重试
        console.warn('[ai-home-chat] 取消确认文案写入失败:', error);
      }
    }
  }

  function loadForUser(id: string) {
    if (userId.value === id && loaded.value) return;
    userId.value = id;
    // 待补发意图与聊天记录同一套按 userId 隔离的持久化，跨会话（刷新）恢复
    pendingCancels.value = readPendingCancels(id);
    try {
      const raw = localStorage.getItem(storageKey(id));
      let data: PersistedPayload | null = raw
        ? (JSON.parse(raw) as PersistedPayload)
        : migrateLegacy(id);

      if (!data?.sessions?.length) {
        const s = createEmptySession({ mode: 'global' });
        sessions.value = [s];
        activeSessionId.value = s.id;
      } else {
        const tombstones = new Set(data.deletedSessionIds ?? []);
        deletedSessionIds.value = [...tombstones].slice(-MAX_DELETED_IDS);
        const alive = data.sessions.filter((s) => !tombstones.has(s.id));
        sessions.value = (alive.length ? alive : data.sessions).map(normalizeSession);
        activeSessionId.value =
          data.activeSessionId && sessions.value.some((s) => s.id === data!.activeSessionId)
            ? data.activeSessionId
            : sessions.value[0]!.id;
      }
    } catch {
      const s = createEmptySession({ mode: 'global' });
      sessions.value = [s];
      activeSessionId.value = s.id;
    }
    loaded.value = true;
    persist();
    // 浮窗与「整页打开」是两个标签页：绑定跨标签页同步，避免互相覆盖对话
    bindCrossTabSync();
  }

  function save() {
    const s = activeSession.value;
    if (s) {
      s.title = deriveTitle(s.messages);
      s.updatedAt = Date.now();
    }
    persist();
  }

  function ensureActive() {
    if (activeSession.value) return activeSession.value;
    const s = createEmptySession({ mode: 'global' });
    sessions.value.unshift(s);
    activeSessionId.value = s.id;
    persist();
    return s;
  }

  function newSession(mount?: AiMountConfig) {
    const s = createEmptySession(mount ?? activeSession.value?.mount ?? { mode: 'global' });
    sessions.value.unshift(s);
    if (sessions.value.length > MAX_SESSIONS) {
      sessions.value = sessions.value
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, MAX_SESSIONS);
    }
    activeSessionId.value = s.id;
    persist();
    return s;
  }

  function switchSession(id: string) {
    if (!sessions.value.some((s) => s.id === id)) return;
    activeSessionId.value = id;
    persist();
  }

  function deleteSession(id: string) {
    const idx = sessions.value.findIndex((s) => s.id === id);
    if (idx < 0) return;
    sessions.value.splice(idx, 1);
    // 记墓碑：别的标签页合并磁盘数据时不能把这条已删的会话又带回来
    deletedSessionIds.value = [...deletedSessionIds.value.filter((x) => x !== id), id].slice(-MAX_DELETED_IDS);
    if (!sessions.value.length) {
      const s = createEmptySession({ mode: 'global' });
      sessions.value = [s];
      activeSessionId.value = s.id;
    } else if (activeSessionId.value === id) {
      activeSessionId.value = sessions.value[0]!.id;
    }
    persist();
  }

  function clearMessages() {
    const s = ensureActive();
    s.messages = [];
    s.draft = '';
    s.title = '新对话';
    s.updatedAt = Date.now();
    bumpMessages('clear');
    persist();
  }

  /**
   * @param user 是不是用户手动设的（自动跟随页面上下文时传 false，别覆盖用户的选择）
   */
  function setMount(mount: AiMountConfig, opts: { user?: boolean } = {}) {
    const s = ensureActive();
    s.mount = {
      ...mount,
      pageIds: mount.pageIds ? [...mount.pageIds] : undefined,
      // 标题表按 id 合并累积：换挂载范围时不丢已记下的标题
      pageTitles: { ...s.mount.pageTitles, ...mount.pageTitles },
      // 本地文件不随「挂载范围」切换一起丢：只有显式传入才覆盖
      localDocs: mount.localDocs ? [...mount.localDocs] : s.mount.localDocs,
      userSet: opts.user ? true : mount.userSet,
    };
    s.updatedAt = Date.now();
    persist();
  }

  /** 增删本地文件（挂载范围不变） */
  function setLocalDocs(docs: AiLocalDoc[]) {
    const s = ensureActive();
    s.mount = { ...s.mount, localDocs: docs.length ? [...docs] : undefined, userSet: true };
    s.updatedAt = Date.now();
    persist();
  }

  function resetSession() {
    // 登出即清空：待补发意图按 userId 隔离，绝不能留给下一个登录的账号使用
    if (userId.value) writePendingCancels(userId.value, []);
    pendingCancels.value = [];
    cancellingRunIds.clear();
    userId.value = null;
    sessions.value = [];
    activeSessionId.value = null;
    deletedSessionIds.value = [];
    pendingExternalSync = false;
    lastSeenRev = null;
    loaded.value = false;
  }

  return {
    userId,
    sessions,
    sessionList,
    activeSessionId,
    activeSession,
    messages,
    messagesRevision,
    draft,
    loaded,
    loadForUser,
    save,
    persist,
    ensureActive,
    newSession,
    switchSession,
    deleteSession,
    clearMessages,
    setMount,
    setLocalDocs,
    resetSession,
    pushMessage,
    appendToMessage,
    patchMessage,
    pushAgentStep,
    patchAgentStep,
    updateSessionMessage,
    applySessionAgentEvent,
    pendingCancels,
    recordPendingCancel,
    clearPendingCancel,
    flushPendingCancels,
  };
});

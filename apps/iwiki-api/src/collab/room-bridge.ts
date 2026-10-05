/**
 * 外部写入 → 协同房间的桥。
 *
 * 背景（线上事故根因）：版本链（wiki_revision/pages.content）与 Yjs 房间快照
 * （yjs_docs + 内存房间）曾是两个互不认识的「真相来源」，房间会把陈旧正文
 * 当成新版本写回版本链，静默回退别人刚发布的内容。
 *
 * 契约（三条，改动这里前务必遵守）：
 * 1. 版本链是唯一权威。外部写入（编辑页发布 / 冲突处理 / 回档 / 阅读页剪切 /
 *    AI / MCP）提交成功后，必须调用 `syncRoomAfterExternalWrite`，让活跃房间
 *    就地收敛到新正文（在线协作者立即看到，之后也不会把旧内容写回去）。
 * 2. **只能在 `enqueueWrite` 临界区内、`appendRevision` 之后同步调用**——
 *    桥接实现里绝不能再 `enqueueWrite`（会自锁死等自己）。
 * 3. 桥接只动内存里的房间，不写数据库：数据库侧的唯一写者就是刚完成的那个外部写。
 *
 * 用「薄注册表」而不是直接 import：`collab-service → room-bridge` 单向依赖，
 * 由 `yjs-server` 在模块加载时注册实现，避免 service 层 ↔ 协议层互相 import，
 * 也让单测/脚本可以在不起 ws 服务端的情况下替换实现。
 */

export type ExternalWriteReason =
  | 'rest-publish'
  | 'conflict-resolve'
  | 'rollback'
  | 'put-content'
  | 'code-wiki';

export interface CollabRoomHook {
  hasRoom(pageId: string): boolean;
  /** 把已提交的新正文推给活跃房间（同步执行，见契约 2） */
  applyExternalWrite(pageId: string, text: string, revNo: number, reason: ExternalWriteReason): void;
}

let hook: CollabRoomHook | null = null;

export function registerCollabRoomHook(impl: CollabRoomHook): void {
  hook = impl;
}

/** 是否有活跃房间（供回档可用性判断等复用） */
export function hasActiveRoom(pageId: string): boolean {
  return hook?.hasRoom(pageId) ?? false;
}

/**
 * 外部写入已提交后调用：让活跃房间收敛到新正文。
 * 没有房间时什么都不做——过期的 yjs_docs 快照由 createRoom 的读侧对账自校正。
 */
export function syncRoomAfterExternalWrite(
  pageId: string,
  text: string,
  revNo: number,
  reason: ExternalWriteReason
): void {
  try {
    hook?.applyExternalWrite(pageId, text, revNo, reason);
  } catch (error) {
    // 房间同步失败不能影响已经提交的版本：下一次 createRoom 对账会兜住
    console.warn(
      `[collab] 外部写入后同步房间失败 pageId=${pageId} rev=${revNo} reason=${reason}:`,
      error instanceof Error ? error.message : error
    );
  }
}

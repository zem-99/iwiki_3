import * as Y from 'yjs';
import type { Doc as YDoc } from 'yjs';
import { normalizeMarkdownContent } from '../services/markdown-normalize.js';

/**
 * 房间正文的「服务端替换」工具。
 *
 * 为什么必须就地替换（而不是丢掉旧 Y.Doc 重新播种）：
 * 新 Y.Doc 不认识旧快照里的 item，没有对应的 delete set；陈旧的客户端重连时
 * 会把自己的旧内容当「新内容」推上来，和版本链正文并存（重复段落、旧内容复活）。
 * 就地 delete+insert 会让旧 item 变成 tombstone，重连的客户端能收到删除，
 * 旧内容不会复活；客户端自己的离线输入仍会作为新内容被正确合并。
 */

/** 服务端替换专用 origin：房间据此区分「客户端编辑」与「服务端收敛」 */
export const ROOM_SERVER_ORIGIN = { source: 'iwiki-server-replace' } as const;

/** 计算 prev → next 的最小单段差异并写入 Y.Text（与前端 useYjsCollab.applyTextDiff 同算法） */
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

/**
 * 把 Y.Doc 的 content 文本替换为 next（单事务：一次 update、无中间空态）。
 * 返回是否真的改了内容（相等时短路，不做任何写入）。
 */
export function replaceDocText(doc: YDoc, next: string, origin: unknown = ROOM_SERVER_ORIGIN): boolean {
  const ytext = doc.getText('content');
  const prev = ytext.toString();
  if (normalizeMarkdownContent(prev) === normalizeMarkdownContent(next)) return false;
  // 单事务：delete 与 insert 一起提交，客户端只会收到一次原子 change，
  // 不会看到「文档瞬间变空」再填回来的中间态（那会让编辑器把空正文回写、也会误触空闸门）。
  doc.transact(() => {
    applyTextDiff(ytext, prev, next);
  }, origin);
  return true;
}

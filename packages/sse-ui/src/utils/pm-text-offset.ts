/**
 * 「可见纯文本偏移」↔ PM pos 互转。
 * 空间定义：文本逐字累加；进入每个 textblock（含空块、含嵌套列表/表格）若非首个则先补 1 个 '\n'。
 *
 * 注意：不能用 doc.textBetween(0, pos, '\n') 当正向——PM 对「连续空块」只补一个分隔符
 * （separated 标志），两个以上连续空段落的偏移会坍缩，解码后光标会错 N-1 行。
 * 正向必须用本文件的 docPosToTextOffset（与 posAtTextOffset 严格互逆）。
 */

export type WalkNode = {
  isText: boolean;
  isBlock: boolean;
  isTextblock: boolean;
  isLeaf: boolean;
  text?: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 结构性镜像 prosemirror-model 的 spec.leafText
  type: { spec: { leafText?: (node: any) => string } };
};

export type TextOffsetDoc = {
  content: { size: number };
  nodesBetween(from: number, to: number, f: (node: WalkNode, pos: number) => void | boolean): void;
};

/**
 * 把「可见纯文本偏移」精确映射回真实 PM pos —— docPosToTextOffset 的逆。
 * 直接 offset+1 只有单块文档才对：多块/嵌套结构下不换算会把远端光标画到错误的块里。
 */
export function posAtTextOffset(doc: TextOffsetDoc, offset: number): number {
  const target = Math.max(0, offset);
  if (target === 0) return 0;
  let acc = 0;
  let first = true;
  let result = -1;
  doc.nodesBetween(0, doc.content.size, (node, pos) => {
    if (result >= 0) return false;
    if (node.isText) {
      const len = node.text?.length ?? 0;
      if (acc + len >= target) {
        result = pos + (target - acc);
        return false;
      }
      acc += len;
      return;
    }
    if (node.isBlock && node.isTextblock) {
      // 分隔符是虚拟字符（不在文档里）：落在它上面时取块内容起点 pos+1
      if (first) first = false;
      else if (acc + 1 >= target) {
        result = pos + 1;
        return false;
      } else acc += 1;
      return;
    }
    if (node.isLeaf && node.type.spec.leafText) {
      const leaf = node.type.spec.leafText(node);
      if (leaf) {
        if (first) first = false;
        else if (acc + 1 >= target) {
          result = pos + 1;
          return false;
        } else acc += 1;
        const len = leaf.length;
        if (acc + len >= target) {
          result = pos + (target - acc);
          return false;
        }
        acc += len;
      }
    }
    return;
  });
  return result >= 0 ? result : doc.content.size;
}

/**
 * PM pos → 「可见纯文本偏移」：posAtTextOffset 的正向镜像。
 * 每个 textblock（含空块）之间都占一个 '\n' 分隔，空行在偏移空间里可见，
 * 连续空段落不会坍缩——这是协同光标「第几行」正确的关键。
 */
export function docPosToTextOffset(doc: TextOffsetDoc, pos: number): number {
  const target = Math.max(0, Math.min(pos, doc.content.size));
  let acc = 0;
  let first = true;
  let result: number | null = null;
  doc.nodesBetween(0, doc.content.size, (node, nodePos) => {
    if (result !== null) return false;
    if (node.isText) {
      const len = node.text?.length ?? 0;
      if (target < nodePos + len) {
        result = acc + Math.max(0, target - nodePos);
        return false;
      }
      acc += len;
      return;
    }
    if (node.isBlock && node.isTextblock) {
      if (target <= nodePos) {
        // 开/闭 token 之间的位置：归到前一块内容末尾（分隔符尚未计入）
        result = acc;
        return false;
      }
      if (!first) acc += 1;
      first = false;
      if (target === nodePos + 1) {
        // 块内容起点：与 posAtTextOffset 把「分隔符偏移」落在 pos+1 的约定互逆
        result = acc;
        return false;
      }
      return;
    }
    if (node.isLeaf && node.type.spec.leafText) {
      const leaf = node.type.spec.leafText(node);
      if (leaf) {
        if (target <= nodePos) {
          result = acc;
          return false;
        }
        if (!first) acc += 1;
        first = false;
        const len = leaf.length;
        if (target <= nodePos + len) {
          result = acc + Math.max(0, target - nodePos);
          return false;
        }
        acc += len;
      }
    }
    return;
  });
  return result !== null ? result : acc;
}

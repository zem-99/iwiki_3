/**
 * 「可见纯文本偏移」↔ PM pos 互转。
 * 空间定义与 doc.textBetween(0, pos, '\n') 完全一致（协同光标两端共用）：
 * 文本逐字累加；进入每个 textblock（含嵌套列表/表格）若非首个则先补 1 个 '\n'。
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
 * 把「可见纯文本偏移」精确映射回真实 PM pos —— 严格逆 doc.textBetween(0, pos, '\n')。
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

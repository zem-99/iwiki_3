/**
 * 树状数组（Fenwick Tree）：维护行号偏移。
 * 对原始行号 pos（1-based），查询 apply 后实际行号 = pos + query(pos - 1)
 */
export class LineIndexTree {
  private tree: number[];
  private readonly size: number;

  constructor(lineCount: number) {
    this.size = Math.max(lineCount + 2, 2);
    this.tree = new Array(this.size + 1).fill(0);
  }

  /** 在原始行号 pos（1-based）处增加 delta（C:+1, D:-1 影响后续行） */
  add(pos: number, delta: number) {
    if (pos <= 0) return;
    const n = this.size;
    for (let i = pos; i <= n; i += i & -i) {
      this.tree[i] += delta;
    }
  }

  /** 原始行号 1..pos 的累计偏移 */
  query(pos: number): number {
    if (pos <= 0) return 0;
    let sum = 0;
    const capped = Math.min(pos, this.size);
    for (let i = capped; i > 0; i -= i & -i) {
      sum += this.tree[i];
    }
    return sum;
  }

  /** 将操作记录中的原始行号映射到当前文档行号（1-based） */
  mapLine(originalLineNo: number): number {
    return originalLineNo + this.query(originalLineNo - 1);
  }

  /** 应用一条 C/D 操作后更新树（M 不影响行数） */
  applyStructuralDelta(lineNo: number, opType: 'C' | 'D') {
    if (opType === 'C') {
      this.add(lineNo, 1);
    } else {
      this.add(lineNo + 1, -1);
    }
  }
}

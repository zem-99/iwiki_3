/**
 * 画布里的文字量测：SVG 不会自动断行，得先用 canvas 量出宽度再手动折行，
 * 字体栈必须和 SVG 上的 font-family 一致，否则断行位置和实际显示会对不上。
 */
export const DIAGRAM_FONT = '"PingFang SC","Microsoft YaHei","Noto Sans SC","Source Han Sans SC",system-ui,sans-serif';

/** 可断行处：空白、连字符、中西文标点，以及中日韩文字（逐字可断） */
const BREAKABLE = /[\s\-/，。、；：（）【】《》！？,.;:()[\]{}]|[⺀-鿿豈-﫿＀-￯　-〿]/;

let context: CanvasRenderingContext2D | null = null;

function metrics(): CanvasRenderingContext2D | null {
  if (!context && typeof document !== 'undefined') context = document.createElement('canvas').getContext('2d');
  return context;
}

export function textWidth(text: string, size: number, weight = 400): number {
  const ctx = metrics();
  if (!ctx) return text.length * size * 0.62;
  ctx.font = `${weight} ${size}px ${DIAGRAM_FONT}`;
  return ctx.measureText(text).width;
}

/** 断行：中文逐字可断，西文按单词断；显式换行原样保留 */
export function wrapLabel(text: string, size: number, maxWidth: number, weight = 400): string[] {
  const lines: string[] = [];
  for (const paragraph of String(text ?? '').split(/\r\n|\r|\n/)) {
    if (!paragraph) { lines.push(''); continue; }
    let line = '';
    let breakAt = -1;
    for (const char of paragraph) {
      if (line && textWidth(line + char, size, weight) > maxWidth) {
        const cut = breakAt > 0 ? breakAt : line.length;
        lines.push(line.slice(0, cut).replace(/\s+$/, ''));
        line = line.slice(cut).replace(/^\s+/, '');
        breakAt = -1;
      }
      line += char;
      if (BREAKABLE.test(char)) breakAt = line.length;
    }
    lines.push(line);
  }
  return lines;
}

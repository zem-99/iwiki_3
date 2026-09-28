import { Table } from '@tiptap/extension-table';
import type { Node } from '@tiptap/core';

/**
 * 带表注的表格。
 *
 * 官方表格节点没有标题属性，这里补一个 `caption`（存成 table 上的 data-caption）。
 * 表格的 renderHTML 由官方实现负责（含 .tableWrapper、列宽等），不在这里覆写，
 * 表注在只读渲染完成后由 attachTableCaptions 包进 figure —— 这样既不用复制
 * Tiptap 内部那套表格 DOM 结构，也不会干扰编辑器里的 ProseMirror diff。
 */
export const CaptionTable: Node = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      caption: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-caption'),
        renderHTML: (attributes) =>
          attributes.caption ? { 'data-caption': attributes.caption } : {},
      },
    };
  },
});

/**
 * 只读渲染后处理：把带表注的表格连同 wrapper 包进 figure，表注落在表格下方居中。
 * 只在只读端调用——编辑器里直接改 ProseMirror 的 DOM 会被下一次 diff 冲掉。
 */
export function attachTableCaptions(root: HTMLElement | null): void {
  if (!root) return;
  root.querySelectorAll('table[data-caption]').forEach((table) => {
    const caption = table.getAttribute('data-caption')?.trim();
    if (!caption) return;
    const wrapper = table.closest('.tableWrapper') ?? table.parentElement;
    if (!wrapper || !wrapper.parentElement) return;
    // 已经包过就不再重复包
    if (wrapper.parentElement.classList.contains('sl-md-figure')) return;
    const figure = document.createElement('figure');
    figure.className = 'sl-md-figure sl-md-figure--table';
    wrapper.parentElement.insertBefore(figure, wrapper);
    figure.appendChild(wrapper);
    const figcaption = document.createElement('figcaption');
    figcaption.className = 'sl-md-figure__cap';
    figcaption.textContent = caption;
    figure.appendChild(figcaption);
  });
}

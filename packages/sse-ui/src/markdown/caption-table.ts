import { Table } from '@tiptap/extension-table';
import type { Node } from '@tiptap/core';

/**
 * 带表注的表格。
 *
 * 官方表格节点没有标题属性，这里补一个 `caption`（存成 table 元素上的
 * data-caption）。表格的 renderHTML 由官方实现负责（.tableWrapper、列宽等），
 * 这里不覆写；表注在编辑器与只读端的显示都由 `caption-widgets.ts` 的
 * widget 装饰完成（原先只读端用 attachTableCaptions 包 figure 的方案已废弃——
 * 与图片图注统一走 widget，两端的显示行为完全一致）。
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

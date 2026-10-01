/**
 * 行内字体（选区级字体标记）的共享定义：
 * 编辑器（SlBlockEditor）与阅读端结构化渲染器（SlDocViewer）必须注册同一个
 * mark，否则阅读端 schema 里没有 inlineFont，渲染含字体标记的文档 JSON 时
 * 会直接抛错导致内容空白。
 */
import { Mark, mergeAttributes } from '@tiptap/core';

/** 行内字体档位（与文档级字体同一批 key，CSS 见 iwiki-theme [data-inline-font]） */
export const INLINE_FONTS = [
  { value: 'yahei', label: '微软雅黑' },
  { value: 'kai', label: '楷体' },
  { value: 'song', label: '宋体' },
  { value: 'hei', label: '黑体' },
  { value: 'tencent', label: '腾讯体' },
] as const;

export const InlineFontMark = Mark.create({
  name: 'inlineFont',
  addAttributes() {
    return {
      font: { default: null as string | null },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-inline-font]',
        getAttrs: (el) => ({ font: (el as HTMLElement).getAttribute('data-inline-font') }),
      },
    ];
  },
  renderHTML({ mark, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-inline-font': mark.attrs.font }), 0];
  },
});

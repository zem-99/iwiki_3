import Image from '@tiptap/extension-image';
import { mergeAttributes } from '@tiptap/core';
import type { DOMOutputSpec } from '@tiptap/pm/model';

/**
 * 带图注的图片。
 *
 * 官方 `@tiptap/extension-image` 只有 src / alt / title，存不下「这张图是讲什么的」，
 * 这里补一个 `caption` 属性（存成 img 元素上的 data-caption）。
 *
 * **renderHTML 必须只输出纯 `<img>`**——不要在这里把
 * `<figure><figcaption contenteditable="false">` 渲染进节点 DOM：
 * ProseMirror 会把 figcaption 当成 schema 之外的意外内容，点击图片的选中行为
 * 会被干扰（实测：保存后再次打开就选不中图片、编辑不了图注），从 DOM 反序列化时
 * 图注文字还有被当成正文段落的隐患。
 *
 * 图注的显示统一交给 `caption-widgets.ts` 的 widget 装饰（编辑器与只读端同一套）：
 * 纯视觉、不进文档、不参与序列化、不拦点击。
 */
export const CaptionImage = Image.extend({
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

  renderHTML({ HTMLAttributes }): DOMOutputSpec {
    return ['img', mergeAttributes(HTMLAttributes, { class: 'sl-md-img' })];
  },
});

/** 读取节点上的图注（供编辑器图注输入框回填） */
export function captionOf(attrs: Record<string, unknown> | null | undefined): string {
  const raw = attrs?.caption;
  return typeof raw === 'string' ? raw : '';
}

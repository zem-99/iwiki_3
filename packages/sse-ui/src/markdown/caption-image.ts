import Image from '@tiptap/extension-image';
import { mergeAttributes, type Node } from '@tiptap/core';
import type { DOMOutputSpec } from '@tiptap/pm/model';

/**
 * 带图注的图片。
 *
 * 官方 `@tiptap/extension-image` 只有 src / alt / title，存不下「这张图是讲什么的」。
 * 这里补一个 `caption` 属性，渲染成 `<figure><img><figcaption></figure>`，
 * 图注显示在图片下方、居中——与 Markdown 链路 `![alt](src "图注")` 的观感一致。
 *
 * 图注本身不可直接编辑（contenteditable="false"）：改它通过编辑器上的「图注」输入框，
 * 否则 ProseMirror 会把 figcaption 里的自由文本当成正文的一部分，序列化就乱了。
 */
export const CaptionImage: Node = Image.extend({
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

  renderHTML({ node, HTMLAttributes }): DOMOutputSpec {
    const caption = String(node.attrs.caption ?? '').trim();
    const img: DOMOutputSpec = ['img', mergeAttributes(HTMLAttributes, { class: 'sl-md-img' })];
    if (!caption) return img;
    return [
      'figure',
      { class: 'sl-md-figure' },
      img,
      ['figcaption', { class: 'sl-md-figure__cap', contenteditable: 'false' }, caption],
    ];
  },
});

/** 读取节点上的图注（供编辑器图注输入框回填） */
export function captionOf(attrs: Record<string, unknown> | null | undefined): string {
  const raw = attrs?.caption;
  return typeof raw === 'string' ? raw : '';
}

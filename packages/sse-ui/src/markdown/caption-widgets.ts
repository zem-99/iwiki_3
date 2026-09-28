import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

/** 会带图注的三种块级节点 */
const CAPTION_NODE_TYPES = new Set(['image', 'table', 'videoEmbed']);

/**
 * 编辑器内的图注 / 表注 / 视频注显示。
 *
 * 为什么用 widget 装饰而不是把 figcaption 渲染进节点 DOM：
 * 在 renderHTML 里塞 `<figcaption contenteditable="false">` 会让 ProseMirror 把它
 * 当成 schema 之外的意外内容——点击节点的选中行为被干扰（实测：保存后再次打开
 * 就选不中图片、编辑不了图注），从 DOM 反序列化时图注文字还会被当成正文段落。
 *
 * widget 是纯 DOM 装饰：不进文档、不参与 getHTML/getJSON 序列化，
 * 配合 `pointer-events: none` 完全不拦点击——编辑器内的交互与没有图注时完全一致。
 */
export const CaptionWidgets = Extension.create({
  name: 'captionWidgets',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('captionWidgets'),
        props: {
          decorations(state) {
            const widgets: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (!CAPTION_NODE_TYPES.has(node.type.name)) return;
              const raw = node.attrs.caption;
              const caption = typeof raw === 'string' ? raw.trim() : '';
              if (!caption) return;
              const el = document.createElement('div');
              el.className = 'sl-caption-widget';
              el.textContent = caption;
              // 放在节点结束位置之后，视觉上落在图片 / 表格 / 视频的正下方
              widgets.push(Decoration.widget(pos + node.nodeSize, el, { side: -1 }));
            });
            if (!widgets.length) return DecorationSet.empty;
            return DecorationSet.create(state.doc, widgets);
          },
        },
      }),
    ];
  },
});

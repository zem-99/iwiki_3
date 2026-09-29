/**
 * 流程图嵌入块的 Tiptap 节点定义（形状表与语法工具见 diagram-types.ts）。
 */
import { Node } from '@tiptap/core';
import { VueNodeViewRenderer } from '@tiptap/vue-3';
import type { Component } from 'vue';
import { parseDiagramConfig } from './diagram-types';

export interface DiagramEmbedOptions {
  readonly?: boolean;
  onComment?: (payload: { name: string; blockId: string }) => void;
  /**
   * 由宿主注入的 nodeView 组件（app 层传平台的完整流程图编辑器包装）。
   * 组件库不反向依赖 app，所以用「注入」而不是直接 import；
   * 未注入时退化为静态渲染（figure），不会报错。
   */
  nodeViewComponent?: Component;
}

export const DiagramEmbed = Node.create<DiagramEmbedOptions>({
  name: 'diagramEmbed',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addOptions() {
    return { readonly: false, onComment: undefined, nodeViewComponent: undefined };
  },

  addAttributes() {
    return {
      config: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-diagram') ?? '',
        renderHTML: (attributes) => ({ 'data-diagram': attributes.config }),
      },
      blockId: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-embed-block') ?? '',
        renderHTML: (attributes) => ({ 'data-embed-block': attributes.blockId }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'figure[data-diagram]' }];
  },

  renderHTML({ node }) {
    const config = parseDiagramConfig(node.attrs.config);
    return [
      'figure',
      {
        class: 'sl-md-diagram',
        'data-diagram': String(node.attrs.config ?? ''),
        'data-embed-block': String(node.attrs.blockId ?? ''),
        contenteditable: 'false',
      },
      ['figcaption', { class: 'sl-md-diagram__name' }, `流程图 · ${config.nodes.length} 个元素`],
    ];
  },

  addNodeView() {
    const component = this.options.nodeViewComponent;
    if (!component) return null;
    return VueNodeViewRenderer(component);
  },
});

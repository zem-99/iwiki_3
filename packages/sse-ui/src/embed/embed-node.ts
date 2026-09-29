/**
 * 富内容嵌入块的 Tiptap 节点定义（类型与语法工具见 embed-types.ts）。
 */
import { Node } from '@tiptap/core';
import { VueNodeViewRenderer } from '@tiptap/vue-3';
import RichEmbedView from './RichEmbedView.vue';
import { DEFAULT_EMBED_ATTRS, type EmbedAttrs } from './embed-types';

export interface RichEmbedOptions {
  readonly?: boolean;
  /** 块右键菜单里的「评论」：把块锚点交给宿主编辑器处理 */
  onComment?: (attrs: EmbedAttrs, blockId: string) => void;
  /** 「评论当页」（仅 PDF 渲染模式出现）：把当前页码连同块锚点交给宿主，发起页级评论 */
  onCommentPage?: (attrs: EmbedAttrs, blockId: string, page: number) => void;
  /** 嵌入 PDF 翻页时上报（滚轮/按键/按钮/放映统一入口），宿主据此切换页级评论卡 */
  onPageChange?: (blockId: string, page: number) => void;
  /**
   * 登记/注销本块的翻页接口：宿主点页级评论卡时按 blockId 调 go(page) 自动翻页。
   * nodeView 挂载即登记、卸载即注销；查看页同一时刻只有一个块编辑器实例，按块 id 键即无歧义。
   */
  registerViewer?: (blockId: string, api: { go: (page: number) => void }) => void;
  unregisterViewer?: (blockId: string) => void;
}

export const RichEmbed = Node.create<RichEmbedOptions>({
  name: 'richEmbed',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addOptions() {
    return {
      readonly: false,
      onComment: undefined,
      onCommentPage: undefined,
      onPageChange: undefined,
      registerViewer: undefined,
      unregisterViewer: undefined,
    };
  },

  addAttributes() {
    return {
      kind: {
        default: 'file',
        parseHTML: (element) => element.getAttribute('data-embed-kind') ?? 'file',
        renderHTML: (attributes) => ({ 'data-embed-kind': attributes.kind }),
      },
      fileId: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-embed-file') ?? '',
        renderHTML: (attributes) => ({ 'data-embed-file': attributes.fileId }),
      },
      srcFileId: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-embed-src') ?? '',
        renderHTML: (attributes) => ({ 'data-embed-src': attributes.srcFileId }),
      },
      name: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-embed-name') ?? '',
        renderHTML: (attributes) => ({ 'data-embed-name': attributes.name }),
      },
      mode: {
        default: 'card',
        parseHTML: (element) => element.getAttribute('data-embed-mode') ?? 'card',
        renderHTML: (attributes) => ({ 'data-embed-mode': attributes.mode }),
      },
      size: {
        default: 0,
        parseHTML: (element) => Number(element.getAttribute('data-embed-size') ?? 0) || 0,
        renderHTML: (attributes) => ({ 'data-embed-size': attributes.size }),
      },
      blockId: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-embed-block') ?? '',
        renderHTML: (attributes) => ({ 'data-embed-block': attributes.blockId }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'figure[data-embed-kind]' }];
  },

  renderHTML({ node }) {
    // 非 nodeView 场景（导出 HTML / 只读降级）下的静态呈现
    const attrs = node.attrs as EmbedAttrs;
    return [
      'figure',
      {
        class: 'sl-md-embed',
        'data-embed-kind': attrs.kind,
        'data-embed-file': attrs.fileId,
        'data-embed-src': attrs.srcFileId,
        'data-embed-name': attrs.name,
        'data-embed-mode': attrs.mode,
        'data-embed-size': attrs.size,
        'data-embed-block': attrs.blockId,
        contenteditable: 'false',
      },
      ['figcaption', { class: 'sl-md-embed__name' }, attrs.name || '附件'],
    ];
  },

  addNodeView() {
    return VueNodeViewRenderer(RichEmbedView);
  },
});

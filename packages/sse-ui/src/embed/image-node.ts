/**
 * 图片节点扩展：在原生 Tiptap Image 之上挂一个 nodeView，
 * 使图片块拥有与 PPT/PDF/HTML/附件块一致的「右键气泡 → 评论」能力；
 * 并入 master 的 caption 属性（图注，存成 img 上的 data-caption），
 * 图注的显示由 caption-widgets.ts 的 widget 装饰负责（编辑器与只读端同一套）。
 *
 * 节点名仍是 `image`（继承而来），所以：
 * - Markdown 投影不变（仍是 ![alt](src)，但需要 md-html 识别 nodeView 的包装层，见 blockToMd）；
 * - 只读渲染器（SlDocViewer 用 CaptionImage，同为 Image + caption 属性）与编辑器 schema 仍兼容。
 * - renderHTML 只输出纯 <img>（不加 figure/figcaption）：ProseMirror 会把 figcaption
 *   当成 schema 之外的意外内容，干扰选中与反序列化（见 caption-image.ts 的说明）。
 */
import Image from '@tiptap/extension-image';
import { VueNodeViewRenderer } from '@tiptap/vue-3';
import SlImageNodeView from './SlImageNodeView.vue';

export interface EmbedImageOptions {
  /** 原生 Image 的选项（透传，保持 configure 参数一致） */
  inline?: boolean;
  allowBase64?: boolean;
  /** 右键「评论这张图片」：把块锚点交给宿主编辑器 */
  onComment?: (payload: { name: string; blockId: string }) => void;
}

export const EmbedImage = Image.extend<EmbedImageOptions>({
  addOptions() {
    return {
      ...this.parent?.(),
      inline: false,
      allowBase64: false,
      onComment: undefined,
    };
  },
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
  addNodeView() {
    return VueNodeViewRenderer(SlImageNodeView);
  },
});

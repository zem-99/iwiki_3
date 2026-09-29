/**
 * 图片节点扩展：在原生 Tiptap Image 之上挂一个 nodeView，
 * 使图片块拥有与 PPT/PDF/HTML/附件块一致的「右键气泡 → 评论」能力。
 *
 * 节点名仍是 `image`（继承而来），所以：
 * - Markdown 投影不变（仍是 ![alt](src)，但需要 md-html 识别 nodeView 的包装层，见 blockToMd）；
 * - 只读渲染器（SlDocViewer 用原生 Image）与编辑器 schema 仍兼容。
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
  addNodeView() {
    return VueNodeViewRenderer(SlImageNodeView);
  },
});

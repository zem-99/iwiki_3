import { Node, mergeAttributes } from '@tiptap/core';
import type { DOMOutputSpec } from '@tiptap/pm/model';

export type VideoEmbedRenderMode = {
  readonly?: boolean;
};

export function renderVideoEmbedNodeHtml(
  videoID: number,
  { readonly = false, caption = '' }: VideoEmbedRenderMode & { caption?: string } = {},
): DOMOutputSpec | null {
  if (!Number.isInteger(videoID) || videoID <= 0) return null;

  if (readonly) {
    const iframe: DOMOutputSpec = [
      'iframe',
      {
        class: 'sl-md-video-embed',
        src: `https://ssemarket.cn/embed/video/${videoID}`,
        title: `SSE Market 视频 ${videoID}`,
        loading: 'lazy',
        sandbox: 'allow-scripts allow-same-origin allow-presentation allow-popups',
        allow: 'fullscreen; picture-in-picture',
        referrerpolicy: 'strict-origin-when-cross-origin',
      },
    ];
    // 阅读态：有视频注就包成 figure，图注显示在播放器下方
    const cap = caption.trim();
    if (!cap) return iframe;
    return [
      'figure',
      { class: 'sl-md-figure sl-md-figure--video' },
      iframe,
      ['figcaption', { class: 'sl-md-figure__cap', contenteditable: 'false' }, cap],
    ];
  }

  return [
    'figure',
    mergeAttributes(
      {
        class: 'sl-md-video-card',
        contenteditable: 'false',
        'data-video-id': videoID,
      },
    ),
    ['span', { class: 'sl-md-video-card__icon', 'aria-hidden': 'true' }, '▶'],
    [
      'span',
      { class: 'sl-md-video-card__body' },
      ['strong', {}, `集市视频 #${videoID}`],
      ['small', {}, '阅读页加载播放器'],
    ],
  ];
}

export const VideoEmbed = Node.create<VideoEmbedRenderMode & { renderCaption?: boolean }>({
  name: 'videoEmbed',
  group: 'block',
  atom: true,
  selectable: true,

  addOptions() {
    return { readonly: false, renderCaption: true };
  },

  addAttributes() {
    return {
      videoID: {
        default: null,
        parseHTML: (element) => Number(element.getAttribute('data-video-id')),
        renderHTML: (attributes) => ({ 'data-video-id': attributes.videoID }),
      },
      /** 视频注：与图注 / 表注同一套观感，显示在播放器下方居中 */
      caption: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-caption'),
        renderHTML: (attributes) =>
          attributes.caption ? { 'data-caption': attributes.caption } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'figure[data-video-id]' }];
  },

  renderHTML({ node }) {
    return (
      renderVideoEmbedNodeHtml(Number(node.attrs.videoID), {
        ...this.options,
        caption: this.options.renderCaption ? String(node.attrs.caption ?? '') : '',
      }) ?? [
        'figure',
        { class: 'sl-md-video-card', contenteditable: 'false', 'data-video-id': '' },
      ]
    );
  },
});

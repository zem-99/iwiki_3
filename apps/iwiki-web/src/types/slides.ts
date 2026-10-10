/**
 * 演示文稿（PPT）数据模型 v2：元素级自由画布（参考 PPTist 的元素模型）。
 *
 * 坐标单位是「画布逻辑 pt」：16:9 画布为 1000×562.5，4:3 为 1000×750，
 * 渲染时按实际宽度等比缩放，保证编辑所见 = 放映所见 = 阅读所见。
 */

export type SlideSize = '16_9' | '4_3';

/** 画布逻辑尺寸（pt） */
export const SLIDE_BASE_SIZE: Record<SlideSize, { width: number; height: number }> = {
  '16_9': { width: 1000, height: 562.5 },
  '4_3': { width: 1000, height: 750 },
};

export type SlideAlign = 'left' | 'center' | 'right' | 'justify';

/**
 * 文字片段：样式作用在「选中的那几个字」上（荧光笔 / 字体颜色 / 粗斜下删）。
 * 渲染优先级：片段样式 > 元素级样式 > 画布默认——即「全页兜底 → 整框 → 选中文字」三层。
 */
export interface SlideTextSegment {
  text: string;
  color?: string;
  highlight?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
}

/** 段落：段内是若干片段，段自身可带对齐（行级对齐，覆盖元素级） */
export interface SlideParagraph {
  segments: SlideTextSegment[];
  align?: SlideAlign;
}

export interface SlideElement {
  id: string;
  type: 'text' | 'image' | 'shape';
  x: number;
  y: number;
  w: number;
  h: number;
  rotate?: number;
  /* ---- text ---- */
  text?: string;
  fontFace?: string;
  fontSize?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  align?: SlideAlign;
  /** 荧光笔：整个文本块的底色（黄/绿/红/蓝）——整框兜底，被片段级覆盖 */
  highlight?: string;
  lineHeight?: number;
  /**
   * 富文本片段（有它就以它为准；text 仍作为纯文本投影保留）。
   * 旧数据没有这个字段，渲染时按 text 拆成单片段，无需迁移。
   */
  paragraphs?: SlideParagraph[];
  /* ---- image ---- */
  src?: string;
  /* ---- shape ---- */
  shape?: 'rect' | 'ellipse' | 'triangle';
  fill?: string;
  outlineColor?: string;
  outlineWidth?: number;
}

export type SlideTransitionType =
  | 'none'
  | 'smooth'
  | 'fade'
  | 'push'
  | 'wipe'
  | 'shape'
  | 'dissolve'
  | 'ripple';

export interface SlideTransition {
  type: SlideTransitionType;
  duration?: number;
}

export interface Slide {
  id: string;
  layout: string;
  /** 页面背景色（空 = 模板默认白） */
  background?: { color?: string };
  elements: SlideElement[];
  transition?: SlideTransition;
}

export interface SlidesConfig {
  version: 2;
  size: SlideSize;
  slides: Slide[];
}

export function newSlideId(): string {
  return `slide-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function newElementId(): string {
  return `el-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function emptySlide(layout = 'titleContent'): Slide {
  return { id: newSlideId(), layout, elements: [] };
}

/** v2 默认配置（新建 PPT 的初始内容：一页标题版式） */
export function defaultSlidesConfig(): SlidesConfig {
  const slide: Slide = {
    ...emptySlide('titleSlide'),
    elements: [
      {
        id: newElementId(),
        type: 'text',
        x: 120,
        y: 180,
        w: 760,
        h: 90,
        text: '单击此处添加标题',
        fontSize: 44,
        bold: true,
        align: 'left',
      },
      {
        id: newElementId(),
        type: 'text',
        x: 120,
        y: 290,
        w: 760,
        h: 50,
        text: '单击此处输入副标题',
        fontSize: 20,
        align: 'left',
      },
    ],
  };
  return { version: 2, size: '16_9', slides: [slide] };
}

/** 读取任意来源的 slides 配置：v2 直通，缺字段补默认值，旧 v1（标题/正文）自动迁移 */
export function parseSlidesConfig(raw: Record<string, unknown> | undefined): SlidesConfig {
  const version = Number(raw?.version ?? 0);
  const size: SlideSize = raw?.size === '4_3' ? '4_3' : '16_9';
  const list = Array.isArray(raw?.slides) ? (raw!.slides as Record<string, unknown>[]) : [];
  if (!list.length) return defaultSlidesConfig();

  if (version >= 2) {
    return {
      version: 2,
      size,
      slides: list.map((item) => ({
        id: String(item.id ?? newSlideId()),
        layout: String(item.layout ?? 'blank'),
        background:
          item.background && typeof item.background === 'object'
            ? { color: String((item.background as Record<string, unknown>).color ?? '') || undefined }
            : undefined,
        elements: (Array.isArray(item.elements) ? item.elements : []).map(parseElement),
        transition:
          item.transition && typeof item.transition === 'object'
            ? {
                type: String((item.transition as Record<string, unknown>).type ?? 'none') as SlideTransitionType,
                duration: Number((item.transition as Record<string, unknown>).duration ?? 500) || 500,
              }
            : undefined,
      })),
    };
  }

  // ---- 旧 v1（{title, body, images}）迁移成文本/图片元素 ----
  return {
    version: 2,
    size,
    slides: list.map((item) => {
      const elements: SlideElement[] = [];
      const title = String(item.title ?? '');
      const body = String(item.body ?? '');
      if (title) {
        elements.push({
          id: newElementId(),
          type: 'text',
          x: 80,
          y: 60,
          w: 840,
          h: 80,
          text: title,
          fontSize: 40,
          bold: true,
          align: 'left',
        });
      }
      if (body) {
        elements.push({
          id: newElementId(),
          type: 'text',
          x: 80,
          y: 170,
          w: 840,
          h: 220,
          text: body,
          fontSize: 18,
          align: 'left',
        });
      }
      const images = Array.isArray(item.images) ? item.images.map(String).filter(Boolean) : [];
      let imageY = 410;
      for (const src of images) {
        elements.push({
          id: newElementId(),
          type: 'image',
          x: 80,
          y: imageY,
          w: 260,
          h: 140,
          src,
        });
        imageY += 150;
      }
      return { id: String(item.id ?? newSlideId()), layout: 'titleContent', elements };
    }),
  };
}

function parseElement(item: Record<string, unknown>): SlideElement {
  const type = String(item.type ?? 'text');
  const base = {
    id: String(item.id ?? newElementId()),
    type: (type === 'image' || type === 'shape' ? type : 'text') as SlideElement['type'],
    x: Number(item.x ?? 0) || 0,
    y: Number(item.y ?? 0) || 0,
    w: Number(item.w ?? 200) || 200,
    h: Number(item.h ?? 60) || 60,
  };
  const el: SlideElement = { ...base };
  if (type === 'text') {
    el.text = String(item.text ?? '');
    if (Array.isArray(item.paragraphs)) {
      const paragraphs: SlideParagraph[] = (item.paragraphs as Record<string, unknown>[]).map((p) => {
        const segments: SlideTextSegment[] = (Array.isArray(p.segments) ? (p.segments as Record<string, unknown>[]) : [])
          .map((seg) => {
            const seg2: SlideTextSegment = { text: String(seg.text ?? '') };
            if (seg.color) seg2.color = String(seg.color);
            if (seg.highlight) seg2.highlight = String(seg.highlight);
            if (seg.bold) seg2.bold = true;
            if (seg.italic) seg2.italic = true;
            if (seg.underline) seg2.underline = true;
            if (seg.strike) seg2.strike = true;
            return seg2;
          });
        const para: SlideParagraph = { segments };
        if ((['left', 'center', 'right', 'justify'] as const).includes(p.align as SlideAlign)) {
          para.align = p.align as SlideAlign;
        }
        return para;
      });
      if (paragraphs.length) el.paragraphs = paragraphs;
    }
    el.fontFace = String(item.fontFace ?? '') || undefined;
    el.fontSize = Number(item.fontSize ?? 18) || 18;
    el.color = String(item.color ?? '') || undefined;
    el.bold = Boolean(item.bold);
    el.italic = Boolean(item.italic);
    el.underline = Boolean(item.underline);
    el.strike = Boolean(item.strike);
    el.align = (['left', 'center', 'right', 'justify'] as const).includes(item.align as SlideAlign)
      ? (item.align as SlideAlign)
      : 'left';
    el.highlight = String(item.highlight ?? '') || undefined;
    el.lineHeight = Number(item.lineHeight ?? 1.4) || 1.4;
  } else if (type === 'image') {
    el.src = String(item.src ?? '');
  } else {
    el.shape = (['rect', 'ellipse', 'triangle'] as const).includes(item.shape as 'rect')
      ? (item.shape as 'rect' | 'ellipse' | 'triangle')
      : 'rect';
    el.fill = String(item.fill ?? '#dbe4ff');
    el.outlineColor = String(item.outlineColor ?? '') || undefined;
    el.outlineWidth = Number(item.outlineWidth ?? 0) || 0;
  }
  return el;
}

/** 段落 → 纯文本（段间用 \n） */
export function paragraphsToText(paragraphs: SlideParagraph[]): string {
  return paragraphs.map((p) => p.segments.map((s) => s.text).join('')).join('\n');
}

/** 纯文本 → 段落结构（旧数据渲染 / 进入编辑时初始化用） */
export function textToParagraphs(text: string): SlideParagraph[] {
  const lines = (text ?? '').split('\n');
  return (lines.length ? lines : ['']).map((line) => ({ segments: [{ text: line }] }));
}

/** 取元素的纯文本（paragraphs 优先，保证与渲染一致） */
export function elementText(el: SlideElement): string {
  if (el.type !== 'text') return '';
  if (el.paragraphs?.length) return paragraphsToText(el.paragraphs);
  return el.text ?? '';
}

/** 渲染用段落：至少一段，保证旧数据也能直接渲染 */
export function elementParagraphs(el: SlideElement): SlideParagraph[] {
  if (el.type !== 'text') return [];
  if (el.paragraphs?.length) return el.paragraphs;
  return textToParagraphs(el.text ?? '');
}

/** 每页的 Markdown 投影：标题 + 正文 + 图片（供检索 / RAG / 导出） */
export function slidesToMarkdown(config: SlidesConfig): string {
  return config.slides
    .map((slide, index) => {
      const texts = slide.elements.filter((el) => el.type === 'text' && elementText(el).trim());
      const title = (texts[0] ? elementText(texts[0]).trim() : '') || `第 ${index + 1} 页`;
      const parts = [`## ${title}`];
      const rest = texts.slice(1).map((el) => elementText(el).trim()).filter(Boolean);
      if (rest.length) parts.push(rest.join('\n'));
      const images = slide.elements.filter((el) => el.type === 'image' && el.src);
      if (images.length) parts.push(images.map((el) => `![](${el.src})`).join('\n'));
      return parts.join('\n\n');
    })
    .join('\n\n');
}

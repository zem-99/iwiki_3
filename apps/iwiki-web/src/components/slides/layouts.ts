/**
 * 幻灯片版式（对标 WPS 的前十一种）：应用版式 = 用占位元素重建当前页。
 * 占位元素就是普通文本/形状元素，用户直接在上面改字。
 */
import type { Slide, SlideElement } from '@/types/slides';
import { newElementId, newSlideId } from '@/types/slides';

export interface SlideLayout {
  key: string;
  label: string;
  /** 缩略示意图：占位框（x,y,w,h 按百分比） */
  preview: { x: number; y: number; w: number; h: number }[];
  build: (size: { width: number; height: number }) => SlideElement[];
}

function textEl(partial: Partial<SlideElement> & { x: number; y: number; w: number; h: number; text: string }): SlideElement {
  return {
    id: newElementId(),
    type: 'text',
    fontSize: 18,
    align: 'left',
    ...partial,
  } as SlideElement;
}

export const SLIDE_LAYOUTS: SlideLayout[] = [
  {
    key: 'titleSlide',
    label: '标题幻灯片',
    preview: [
      { x: 20, y: 34, w: 60, h: 12 },
      { x: 28, y: 52, w: 44, h: 8 },
    ],
    build: (s) => [
      textEl({ x: s.width * 0.12, y: s.height * 0.32, w: s.width * 0.76, h: 90, text: '单击此处添加标题', fontSize: 44, bold: true }),
      textEl({ x: s.width * 0.2, y: s.height * 0.32 + 120, w: s.width * 0.6, h: 50, text: '单击此处输入副标题', fontSize: 20 }),
    ],
  },
  {
    key: 'titleContent',
    label: '标题和内容',
    preview: [
      { x: 8, y: 8, w: 84, h: 12 },
      { x: 8, y: 26, w: 84, h: 60 },
    ],
    build: (s) => [
      textEl({ x: s.width * 0.08, y: s.height * 0.09, w: s.width * 0.84, h: 70, text: '单击此处添加标题', fontSize: 32, bold: true }),
      textEl({ x: s.width * 0.08, y: s.height * 0.27, w: s.width * 0.84, h: s.height * 0.6, text: '单击此处添加正文', fontSize: 18, lineHeight: 1.6 }),
    ],
  },
  {
    key: 'sectionHeader',
    label: '节标题',
    preview: [
      { x: 20, y: 40, w: 60, h: 14 },
    ],
    build: (s) => [
      textEl({ x: s.width * 0.15, y: s.height * 0.4, w: s.width * 0.7, h: 90, text: '单击此处添加节标题', fontSize: 40, bold: true }),
    ],
  },
  {
    key: 'twoContent',
    label: '两栏内容',
    preview: [
      { x: 8, y: 8, w: 84, h: 12 },
      { x: 8, y: 26, w: 40, h: 60 },
      { x: 52, y: 26, w: 40, h: 60 },
    ],
    build: (s) => [
      textEl({ x: s.width * 0.08, y: s.height * 0.09, w: s.width * 0.84, h: 70, text: '单击此处添加标题', fontSize: 32, bold: true }),
      textEl({ x: s.width * 0.08, y: s.height * 0.27, w: s.width * 0.4, h: s.height * 0.6, text: '左栏内容', fontSize: 18 }),
      textEl({ x: s.width * 0.52, y: s.height * 0.27, w: s.width * 0.4, h: s.height * 0.6, text: '右栏内容', fontSize: 18 }),
    ],
  },
  {
    key: 'comparison',
    label: '比较',
    preview: [
      { x: 8, y: 8, w: 84, h: 12 },
      { x: 8, y: 26, w: 40, h: 8 },
      { x: 52, y: 26, w: 40, h: 8 },
      { x: 8, y: 38, w: 40, h: 48 },
      { x: 52, y: 38, w: 40, h: 48 },
    ],
    build: (s) => [
      textEl({ x: s.width * 0.08, y: s.height * 0.09, w: s.width * 0.84, h: 70, text: '单击此处添加标题', fontSize: 32, bold: true }),
      textEl({ x: s.width * 0.08, y: s.height * 0.26, w: s.width * 0.4, h: 44, text: '此标题', fontSize: 20, bold: true }),
      textEl({ x: s.width * 0.52, y: s.height * 0.26, w: s.width * 0.4, h: 44, text: '彼标题', fontSize: 20, bold: true }),
      textEl({ x: s.width * 0.08, y: s.height * 0.38, w: s.width * 0.4, h: s.height * 0.5, text: '单击此处添加正文', fontSize: 16 }),
      textEl({ x: s.width * 0.52, y: s.height * 0.38, w: s.width * 0.4, h: s.height * 0.5, text: '单击此处添加正文', fontSize: 16 }),
    ],
  },
  {
    key: 'titleOnly',
    label: '仅标题',
    preview: [
      { x: 8, y: 8, w: 84, h: 12 },
    ],
    build: (s) => [
      textEl({ x: s.width * 0.08, y: s.height * 0.09, w: s.width * 0.84, h: 70, text: '单击此处添加标题', fontSize: 32, bold: true }),
    ],
  },
  {
    key: 'blank',
    label: '空白',
    preview: [],
    build: () => [],
  },
  {
    key: 'picTitle',
    label: '图片与标题',
    preview: [
      { x: 8, y: 8, w: 50, h: 74 },
      { x: 62, y: 20, w: 30, h: 20 },
    ],
    build: (s) => [
      {
        id: newElementId(),
        type: 'shape',
        shape: 'rect',
        x: s.width * 0.08,
        y: s.height * 0.12,
        w: s.width * 0.5,
        h: s.height * 0.72,
        fill: '#eef1f7',
        outlineColor: '#c9d3e4',
        outlineWidth: 1,
      },
      textEl({ x: s.width * 0.62, y: s.height * 0.16, w: s.width * 0.3, h: 80, text: '单击此处添加标题', fontSize: 24, bold: true }),
      textEl({ x: s.width * 0.62, y: s.height * 0.34, w: s.width * 0.3, h: s.height * 0.4, text: '图片说明文字', fontSize: 16 }),
    ],
  },
  {
    key: 'vertTitleText',
    label: '竖排标题与文本',
    preview: [
      { x: 8, y: 8, w: 20, h: 74 },
      { x: 32, y: 8, w: 60, h: 74 },
    ],
    build: (s) => [
      textEl({ x: s.width * 0.08, y: s.height * 0.1, w: s.width * 0.18, h: s.height * 0.76, text: '标题', fontSize: 26, bold: true }),
      textEl({ x: s.width * 0.32, y: s.height * 0.1, w: s.width * 0.6, h: s.height * 0.76, text: '单击此处添加正文', fontSize: 18, lineHeight: 1.6 }),
    ],
  },
  {
    key: 'content',
    label: '内容',
    preview: [
      { x: 8, y: 8, w: 84, h: 80 },
    ],
    build: (s) => [
      textEl({ x: s.width * 0.08, y: s.height * 0.1, w: s.width * 0.84, h: s.height * 0.76, text: '单击此处添加内容', fontSize: 20, lineHeight: 1.6 }),
    ],
  },
  {
    key: 'endSlide',
    label: '末尾幻灯片',
    preview: [
      { x: 30, y: 42, w: 40, h: 14 },
    ],
    build: (s) => [
      textEl({ x: s.width * 0.25, y: s.height * 0.42, w: s.width * 0.5, h: 90, text: '谢谢观看', fontSize: 44, bold: true, align: 'center' }),
    ],
  },
];

export function getLayout(key: string): SlideLayout {
  return SLIDE_LAYOUTS.find((item) => item.key === key) ?? SLIDE_LAYOUTS[1]!;
}

/** 应用版式：用版式占位元素替换当前页全部元素 */
export function applyLayout(slide: Slide, layoutKey: string, size: { width: number; height: number }): Slide {
  return {
    ...slide,
    layout: layoutKey,
    elements: getLayout(layoutKey).build(size),
  };
}

/** 新建某版式的空页 */
export function createSlideWithLayout(layoutKey: string, size: { width: number; height: number }): Slide {
  return { id: newSlideId(), layout: layoutKey, elements: getLayout(layoutKey).build(size) };
}

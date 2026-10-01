/**
 * 设计模板（对标 WPS「设计」标签页里的通用模板）：
 * 每套模板 = 背景色 + 标题色 + 正文色 + 主色，应用时统一刷新全篇配色。
 */
export interface SlideTemplate {
  key: string;
  label: string;
  /** 缩略图色块（用于设计面板里的预览） */
  swatch: [string, string, string];
  background: string;
  titleColor: string;
  bodyColor: string;
  accent: string;
}

export const SLIDE_TEMPLATES: SlideTemplate[] = [
  {
    key: 'minimal',
    label: '极简办公通用',
    swatch: ['#ffffff', '#1f2937', '#c0392b'],
    background: '#ffffff',
    titleColor: '#1f2937',
    bodyColor: '#374151',
    accent: '#c0392b',
  },
  {
    key: 'study',
    label: '学习汇报',
    swatch: ['#eef7ff', '#14507d', '#2f7fbf'],
    background: '#f5faff',
    titleColor: '#14507d',
    bodyColor: '#33506b',
    accent: '#2f7fbf',
  },
  {
    key: 'simple',
    label: '简约通用',
    swatch: ['#ffffff', '#123a63', '#2b6cb0'],
    background: '#ffffff',
    titleColor: '#123a63',
    bodyColor: '#2d3748',
    accent: '#2b6cb0',
  },
  {
    key: 'ink',
    label: '水墨中国风',
    swatch: ['#f7f5f0', '#2b2b2b', '#8b5e3c'],
    background: '#f7f5f0',
    titleColor: '#2b2b2b',
    bodyColor: '#4a4a4a',
    accent: '#8b5e3c',
  },
  {
    key: 'business',
    label: '商务办公',
    swatch: ['#f1f5fb', '#0f2c4d', '#1f6feb'],
    background: '#f1f5fb',
    titleColor: '#0f2c4d',
    bodyColor: '#33415c',
    accent: '#1f6feb',
  },
  {
    key: 'party',
    label: '党政通用',
    swatch: ['#fdf3f2', '#9e1f1a', '#c0392b'],
    background: '#fdf6f5',
    titleColor: '#9e1f1a',
    bodyColor: '#4a3b38',
    accent: '#c0392b',
  },
];

export function getTemplate(key: string): SlideTemplate | undefined {
  return SLIDE_TEMPLATES.find((item) => item.key === key);
}

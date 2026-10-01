/**
 * PPT 编辑器共享常量：画布尺寸换算、字体/字号档位、荧光笔与形状预设。
 * 字体档位与行内字体（INLINE_FONTS）同源，保证与站点其他编辑器一致。
 */
import type { SlideAlign, SlideSize } from '@/types/slides';

export const SLIDE_FONTS = [
  { value: '', label: '微软雅黑 (正文)' },
  { value: 'yahei', label: '微软雅黑' },
  { value: 'kai', label: '楷体' },
  { value: 'song', label: '宋体' },
  { value: 'hei', label: '黑体' },
  { value: 'tencent', label: '腾讯体' },
] as const;

/** 字号档位（对标 WPS：8–96） */
export const SLIDE_FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96];

/** 荧光笔四色（半透明覆盖感） */
export const SLIDE_HIGHLIGHTS = [
  { value: 'rgba(255, 230, 0, 0.55)', label: '黄色荧光笔' },
  { value: 'rgba(80, 220, 100, 0.45)', label: '绿色荧光笔' },
  { value: 'rgba(255, 90, 90, 0.45)', label: '红色荧光笔' },
  { value: 'rgba(80, 150, 255, 0.45)', label: '蓝色荧光笔' },
] as const;

export const SLIDE_ALIGNS: { value: SlideAlign; label: string; icon: string }[] = [
  { value: 'left', label: '左对齐', icon: 'M3 6h18M3 10h12M3 14h18M3 18h9' },
  { value: 'center', label: '居中对齐', icon: 'M3 6h18M7 10h10M3 14h18M8 18h8' },
  { value: 'right', label: '右对齐', icon: 'M3 6h18M9 10h12M3 14h18M12 18h9' },
  { value: 'justify', label: '两端对齐', icon: 'M3 6h18M3 10h18M3 14h18M3 18h18' },
];

export const SLIDE_SHAPES = [
  { value: 'rect', label: '矩形' },
  { value: 'ellipse', label: '圆形' },
  { value: 'triangle', label: '三角形' },
] as const;

/** 字体档位对应的 CSS font-family（与 iwiki-theme 的 data-doc-font 同栈） */
export const SLIDE_FONT_STACK: Record<string, string> = {
  yahei: "'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', sans-serif",
  kai: "'Kaiti SC', 'STKaiti', KaiTi, '楷体', serif",
  song: "'Songti SC', 'STSong', SimSun, '宋体', serif",
  hei: "'SimHei', 'Heiti SC', 'Noto Sans SC', sans-serif",
  tencent: "'Tencent Sans W7', 'Inter', 'PingFang SC', sans-serif",
};

export function slideFontCss(fontFace?: string): string {
  if (!fontFace) return "'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', sans-serif";
  return SLIDE_FONT_STACK[fontFace] ?? "'Microsoft YaHei', 'PingFang SC', sans-serif";
}

/** 颜色规范化：统一成浏览器计算后的写法（rgb/rgba），便于「再点同色即取消」的比较 */
export function normalizeColor(value: string): string {
  if (!value) return '';
  const probe = document.createElement('span');
  probe.style.color = value;
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return computed || value;
}

export function slideAspect(size: SlideSize): string {
  return size === '4_3' ? '4 / 3' : '16 / 9';
}

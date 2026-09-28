/**
 * 幻灯片切换效果（对标 WPS「切换」标签页）：
 * 全部用 CSS animation 实现，放映时把动画类挂到「新进入的那一页」上。
 * 预览复用同一份定义（面板里的小画布播放当前页）。
 */
import type { SlideTransitionType } from '@/types/slides';

export interface TransitionDef {
  key: SlideTransitionType;
  label: string;
  /** 缩略示意图上的小图形样式 */
  icon: 'none' | 'slide' | 'fade' | 'push' | 'wipe' | 'shape' | 'dissolve' | 'ripple';
  css: string;
  /** 进入动画的 keyframes 名称（与 css 里定义的一致） */
  animation: string;
}

export const SLIDE_TRANSITIONS: TransitionDef[] = [
  { key: 'none', label: '无切换', icon: 'none', css: '', animation: 'none' },
  {
    key: 'smooth',
    label: '平滑',
    icon: 'slide',
    css: `@keyframes sl-trans-smooth { from { transform: translateX(6%); opacity: .4 } to { transform: none; opacity: 1 } }`,
    animation: 'sl-trans-smooth',
  },
  {
    key: 'fade',
    label: '淡出',
    icon: 'fade',
    css: `@keyframes sl-trans-fade { from { opacity: 0 } to { opacity: 1 } }`,
    animation: 'sl-trans-fade',
  },
  {
    key: 'push',
    label: '切出',
    icon: 'push',
    css: `@keyframes sl-trans-push { from { transform: translateX(100%) } to { transform: none } }`,
    animation: 'sl-trans-push',
  },
  {
    key: 'wipe',
    label: '擦除',
    icon: 'wipe',
    css: `@keyframes sl-trans-wipe { from { clip-path: inset(0 100% 0 0) } to { clip-path: inset(0) } }`,
    animation: 'sl-trans-wipe',
  },
  {
    key: 'shape',
    label: '形状',
    icon: 'shape',
    css: `@keyframes sl-trans-shape { from { clip-path: circle(0% at 50% 50%) } to { clip-path: circle(120% at 50% 50%) } }`,
    animation: 'sl-trans-shape',
  },
  {
    key: 'dissolve',
    label: '溶解',
    icon: 'dissolve',
    css: `@keyframes sl-trans-dissolve { from { opacity: 0; filter: blur(6px) } 50% { opacity: .6 } to { opacity: 1; filter: none } }`,
    animation: 'sl-trans-dissolve',
  },
  {
    key: 'ripple',
    label: '涟漪',
    icon: 'ripple',
    css: `@keyframes sl-trans-ripple { from { clip-path: circle(0% at 90% 90%) } to { clip-path: circle(150% at 90% 90%) } }`,
    animation: 'sl-trans-ripple',
  },
];

export function getTransition(key: string | undefined): TransitionDef {
  return SLIDE_TRANSITIONS.find((item) => item.key === key) ?? SLIDE_TRANSITIONS[0]!;
}

/** 全部切换动画的 CSS 文本：注入一次即可（编辑器与放映共用） */
export const SLIDE_TRANSITION_CSS = SLIDE_TRANSITIONS.map((item) => item.css)
  .filter(Boolean)
  .join('\n');

export function transitionStyle(type: string | undefined, duration = 500): Record<string, string> {
  const def = getTransition(type);
  if (!def.animation || def.animation === 'none') return {};
  return {
    animation: `${def.animation} ${Math.max(150, duration)}ms var(--iwiki-ease, cubic-bezier(0.4, 0, 0.2, 1)) both`,
  };
}

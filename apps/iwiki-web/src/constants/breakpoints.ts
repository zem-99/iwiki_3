/**
 * 全局断点（唯一权威来源）。
 *
 * 规则：
 * - 布局用两档：≤640 手机、641-900 窄屏（平板竖屏 / 窄桌面窗口），>900 桌面。
 * - 新代码一律引用这里的常量或 iwiki-theme.css 的同名 CSS 变量，禁止再手写新断点值。
 * - 交互分支（长按、hover 常显等）不要用屏宽判断，用 useIsTouch()
 *   —— `(hover: none) and (pointer: coarse)`，与屏宽是两个独立维度。
 */
export const BREAKPOINT_PHONE = 640;
export const BREAKPOINT_NARROW = 900;

export const PHONE_QUERY = `(max-width: ${BREAKPOINT_PHONE}px)`;
export const NARROW_QUERY = `(max-width: ${BREAKPOINT_NARROW}px)`;

/** 触屏设备判定：无 hover 能力 + 粗指针（手指）。触屏笔记本（有鼠标）不会命中。 */
export const TOUCH_QUERY = '(hover: none) and (pointer: coarse)';

/** 把弹层(锚定定位)钳制在视口内：返回调整后的 left/top，确保完全可见 */
export interface ClampToViewportOptions {
  /** 与屏幕边缘保持的最小留白（px） */
  margin?: number;
}

export function clampPopupToViewport(
  left: number,
  top: number,
  width: number,
  height: number,
  options: ClampToViewportOptions = {}
): { left: number; top: number } {
  const margin = options.margin ?? 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  return {
    left: Math.min(Math.max(margin, left), Math.max(margin, vw - width - margin)),
    top: Math.min(Math.max(margin, top), Math.max(margin, vh - height - margin)),
  };
}

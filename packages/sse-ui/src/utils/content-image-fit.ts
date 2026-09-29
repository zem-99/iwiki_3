/**
 * 正文图片尺寸适配：大图缩到通栏、小图最多放大到原宽 120%、一律水平居中。
 *
 * 这条规则 CSS 表达不出来——浏览器没有「按图片原始宽度决定放大上限」的能力，
 * `max-width:100%` 只能让大图通栏，却管不了小图该放大多少。所以宽度在这里
 * 按 `naturalWidth` 算好写成内联样式；`tokens.css` 里的 `max-width:100%` 保留
 * 作为兜底，保证没有 JS（或图片尚未加载）时大图仍然通栏、小图不被拉伸。
 *
 * 只处理块级图片：行内小图标（display 为 inline / inline-block）原样保留。
 */

/** 小图允许的最大放大倍数 */
const MAX_UPSCALE = 1.2;

function applyFit(img: HTMLImageElement, containerWidth: number): void {
  if (!img.naturalWidth || !containerWidth) return;
  const display = window.getComputedStyle(img).display;
  if (display === 'inline' || display === 'inline-block') return;
  const target = Math.min(containerWidth, Math.round(img.naturalWidth * MAX_UPSCALE));
  img.style.width = `${target}px`;
  img.style.maxWidth = '100%';
  img.style.height = 'auto';
}

/**
 * 让 root 内所有正文图片按规则适配，并在容器宽度变化 / 图片懒加载完成时重算。
 * @returns 清理函数（卸载时调用，移除事件与观察者）
 */
export function fitContentImages(root: HTMLElement | null): () => void {
  const noop = () => undefined;
  if (!root || typeof window === 'undefined') return noop;

  const run = () => {
    const width = root.clientWidth;
    if (!width) return;
    root.querySelectorAll('img').forEach((img) => {
      if (img.isConnected && img.naturalWidth) applyFit(img, width);
    });
  };

  // 懒加载的图此刻还没有 naturalWidth；load 不冒泡，只能在捕获阶段接住
  const onLoad = (event: Event) => {
    const img = event.target as HTMLImageElement | null;
    if (img?.isConnected) applyFit(img, root.clientWidth);
  };
  root.addEventListener('load', onLoad, true);

  // 首帧：v-html / Tiptap 挂载后的第一次排版
  requestAnimationFrame(run);

  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => run());
    observer.observe(root);
  } else {
    window.addEventListener('resize', run);
  }

  return () => {
    root.removeEventListener('load', onLoad, true);
    observer?.disconnect();
    if (!observer) window.removeEventListener('resize', run);
  };
}

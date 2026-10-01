import { computed, onBeforeUnmount, onMounted, ref, type CSSProperties, type Ref } from 'vue';

/**
 * 简历照片自适应大小。
 *
 * 照片是绝对定位在抬头右上的，抬头的高度原本要按照片的固定高度留——照片固定 98×128，
 * 而「姓名 + 联系方式」通常只有 50~70px 高，于是照片下面空出一条几十像素的空白带，
 * 照片底边离第一条分区横线很远，看起来头顶被撑开了。
 *
 * 这里按抬头文字的实际高度给照片定尺寸：
 *   - 显示高度 = 文字块高度 × 2，夹在 104~132px（单行联系方式约 104px，两行到顶 132px，
 *     大致就是「姓名 + 联系方式」那一块的高度再高一点点，不会小到看着像缩略图）；
 *   - 显示宽度 = 高度 × 原图宽高比（不拉伸、不裁切），最宽 120px；
 *   - 宽高比在图片 load 后从 naturalWidth/naturalHeight 取；编辑器没照片时按 3:4 估。
 *
 * 尺寸通过 CSS 变量交给样式（--resume-photo-h / -w），阅读端、编辑端共用。
 */
const RATIO = 2;
const MIN_HEIGHT = 104;
const MAX_HEIGHT = 132;
const MAX_WIDTH = 120;
/** 3:4：证件照最常见比例，没有照片（编辑器占位框）时用它 */
const DEFAULT_ASPECT = 0.75;

export function useResumePhotoFit(head: Ref<HTMLElement | null>) {
  const height = ref(MAX_HEIGHT);
  const width = ref(Math.round(MAX_HEIGHT * DEFAULT_ASPECT));
  let aspect = DEFAULT_ASPECT;
  let observer: ResizeObserver | null = null;

  /** 抬头里「文字块」的底边 - 抬头顶边 = 姓名 + 联系方式占的高度 */
  function measure() {
    const el = head.value;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    const parts = el.querySelectorAll<HTMLElement>(
      '.resume-sheet__name, .resume-sheet__contacts, .resume-edit__placeholder',
    );
    let bottom = top;
    parts.forEach((part) => {
      bottom = Math.max(bottom, part.getBoundingClientRect().bottom);
    });
    const content = Math.max(bottom - top, 40);
    const nextHeight = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(content * RATIO)));
    const nextWidth = Math.round(Math.min(nextHeight * aspect, MAX_WIDTH));
    // 值没变就别写：ResizeObserver 观察的元素尺寸会随变量变化，无谓的写回可能来回抖
    if (nextHeight === height.value && nextWidth === width.value) return;
    height.value = nextHeight;
    width.value = nextWidth;
  }

  /** 换照片 / 移除照片时回到默认比例（3:4） */
  function resetAspect() {
    aspect = DEFAULT_ASPECT;
    measure();
  }

  /** 图片加载完才知道真实宽高比 */
  function onPhotoLoad(event: Event) {
    const img = event.target as HTMLImageElement;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) aspect = img.naturalWidth / img.naturalHeight;
    measure();
  }

  onMounted(() => {
    // 首帧文字可能还没排完（字体、换行），再量一次
    requestAnimationFrame(measure);
    if (typeof ResizeObserver !== 'undefined' && head.value) {
      observer = new ResizeObserver(measure);
      observer.observe(head.value);
    }
    document.fonts?.ready.then(measure).catch(() => undefined);
  });
  onBeforeUnmount(() => observer?.disconnect());

  const headStyle = computed<CSSProperties>(() => ({
    '--resume-photo-h': `${height.value}px`,
    '--resume-photo-w': `${width.value}px`,
  }));

  return { height, width, headStyle, onPhotoLoad, measure, resetAspect };
}

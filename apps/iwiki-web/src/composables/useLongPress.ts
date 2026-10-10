/**
 * 长按手势（触屏设备的「右键」等价物）。
 *
 * 返回一组事件处理器，直接 v-on 展开绑定到元素上：
 *   const lp = useLongPress(({ x, y, target }) => openMenuAt(x, y, target));
 *   <div v-on="lp.handlers" class="row">…</div>
 *
 * 行为约定：
 * - 按住 ≥delay 毫秒且位移 ≤tolerance 才触发；移动/滚动/多指即取消。
 * - 触发时短震动（Android 支持；iOS Web 静默忽略）。
 * - 触发后吞掉本次触摸合成的 mousedown/click，防止「抬起手指误触行点击」
 *   或「合成 mousedown 把刚弹出的菜单当外部点击关掉」。
 * - Android/Windows Chrome 长按会先触发原生 contextmenu（约 500ms）：
 *   若页面已有 @contextmenu 处理器会先打开菜单，此时本指令通过
 *   `isLongPressPending` 让调用方跳过二次打开（见回调里判断）。
 */
export interface LongPressPoint {
  x: number;
  y: number;
  /** touchstart 落点处的元素（冒泡来源，可用来 closest() 定位行） */
  target: HTMLElement;
}

export interface UseLongPressOptions {
  /** 触发时长，默认 500ms */
  delay?: number;
  /** 位移超过该值视为滚动，取消触发，默认 10px */
  tolerance?: number;
}

export function useLongPress<TCtx = unknown>(
  onLongPress: (point: LongPressPoint, ctx: TCtx | undefined) => void,
  options: UseLongPressOptions = {}
) {
  const delay = options.delay ?? 500;
  const tolerance = options.tolerance ?? 10;

  let timer: number | null = null;
  let startX = 0;
  let startY = 0;
  let pendingCtx: TCtx | undefined;
  /** 自触发时刻起的一小段时间窗：用于吞掉合成 mousedown/click */
  let swallowUntil = 0;

  function cancel() {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  }

  /** 长按已触发：拦截触摸抬起时合成的 mousedown / click（capture 阶段，先于任何业务监听） */
  function armSwallow() {
    swallowUntil = Date.now() + 700;
    const swallow = (e: Event) => {
      if (Date.now() > swallowUntil) {
        window.removeEventListener('mousedown', swallow, true);
        window.removeEventListener('click', swallow, true);
        return;
      }
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener('mousedown', swallow, true);
    window.addEventListener('click', swallow, true);
    // 合成事件在 touchend 后几毫秒内必达；到点主动摘除，不影响用户的下一次真实点击
    window.setTimeout(() => {
      window.removeEventListener('mousedown', swallow, true);
      window.removeEventListener('click', swallow, true);
    }, 750);
  }

  const handlers = {
    /** ctx：本次触摸所属的业务对象（如树节点），触发时原样带回 */
    onTouchstart(e: TouchEvent, ctx?: TCtx) {
      if (e.touches.length !== 1) return cancel();
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      pendingCtx = ctx;
      const targetEl = (e.target as HTMLElement) ?? null;
      cancel();
      timer = window.setTimeout(() => {
        timer = null;
        try {
          navigator.vibrate?.(10);
        } catch {
          /* 不支持震动的环境静默 */
        }
        armSwallow();
        if (targetEl) onLongPress({ x: startX, y: startY, target: targetEl }, pendingCtx);
      }, delay);
    },
    onTouchmove(e: TouchEvent) {
      if (timer === null) return;
      const t = e.touches[0];
      if (Math.hypot(t.clientX - startX, t.clientY - startY) > tolerance) cancel();
    },
    onTouchend: cancel,
    onTouchcancel: cancel,
  };

  function isLongPressPending() {
    return timer !== null;
  }

  return { handlers, isLongPressPending };
}

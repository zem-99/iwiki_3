/**
 * 应用内链接的“真链接 + 路由内跳转”处理。
 *
 * 课程模块里的跳转沿用 `appPath()` 生成的绝对 href（部署存在 /iwiki 与子域根路径
 * 两种 base，绝对地址最稳），但普通左键点击如果走浏览器默认行为就会整页刷新：
 * 重启整个应用、重新拉取空间目录与课程数据，用户看到的就是秒级白屏 + 多段 loading。
 *
 * 因此：href 保留原样（右键、新标签页、复制链接、SSR 断言都不变），
 * 只把“无修饰键的左键点击”改成路由内跳转。
 */
export function isPlainLeftClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.defaultPrevented;
}

/** 返回 true 表示已接管本次点击（调用方无需再处理） */
export function interceptAppLink(event: MouseEvent, navigate: () => unknown): boolean {
  if (!isPlainLeftClick(event)) return false;
  event.preventDefault();
  void navigate();
  return true;
}

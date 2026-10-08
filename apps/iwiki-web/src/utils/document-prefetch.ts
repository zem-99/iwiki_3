/**
 * 文档级预热：给静态交付页（`public/knowledge/<topic>/index.html` 这类 iframe 应用）
 * 在用户悬停入口时提前打一次请求，让文档本体进入 HTTP 缓存，点击后首字节更快。
 *
 * 只用 `<link rel="prefetch">`，不创建隐藏 iframe：预热不会执行目标应用，
 * 因此不会产生重复的数据请求或副作用。同一地址只预热一次。
 */
const warmed = new Set<string>();

export function warmDocument(url: string): void {
  if (!url || warmed.has(url)) return;
  if (typeof document === 'undefined') return;
  warmed.add(url);
  const link = document.createElement('link');
  link.rel = 'prefetch';
  link.as = 'document';
  link.href = url;
  document.head.append(link);
}

/** 仅测试/登出场景需要重置 */
export function resetWarmedDocuments(): void {
  warmed.clear();
}

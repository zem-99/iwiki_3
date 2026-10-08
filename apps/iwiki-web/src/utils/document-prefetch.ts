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

/**
 * 课程文档页的路由分块预热。
 *
 * PageView 是最重的路由分块（构建后约 190 KB JS + 84 KB CSS），而路由懒加载发生在
 * 导航解析阶段 —— 「点进课程」时它排在所有数据请求之前串行下载。悬停课程卡时提前
 * 取一次，点击后就只等数据。
 *
 * 预热入口由路由层注册（见 router/index.ts）：本模块刻意不 import 任何视图，
 * 否则任何引用了本模块的组件都会把整棵 PageView 依赖树拖进自己的模块图，
 * 纯渲染的组件单元测试就要连带编译那些 .vue。
 */
let courseDocumentViewLoader: (() => Promise<unknown>) | null = null;
let courseDocumentViewWarmed = false;

export function registerCourseDocumentViewLoader(loader: () => Promise<unknown>): void {
  courseDocumentViewLoader = loader;
}

export function warmCourseDocumentView(): void {
  if (!courseDocumentViewLoader || courseDocumentViewWarmed) return;
  courseDocumentViewWarmed = true;
  // 与路由懒加载同一个 chunk：命中即复用，不会产生第二次下载。
  void courseDocumentViewLoader().catch(() => { /* 预热失败不影响正常导航 */ });
}

/** 仅测试/登出场景需要重置 */
export function resetWarmedDocuments(): void {
  warmed.clear();
  courseDocumentViewWarmed = false;
}

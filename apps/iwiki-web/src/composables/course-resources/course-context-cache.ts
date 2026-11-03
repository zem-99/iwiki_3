import { api } from '@/services/api';
import { getToken } from '@/services/auth-token';
import type { CourseContext } from '@/types/course-resources';

/**
 * 课程上下文缓存。
 *
 * `/context` 是课程模块每次进入空间/文档都要问一次的接口，同一个 key 会被
 * 布局（课程左侧导航）和页面视图各请求一遍，历史上同一次导航会打两次请求；
 * 页面之间来回切换也会反复重来。这里做三件事：
 *
 * 1. 并发合并：同一 key 的多个调用共享同一个 Promise，避免重复请求。
 * 2. TTL 复用：短期（默认 30s）内重复进入直接命中缓存，切换页面零等待。
 * 3. 账号隔离：key 里带上当前令牌，换账号不会读到上一个账号的上下文。
 *
 * 注意：`loadCourseContext` 只会返回“最新一次请求”的结果，不会返回过期缓存；
 * 需要“秒开”的调用方先同步调用 `peekCourseContext` 上屏，再 await 本次结果。
 */
export const courseContextCacheConfig = { ttlMs: 30_000 };

type Entry = { value: CourseContext; at: number };

let generation=0;
const entries = new Map<string, Entry>();
const pending = new Map<string, Promise<CourseContext>>();

function keyOf(spaceId: string, pageId?: string) {
  return `${getToken() ?? 'anonymous'}\u0000${spaceId}\u0000${pageId ?? ''}`;
}

/** 同步读取缓存（不区分是否过期）：用于首帧直出，避免 loading 闪烁 */
export function peekCourseContext(spaceId: string, pageId?: string): CourseContext | null {
  return entries.get(keyOf(spaceId, pageId))?.value ?? null;
}

export function loadCourseContext(spaceId: string, pageId?: string): Promise<CourseContext> {
  const key = keyOf(spaceId, pageId);
  const entry = entries.get(key);
  if (entry && Date.now() - entry.at < courseContextCacheConfig.ttlMs) return Promise.resolve(entry.value);
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  const epoch=generation;
  const request = api.getCourseContext(spaceId, pageId).then(
    value => {
      if(epoch===generation){entries.set(key, { value, at: Date.now() });pending.delete(key);}
      return value;
    },
    (error: unknown) => {
      if(epoch===generation)pending.delete(key);
      throw error;
    }
  );
  pending.set(key, request);
  return request;
}

/**
 * 预取：鼠标悬停 / 键盘聚焦年级卡片、课程卡、左侧导航时预热，点击后直接命中缓存。
 *
 * 返回 Promise 以便链式预热 —— 例如悬停「资料广场」时先拿到 library，再预热广场首屏。
 * 调用方可以忽略返回值；失败一律吞掉，不影响后续正常请求。
 */
export function prefetchCourseContext(spaceId: string, pageId?: string): Promise<CourseContext | null> {
  return loadCourseContext(spaceId, pageId).catch(() => null);
}

export function clearCourseContextCache(): void {
  generation++;
  entries.clear();
  pending.clear();
}

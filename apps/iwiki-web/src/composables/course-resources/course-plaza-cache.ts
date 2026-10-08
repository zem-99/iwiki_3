import { getToken } from '@/services/auth-token';
import type { PlazaQuery, PlazaResult } from '@/types/course-resources';

/**
 * 资料广场首屏缓存（stale-while-revalidate）。
 *
 * 广场列表在有数据的库上要按全部资料逐条鉴权，是课程模块里最慢的一次读
 * （见 apps/iwiki-api/scripts/bench-course-query.ts）。这里做三件事：
 *
 * 1. 并发合并：同一 key 的多个调用共享同一个 Promise。
 * 2. 同步回放：`peekCoursePlaza` 让再次进入广场（或悬停预热过）时首帧直接有内容，
 *    不再出现「正在整理资料列表…」。
 * 3. 后台校验：命中缓存**仍然照发请求**，结果回来覆盖缓存 —— 列表永远在同一个
 *    往返内对齐服务端，不会因为缓存而看不到新上传的资料。
 *
 * key 带上令牌、资料库、筛选条件与页码：换账号或换筛选都不会读到别的结果。
 * 登记 / 上传成功等写路径必须调用 `invalidateCoursePlaza`，否则会读到改动前的列表。
 */
export const coursePlazaCacheConfig = { ttlMs: 30_000 };

export type PlazaSnapshot = Pick<PlazaResult, 'resources' | 'total'>;
type Client = { listCourseResources: (libraryId: string, options: PlazaQuery) => Promise<PlazaResult> };
type Entry = { value: PlazaSnapshot; at: number };

const entries = new Map<string, Entry>();
const pending = new Map<string, Promise<PlazaSnapshot>>();
/** libraryId → 失效代次：写路径失效后，飞行中的旧响应不再回填缓存。 */
const revisions = new Map<string, number>();

const revisionOf = (libraryId: string) => revisions.get(libraryId) ?? 0;

function keyOf(libraryId: string, query: PlazaQuery, page: number, pageSize: number) {
  const q = query.q ?? '', grade = query.grade ?? '', kind = query.kind ?? '';
  return `${getToken() ?? 'anonymous'}\u0000${libraryId}\u0000${q}\u0000${grade}\u0000${kind}\u0000${page}\u0000${pageSize}`;
}

/** 同步读取缓存（不区分是否过期）：用于首帧直出，避免 loading 闪烁。 */
export function peekCoursePlaza(libraryId: string, query: PlazaQuery, page: number, pageSize: number): PlazaSnapshot | null {
  if (!libraryId) return null;
  return entries.get(keyOf(libraryId, query, page, pageSize))?.value ?? null;
}

export function loadCoursePlaza(client: Client, libraryId: string, query: PlazaQuery, page: number, pageSize: number): Promise<PlazaSnapshot> {
  const key = keyOf(libraryId, query, page, pageSize), generation = revisionOf(libraryId);
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  const request = client.listCourseResources(libraryId, { ...query, limit: pageSize, offset: (page - 1) * pageSize }).then(
    result => {
      const value: PlazaSnapshot = { resources: result.resources, total: result.total };
      if (generation === revisionOf(libraryId)) entries.set(key, { value, at: Date.now() });
      pending.delete(key);
      return value;
    },
    (error: unknown) => {
      pending.delete(key);
      throw error;
    }
  );
  pending.set(key, request);
  return request;
}

/** 悬停导航入口时预热首屏：点击后直接命中同步回放。 */
export function prefetchCoursePlaza(client: Client, libraryId: string, query: PlazaQuery = {}, page = 1, pageSize = 20): void {
  void loadCoursePlaza(client, libraryId, query, page, pageSize).catch(() => { /* 预热失败不影响后续正常请求 */ });
}

/** 登记 / 上传成功或库配置变更后调用，避免读到改动前的列表。 */
export function invalidateCoursePlaza(libraryId?: string): void {
  if (!libraryId) { entries.clear(); pending.clear(); revisions.clear(); return; }
  revisions.set(libraryId, revisionOf(libraryId) + 1);
  const marker = `\u0000${libraryId}\u0000`;
  for (const key of [...entries.keys()]) if (key.includes(marker)) entries.delete(key);
  for (const key of [...pending.keys()]) if (key.includes(marker)) pending.delete(key);
}

import { getToken } from '@/services/auth-token';
import type { Course, LibraryDto, Teacher } from '@/types/course-resources';

/**
 * 课程库快照缓存（只用于「播种」，不替代请求）。
 *
 * `useCourseLibrary` 每次挂载都要发 3 个请求（库配置 + 全量课程 + 教师）。
 * 从课程文档页返回年级空间时组件会重新挂载，于是又闪一次「正在加载课程资源…」。
 *
 * 这里的快照在每次成功加载后写入，由视图在挂载时同步回放上屏，**真实请求照发** ——
 * 所以列表永远会在同一个往返内对齐服务端，缓存只负责让首帧有内容、不闪加载态。
 *
 * 刻意不做成「命中即不发请求」：那会让写路径（贡献、维护）读到改动前的数据，
 * 也会改变 `useCourseLibrary` 既有的 loading 语义。
 *
 * key 里带令牌：换账号不会读到上一个账号的库结构。
 */
export type CourseLibrarySnapshot = { library: LibraryDto; courses: Course[]; teachers: Teacher[] };

const snapshots = new Map<string, CourseLibrarySnapshot>();

const keyOf = (libraryId: string) => `${getToken() ?? 'anonymous'}\u0000${libraryId}`;

/** 同步读取：仅供挂载时播种。加载失败 / 换库后由 `loadLibrary` 的失败分支覆盖。 */
export function peekCourseLibrary(libraryId: string | undefined | null): CourseLibrarySnapshot | null {
  if (!libraryId) return null;
  return snapshots.get(keyOf(libraryId)) ?? null;
}

export function rememberCourseLibrary(snapshot: CourseLibrarySnapshot): void {
  snapshots.set(keyOf(snapshot.library.id), snapshot);
}

/** 登记 / 维护成功、库配置变更后调用，避免播种出改动前的列表。 */
export function invalidateCourseLibrary(libraryId?: string): void {
  if (!libraryId) { snapshots.clear(); return; }
  snapshots.delete(keyOf(libraryId));
}

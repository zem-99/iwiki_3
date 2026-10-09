import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import type { Course, LibraryDto, Teacher } from '../../types/course-resources';
import type { CourseLibrarySnapshot } from './course-library-cache';

/**
 * 与 course-context-cache.test.ts 相同的约定：打包真实模块，只桩掉 localStorage，
 * 用纯函数语义验证「播种 / 账号隔离 / 失效」三件事。缓存层刻意不 import services/api，
 * 因此这里不需要任何 UI 初始化桩。
 */
const bundle = await build({
  entryPoints: [resolve('apps/iwiki-web/src/composables/course-resources/course-library-cache.ts')],
  bundle: true, platform: 'node', format: 'esm', write: false,
});

const cache = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')) as {
  peekCourseLibrary: (libraryId: string | undefined | null) => CourseLibrarySnapshot | null;
  rememberCourseLibrary: (snapshot: CourseLibrarySnapshot) => void;
  invalidateCourseLibrary: (libraryId?: string) => void;
};

let token = 'user-a';
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => token, setItem: () => {} }, configurable: true });

const library = (id: string): LibraryDto => ({ id, rootSpaceId: `${id}-root`, gradeSpaceIds: { 大一: `${id}-grade-one` }, enabled: true, attachmentMode: 'blocked', version: 1 });
const course = (id: string, libraryId: string): Course => ({ id, libraryId, indexPageId: `${id}-page`, name: `课程 ${id}`, grade: '大一', introduction: '', coverUrl: null, teacherIds: [], version: 1 });
const teacher = (id: string, libraryId: string): Teacher => ({ id, libraryId, name: `教师 ${id}`, pageId: null });
const snapshot = (libraryId: string): CourseLibrarySnapshot => ({ library: library(libraryId), courses: [course(`${libraryId}-c1`, libraryId)], teachers: [teacher(`${libraryId}-t1`, libraryId)] });

test('a remembered snapshot is readable synchronously for the next mount', () => {
  cache.invalidateCourseLibrary();
  assert.equal(cache.peekCourseLibrary('library'), null, '未加载过时不应有快照');
  cache.rememberCourseLibrary(snapshot('library'));
  const hit = cache.peekCourseLibrary('library');
  assert.equal(hit?.library.id, 'library');
  assert.equal(hit?.courses.length, 1);
  assert.equal(hit?.teachers.length, 1);
});

test('snapshots are keyed per library and per account', () => {
  cache.invalidateCourseLibrary();
  token = 'user-a';
  cache.rememberCourseLibrary(snapshot('library'));
  cache.rememberCourseLibrary(snapshot('other'));
  assert.equal(cache.peekCourseLibrary('other')?.library.id, 'other', '不同资料库互不覆盖');
  token = 'user-b';
  assert.equal(cache.peekCourseLibrary('library'), null, '换账号不得读到上一个账号的资料库结构');
  assert.equal(cache.peekCourseLibrary('other'), null);
  assert.equal(cache.peekCourseLibrary(''), null, '空 libraryId 一律未命中');
  assert.equal(cache.peekCourseLibrary(undefined), null);
});

test('invalidating one library keeps the others, invalidating all clears everything', () => {
  cache.invalidateCourseLibrary();
  token = 'user-a';
  cache.rememberCourseLibrary(snapshot('library'));
  cache.rememberCourseLibrary(snapshot('other'));
  cache.invalidateCourseLibrary('library');
  assert.equal(cache.peekCourseLibrary('library'), null, '指定资料库的写路径应清掉自己的快照');
  assert.ok(cache.peekCourseLibrary('other'), '其他资料库的快照不受影响');
  cache.invalidateCourseLibrary();
  assert.equal(cache.peekCourseLibrary('other'), null, '换账号 / 登出时清空全部');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-snapshot-test-'));
process.env.IWIKI_UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'iwiki-snapshot-upload-'));
const { db, initSchema } = await import('../../db/init.js'); initSchema();
const { createManagedPageSnapshot, isManagedPageAvailable } = await import('./managed-page-policy.js');

/**
 * 快照批量判定必须与逐条 `isManagedPageAvailable` 逐字等价 —— 它是 `assertPage` 的鉴权前置，
 * 一旦变严，表现为「课程文档 / 资料全部打不开」；变松则是越权。这里用一个覆盖各类
 * 边界状态的 fixture 把两者逐条比对（相等 + 期望值都断言，避免测试变成空转）。
 */
db.prepare("INSERT INTO users(id,name) VALUES ('owner','Owner')").run();
db.prepare("INSERT INTO teams(id,name) VALUES ('team','Team')").run();
const addSpace = (id: string, visibility = 'public', parentId: string | null = null) =>
  db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id,is_personal) VALUES (?, 'team', ?,?, '2026-10-08','owner',?,0)").run(id, id, visibility, parentId);
addSpace('root'); addSpace('g1', 'public', 'root'); addSpace('g2', 'public', 'root');
addSpace('elsewhere'); addSpace('private-g', 'private', 'root');
const addPage = (id: string, spaceId: string, deletedAt: string | null = null) =>
  db.prepare("INSERT INTO pages(id,space_id,title,content,visibility,editor_id,updated_at,collab_mode,deleted_at) VALUES (?,?,?,'body','public','owner','2026-10-08','normal',?)").run(id, spaceId, id, deletedAt);
addPage('idx-a', 'g1'); addPage('idx-a2', 'g2'); addPage('res-a1', 'g1'); addPage('res-removed', 'g1'); addPage('res-deleted', 'g1', '2026-10-08');
addPage('res-moved', 'elsewhere'); addPage('idx-deleted', 'g1', '2026-10-08'); addPage('outside', 'g1');
addPage('idx-off', 'g1'); addPage('idx-priv', 'private-g');
const addLibrary = (id: string, rootSpaceId: string, grades: string, enabled = 1) =>
  db.prepare('INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,maintainer_ids) VALUES (?,?,?,?,\'["owner"]\')').run(id, rootSpaceId, grades, enabled);
addLibrary('lib', 'root', '{"大一":"g1","大二":"g2"}');
addLibrary('lib-off', 'root', '{"大一":"g1"}', 0);
addLibrary('lib-priv', 'root', '{"大一":"private-g"}');
const addCourse = (id: string, libraryId: string, indexPageId: string, grade = '大一') =>
  db.prepare("INSERT INTO course_courses(id,library_id,index_page_id,name,normalized_name,grade,introduction,cover_url,version) VALUES (?,?,?,?,?,?,'',NULL,1)").run(id, libraryId, indexPageId, id, id, grade);
addCourse('c-a', 'lib', 'idx-a'); addCourse('c-b', 'lib', 'idx-deleted'); addCourse('c-a2', 'lib', 'idx-a2', '大二');
addCourse('c-off', 'lib-off', 'idx-off'); addCourse('c-priv', 'lib-priv', 'idx-priv');
const addResource = (id: string, courseId: string, pageId: string, status = 'active') =>
  db.prepare(`INSERT INTO course_resources(id,course_id,page_id,year,semester,kind,title,original_name,mime,size_bytes,download_name,filename,duplicate_key,contributor_id,created_at,status)
    VALUES (?,?,?,2026,'秋','其他',?,?,'text/plain',1,?,?,?,'owner','2026-10-08',?)`).run(id, courseId, pageId, id, `${id}.txt`, id, id, `key-${id}`, status);
addResource('r-a1', 'c-a', 'res-a1');
addResource('r-removed', 'c-a', 'res-removed', 'removed');
addResource('r-deleted', 'c-a', 'res-deleted');
addResource('r-moved', 'c-a', 'res-moved');

/** [pageId, 期望值, 说明] */
const cases: Array<[string, boolean, string]> = [
  ['idx-a', true, '正常登记的课程索引页可用'],
  ['res-a1', true, '正常登记的资料页可用'],
  ['res-removed', false, '已下架（removed）的资料页不可用'],
  ['res-deleted', false, '资料页被删除后不可用'],
  ['res-moved', false, '资料页被搬到登记空间之外后不可用'],
  ['idx-deleted', false, '索引页被删除后，索引页与其实资料都不可用'],
  ['idx-a2', true, '另一个年级空间（公开）的索引页可用'],
  ['idx-off', false, '资料库被停用后其文档不可用'],
  ['idx-priv', false, '年级空间不在公开空间树内时不可用'],
  ['outside', true, '未登记进课程库的普通文档不受本判定影响'],
  ['does-not-exist', true, '完全不存在的页在这里返回 true（由宿主权限与 404 兜底）'],
];

test('the batch snapshot answers exactly like the per-page check', () => {
  const snapshot = createManagedPageSnapshot();
  for (const [pageId, expected, reason] of cases) {
    const original = isManagedPageAvailable(pageId);
    const batched = snapshot.isAvailable(pageId);
    assert.equal(batched, original, `快照判定必须与逐条判定一致：${pageId}（${reason}）`);
    assert.equal(original, expected, `逐条判定的期望值：${pageId}（${reason}）`);
  }
});

test('a fresh snapshot reflects mutations made after the previous one', () => {
  const before = createManagedPageSnapshot();
  assert.equal(before.isAvailable('res-a1'), true);
  db.prepare("UPDATE course_resources SET status='removed' WHERE id='r-a1'").run();
  assert.equal(before.isAvailable('res-a1'), true, '快照在本次请求内是只读视图，不随写路径变化');
  const after = createManagedPageSnapshot();
  assert.equal(after.isAvailable('res-a1'), false, '下一次请求（新快照）必须看到下架');
  assert.equal(after.isAvailable('res-a1'), isManagedPageAvailable('res-a1'));
});

test('an approval change is picked up by the next snapshot', () => {
  addPage('res-b1', 'g2');
  addResource('r-b1', 'c-a2', 'res-b1'); // 大二课程的资料页，年级空间此时仍公开
  assert.equal(createManagedPageSnapshot().isAvailable('res-b1'), true);
  db.prepare("UPDATE spaces SET visibility='private' WHERE id='g2'").run();
  const snapshot = createManagedPageSnapshot();
  assert.equal(snapshot.isAvailable('res-b1'), isManagedPageAvailable('res-b1'), '审批状态变化后两者仍一致');
  assert.equal(snapshot.isAvailable('res-b1'), false, '年级空间不再公开后其资料页不可用');
});

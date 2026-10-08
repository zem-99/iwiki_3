/**
 * 课程模块读路径基准（本地、隔离 fixture、可重复）。
 *
 * 目的：量化 `getPlaza` / `queryCourse` / `listCourses` / `getContext` 的耗时随
 * 课程数、资料数的增长关系，验证「资料广场加载非常久」与「课程页秒级延迟」是否
 * 来自服务端按资源/教师逐个做鉴权的扇出。
 *
 * 用法：
 *   BENCH_COURSES=30 BENCH_RESOURCES=10 \
 *     C:/nvm4w/nodejs/node.exe --import tsx apps/iwiki-api/scripts/bench-course-query.ts
 *
 * 只读：只写临时目录与临时 sqlite，不触碰 apps/iwiki-api/data。
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-bench-data-'));
process.env.IWIKI_UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'iwiki-bench-upload-'));

const { db, initSchema } = await import('../src/db/init.js');
initSchema();
const { CourseHostAdapter } = await import('../src/services/course-resources/host-adapter.js');
const { renderCourseIndex } = await import('../src/services/course-resources/projection.js');
const { createCourseRegistrationService } = await import('../src/services/course-resources/registration.js');
const { createCourseSyncService } = await import('../src/services/course-resources/sync.js');
const { createCourseQueryService } = await import('../src/services/course-resources/query.js');
type AttachmentPlatform = import('../src/services/course-resources/contracts.js').AttachmentPlatform;
type RegisterInput = import('../src/services/course-resources/contracts.js').RegisterInput;

const COURSES = Number(process.env.BENCH_COURSES ?? 30);
const RESOURCES = Number(process.env.BENCH_RESOURCES ?? 10);

db.prepare('INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)').run('reader', 'reader', 'reader');
db.prepare('INSERT INTO teams(id,name) VALUES (?,?)').run('team', 'Synthetic');
for (const [id, parent] of [['root', null], ['g1', 'root'], ['g2', 'root'], ['g3', 'root']])
  db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id) VALUES (?,?,?,?,?,?,?)')
    .run(id, 'team', id, 'public', '2026-10-04', 'reader', parent);
db.prepare(`INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,attachment_mode,maintainer_ids)
  VALUES ('lib','root','{"大一":"g1","大二":"g2","大三":"g3"}',1,'verified','["reader"]')`).run();
for (let i = 0; i < 12; i += 1)
  db.prepare('INSERT INTO course_teachers(id,library_id,name) VALUES (?,?,?)').run(`teacher-${i}`, 'lib', `教师${i}`);
for (let i = 0; i < 400; i += 1)
  db.prepare('INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)').run(`u${i}`, `user${i}`, `u${i}`);

const host = new CourseHostAdapter(renderCourseIndex);
const sync = createCourseSyncService({ db, host });
const filename = 'synthetic.txt';
writeFileSync(join(process.env.IWIKI_UPLOAD_DIR!, filename), 'synthetic');
const platform: AttachmentPlatform = {
  validateContribution: async (a, u) => ({ filename: u.filename, sizeBytes: 9, verifiedUploaderId: a.userId }),
  resolveAuthorized: async () => ({ absolutePath: join(process.env.IWIKI_UPLOAD_DIR!, filename), sizeBytes: 9, verifiedUploaderId: 'reader' }),
};
// 基准数据是批量合成，不受贡献频率限制约束（宿主用 Infinity 表示"不限流"）。
const registration = createCourseRegistrationService({ db, host, platform, sync, rateLimitPerMinute: Number.POSITIVE_INFINITY });
const actor = { userId: 'reader' };
const grades = ['大一', '大二', '大三'] as const;

let serial = 0;
const courseIds: string[] = [];
for (let c = 0; c < COURSES; c += 1) {
  const grade = grades[c % grades.length];
  const course = await registration.createRegisteredCourse(actor, 'lib', { grade, name: `合成课程${++serial}` });
  courseIds.push(course.id);
  for (let r = 0; r < RESOURCES; r += 1) {
    const input: RegisterInput = {
      courseId: course.id, teacherId: `teacher-${r % 12}`, year: 2026, semester: '秋', kind: '课件',
      title: `合成资料${r}`, sequence: r + 1, note: 'synthetic', upload: { filename, originalName: 'original.txt', mime: 'text/plain' },
      idempotencyKey: `k${c}-${r}`, overrideDuplicate: false, duplicateNote: '',
    };
    await registration.registerResource(actor, input);
  }
}

const query = createCourseQueryService({ db, host });
async function timed(label: string, runs: number, run: () => Promise<unknown>): Promise<void> {
  await run();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const started = process.hrtime.bigint();
    await run();
    samples.push(Number(process.hrtime.bigint() - started) / 1e6);
  }
  samples.sort((a, b) => a - b);
  const median = samples[Math.floor(samples.length / 2)];
  console.log(`  ${label.padEnd(34)} 中位 ${median.toFixed(1).padStart(8)} ms   最小 ${samples[0].toFixed(1).padStart(7)} ms   最大 ${samples[samples.length - 1].toFixed(1).padStart(7)} ms`);
}

const courseCount = (db.prepare('SELECT COUNT(*) AS n FROM course_courses').get() as { n: number }).n;
const resourceCount = (db.prepare('SELECT COUNT(*) AS n FROM course_resources').get() as { n: number }).n;

console.log(`\n[基准] 课程 ${courseCount} 门 / 资料 ${resourceCount} 份 / 教师 12 位 (每门 ${RESOURCES} 份资料)`);
console.log('  接口                             耗时');
await timed('GET /libraries/:id/resources', 3, () => query.getPlaza(actor, 'lib', { limit: 20, offset: 0 }));
await timed('GET /libraries/:id/resources (筛选)', 3, () => query.getPlaza(actor, 'lib', { grade: '大一', kind: '课件', limit: 20, offset: 0 }));
await timed('GET /courses/:id', 3, () => query.queryCourse(actor, courseIds[0]));
await timed('GET /libraries/:id/courses', 3, () => query.listCourses(actor, 'lib'));
await timed('GET /libraries/:id/teachers', 3, () => query.listTeachers(actor, 'lib'));
await timed('GET /context (年级空间)', 3, () => query.getContext(actor, 'g1'));
await timed('GET /context (课程文档)', 3, () => query.getContext(actor, 'g1', courseIds[0]));
console.log('');

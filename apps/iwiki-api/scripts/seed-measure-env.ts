/**
 * 造一个可测量的本地课程库环境（临时目录 + 临时 sqlite，不碰 apps/iwiki-api/data）。
 *
 * 输出一行 JSON：{ dataDir, uploadDir, userId }，供 scripts/measure-navigation.mjs 起服务用。
 * 用 `attachmentMode='blocked'`：Windows 上附件平台（O_NOFOLLOW）起不来，而本次只测
 * 导航与读路径耗时，不需要下载原文件。
 *
 * 用法：
 *   C:/nvm4w/nodejs/node.exe --import tsx apps/iwiki-api/scripts/seed-measure-env.ts \
 *     [--courses 24] [--resources 10]
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = (name: string, fallback: number) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? Number(process.argv[index + 1]) : fallback;
};
const COURSES = arg('courses', 24);
const RESOURCES = arg('resources', 10);

const root = mkdtempSync(join(tmpdir(), 'iwiki-measure-'));
const dataDir = join(root, 'data');
const uploadDir = join(root, 'uploads');
mkdirSync(dataDir, { recursive: true });
mkdirSync(uploadDir, { recursive: true });
process.env.IWIKI_DATA_DIR = dataDir;
process.env.IWIKI_UPLOAD_DIR = uploadDir;

const { db, initSchema } = await import('../src/db/init.js');
initSchema();
const { CourseHostAdapter } = await import('../src/services/course-resources/host-adapter.js');
const { renderCourseIndex } = await import('../src/services/course-resources/projection.js');
const { createCourseRegistrationService } = await import('../src/services/course-resources/registration.js');
const { createCourseSyncService } = await import('../src/services/course-resources/sync.js');
type AttachmentPlatform = import('../src/services/course-resources/contracts.js').AttachmentPlatform;
type RegisterInput = import('../src/services/course-resources/contracts.js').RegisterInput;

const USER = 'measure-user';
const now = new Date().toISOString().slice(0, 10);
db.prepare('INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)').run(USER, '测量账号', 'measure');
db.prepare('INSERT INTO teams(id,name) VALUES (?,?)').run('team', 'Synthetic');
// 根空间必须叫「课程教学资源库」：首页板块靠这个名字解析落地页（constants/home-sections）。
const spaces: [string, string, string | null][] = [
  ['space-root', '课程教学资源库', null],
  ['space-g1', '大一', 'space-root'],
  ['space-g2', '大二', 'space-root'],
  ['space-g3', '大三', 'space-root'],
  ['space-kb', '知识库', null],
  ['space-kb-1', '项目文档', 'space-kb'],
];
for (const [id, name, parent] of spaces)
  db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id) VALUES (?,?,?,?,?,?,?)')
    .run(id, 'team', name, 'public', now, USER, parent);
// 登记资料要求 attachment_mode='verified'，播种完再降回 'blocked'
// （Windows 起不了附件平台的 O_NOFOLLOW 依赖；本次只测导航与读路径，不需要下载）。
db.prepare(`INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,attachment_mode,maintainer_ids)
  VALUES ('measure-library','space-root','{"大一":"space-g1","大二":"space-g2","大三":"space-g3"}',1,'verified','["${USER}"]')`).run();
// 非课程页面：让首页/知识库/搜索也有内容可走
for (let i = 0; i < 6; i += 1)
  db.prepare(`INSERT INTO pages (id,space_id,parent_id,title,content,visibility,editor_id,view_count,updated_at,editor_mode,published,collab_mode,page_type,page_config,allow_all_edit,permission_mode)
    VALUES (?,?,NULL,?,?, 'public',?,0,?,'markdown',1,'normal','md','{}',0,'custom')`)
    .run(`kb-page-${i}`, i < 3 ? 'space-kb' : 'space-kb-1', `知识库文档 ${i}`, `# 知识库文档 ${i}\n\n正文内容。`, USER, now);
for (let i = 0; i < 12; i += 1)
  db.prepare('INSERT INTO course_teachers(id,library_id,name) VALUES (?,?,?)').run(`teacher-${i}`, 'measure-library', `教师${i}`);

const host = new CourseHostAdapter(renderCourseIndex);
const sync = createCourseSyncService({ db, host });
writeFileSync(join(uploadDir, 'measure.txt'), 'measure');
const platform: AttachmentPlatform = {
  validateContribution: async (a, u) => ({ filename: u.filename, sizeBytes: 9, verifiedUploaderId: a.userId }),
  resolveAuthorized: async () => ({ absolutePath: join(uploadDir, 'measure.txt'), sizeBytes: 9, verifiedUploaderId: USER }),
};
const registration = createCourseRegistrationService({ db, host, platform, sync, rateLimitPerMinute: Number.POSITIVE_INFINITY });
const actor = { userId: USER };
const grades = ['大一', '大二', '大三'] as const;
const names = ['C语言程序设计', '高等数学', '线性代数', '数据结构', '计算机网络', '操作系统', '数据库原理', '离散数学', '概率论', '大学物理'];
let serial = 0;
for (let c = 0; c < COURSES; c += 1) {
  const course = await registration.createRegisteredCourse(actor, 'measure-library', {
    grade: grades[c % grades.length], name: `${names[c % names.length]}${Math.floor(c / names.length) + 1}`,
  });
  for (let r = 0; r < RESOURCES; r += 1) {
    const input: RegisterInput = {
      courseId: course.id, teacherId: `teacher-${r % 12}`, year: 2026, semester: r % 2 ? '秋' : '春', kind: r % 3 === 0 ? '真题' : '课件',
      title: `第${r + 1}章资料`, sequence: r + 1, note: '合成数据', upload: { filename: 'measure.txt', originalName: `第${r + 1}章.pdf`, mime: 'application/pdf' },
      idempotencyKey: `mk-${c}-${r}`, overrideDuplicate: false, duplicateNote: '',
    };
    await registration.registerResource(actor, input);
  }
  serial += 1;
}
db.prepare("UPDATE course_libraries SET attachment_mode='blocked' WHERE id='measure-library'").run();
const courses = (db.prepare('SELECT COUNT(*) AS n FROM course_courses').get() as { n: number }).n;
const resources = (db.prepare('SELECT COUNT(*) AS n FROM course_resources').get() as { n: number }).n;
db.close();
console.log(JSON.stringify({ dataDir, uploadDir, userId: USER, courses, resources }));

# iWiki 课程资料模块 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在用户现有 iwiki 工程接入课程资料模块，完成浏览、搜索、贡献、维护和站内原文件下载，并保留宿主文档体验。

**Architecture:** 现有空间和文档承担页面、正文、权限和版本；新增登记表承担课程、教师和资料业务字段，生成一门课程一份索引文档。前端只在已登记空间和课程文档内挂载业务组件；后端能力位于现有 iwiki-api。原附件仍使用平台上传，受限附件上线依赖平台提供可验证的权限和归属能力。

**Tech Stack:** Vue 3、Vite、Pinia、TypeScript、Express、better-sqlite3、@sse/ui；Node 18.x（仓库 .nvmrc 为 18.20.2）；现有 node:test、tsx 和 adm-zip。

**Spec:** `docs/superpowers/specs/2026-10-03-course-resources-design.md`（已获用户认可；设计中的待审阅措辞按下列已确认裁定执行）。

## Global Constraints

- 唯一用户工程：已批准的 iwiki 工作副本。本轮只写计划，不取代后续实施授权。
- 宿主：`https://gitee.com/xindonhub/iwiki`；只读审查基线 `master@5cde4d4e19355081dc8c665d5fbc682beaec5e07`。执行前重新获取并记录基线，变化涉及本计划接口时先修订对应任务。
- 保留宿主 Node 18、上传接口和单文件 50MB 限制；按现有服务代码以 `50 * 1024 * 1024` 字节校验，不采用示意图 200MB。
- 首页仅大一、大二、大三；保留大四、其他历史数据及原贡献有效枚举。卡片仅课程名和可选图片。
- 课程索引标题/H1 为课程名；H2 为“任教老师”“学习资料”；固定课件、真题、其他分组；介绍默认三行，可展开/收起。
- 使用现有空间、文档、编辑和搜索路由，不新增课程详情、上传、资料类型页面，不另建站点、账号或后端。
- 年份四位整数；学期春、秋、其他；同年秋、春、其他排序；课件顺序号数值升序；其他资料贡献时间倒序，稳定 ID 兜底。
- NFKC + trim 规范化课程名在同一资料库唯一；不推断同义词。疑似重复字段为课程、教师、年份、学期、类型、规范化标题；不做内容哈希。
- 索引由登记生成、通过维护表单修改；资料文档正文仍可正常编辑；登记元数据采用版本并发校验和独立历史。
- 登记限频每用户每分钟 5 次；ZIP 每批最多 20 个文件、原文件总量最多 100MiB、输出最多 100MiB、每用户活动生成 1 个、全局活动生成 2 个、每用户每分钟 2 次。
- 上传成功后登记重试复用同一文件和幂等键；不擅自物理删除无归属的附件。
- ZIP 仅所选登记资料的站内原文件，不递归抓文档、外站或图床；任一无权、失效、读取失败或超限整批失败，不保存残缺 ZIP。
- D01 已裁定：保留原登录/授权目标；公共静态 URL 不满足目标。D02 已裁定：登记账号与登记限频可做，真实上传者证明和全入口上传限频由平台提供。两项不得伪称完成。
- D03 已裁定：自动生成课程索引、维护表单更新信息，资料文档正常编辑。D04 已裁定：暂按流程附件“测试分支验证后提交 PR”，正式提交前复核。
- 模块默认关闭；在 D01/D02 未提供验收证据时只允许隔离开发环境的合成附件，不导入、上传或展示受限真实资料。
- 不自动 commit、push、提交 PR、接受邀请或部署，不配置伪作者；每项完成以差异和验证记录作检查点。用户保留提交与推送控制。
- 本计划所列新函数、表和 API 是待实现契约；现有平台能力与其不同，不宣称已存在。原设计文件保持原字节。

## Review Focus

- Unicode 同名、同一秒并发创建和重试登记：唯一课程、无丢失资料；T1/T3 的约束与并发测试。
- 鉴权后的权限撤销、回收站、移动空间：不泄露标题或继续交付附件；T2/T4/T7 的撤权和状态变化测试。
- 登记成功而生成索引失败、维护介绍与贡献竞争：明确待同步、可重试、无覆盖；T3 的故障注入测试。
- 不可信 filename、符号链接、读中消失、重名文件和压缩输出膨胀：整批失败、资源释放、无目录穿越；T7 的文件系统和上限测试。
- 筛选/切换课程后的不可见选择、断网后重复上传、移动端仅悬停可达：清空旧选择、保留草稿和上传结果、所有操作可点/键盘使用；T5/T6/T8 的状态及浏览器测试。

---

## 0 执行入口、安全准备和停止条件

### 0.1 此次交付与下一次执行的边界

设计和 D01–D04 已认可，无需重复提问。用户此次“开始吧”授权编写正式计划，尚需审阅本计划并选择执行方式，才执行下面的准备及产品任务。本轮不创建工作树或任务窗口。真实附件保护、上传归属及全局限频可以暂作为平台依赖，不阻塞合成数据开发；阻塞真实资料下载验收和正式上线。

### 0.2 在已有工程获得真实宿主工作副本（实施开始后，集成负责人单独执行）

- [ ] 读取该工程内的 AGENTS、相关技能和宿主 `.cursor/rules`、`docs/AI编码使用规范.md`；列出当前分支、所有 tracked/untracked/ignored 文件、符号链接及远程，确认仍是无提交 main。若状态改变，先保留用户文件并调整准备方案。
- [ ] 在受控任务目录创建带时间戳的完整备份归档：现有工程的全部文件及 `.git`，记录归档 SHA256、文件清单、原 HEAD/config；验证设计与计划可从归档恢复。归档不能放进工程内递归打包，不上传网络。
- [ ] 核对用户现有 Git identity，不新增/修改 identity；本阶段无需提交。以 `git ls-remote --symref https://gitee.com/xindonhub/iwiki HEAD` 验证远程默认分支确为 master，访问失败只报告连接阻塞。
- [ ] 仅当 origin 不存在时添加该准确 URL；origin 已存在则先核对，不覆盖。执行受控 `git fetch origin master`，记录 FETCH_HEAD；不拉取远程写权限、不接受账号邀请。
- [ ] 将目标树所有路径与当前未跟踪及忽略文件作逐路径冲突检查，包含文件/目录前缀、大小写、Unicode 等价名和符号链接父路径；检查目标没有覆盖 `docs/superpowers` 审阅材料。冲突即停止，给出确切路径和保留方案；不得 reset --hard、clean 或覆盖复制。
- [ ] 冲突检查通过后，在同一个工程建立候选功能分支 `feature/course-resources-v1`，从已核对的 FETCH_HEAD 开始；执行 `git switch -c feature/course-resources-v1 FETCH_HEAD`。若分支已存在，不覆盖，核验其祖先并交用户选择现有分支或明确新名。
- [ ] 验证 `git merge-base HEAD origin/master`、HEAD、远程、设计/计划 SHA256 和工作树状态；仅宿主代码成为已有工程的 tracked 内容，审阅材料保持未提交。记录已获取的实际基线；若相关代码变化重新定位挂载点。
- [ ] 验证可用 Node 主版本为 18，再 `npm ci`；读取生命周期脚本后执行，仅为本工程安装依赖。缺少 Node 18 则报告，不自动安装运行时；不要在生产数据目录启动或执行 seed/reset。
- [ ] 用临时 `IWIKI_DATA_DIR` 与 `IWIKI_UPLOAD_DIR` 运行已有权限测试和 `npm run build`，保存基线结果。基线失败先区分既有问题与本模块，不静默跳过或顺手扩大重构范围。

准备回退：保留备份，停止写入；先确认准备之后是否有用户或任务的新文件。无后续改动时可从完整备份恢复原工程，由集成负责人逐路径执行并核对清单；有后续改动时先另存这些变更并提交具体恢复方案，禁止用通用清理命令回退。仅取消模块实施则停用功能开关、保留备份和 Git 对象即可，不需要破坏性恢复。后续迁移采取新增表与停用开关，不自动删业务表；正式数据回滚由平台备份流程处理。

### 0.3 执行和测试惯例

所有下文命令在工程根、Node 18 下运行。API/纯前端逻辑测试统一 `node --import tsx --test <测试文件>`，使用已安装的 workspace tsx，不用 npx 自动下载包。数据库测试每文件建立独立临时目录、设置环境变量后动态导入 db；清理关闭连接，仅删本次创建的临时目录。时钟、权限、上传目录、ZIP worker 通过显式依赖注入，断网/撤权测试可确定重现。浏览器验证使用受支持的本地浏览器工具与隔离账号，保存截图和接口结果，不访问生产资料。

每项用一个真实失败的行为测试确认 RED，再实现并确认 GREEN；若已通过，不人为制造失败，检查已有实现并补缺失场景。低风险布局用浏览器验收，不新增镜像实现的测试。完成检查点只报告文件差异、命令、退出码和证据，不执行技能模板中的自动 commit。

## 1 文件归属和依赖图

以下均为工程根相对路径。业务逻辑新建在既有 apps 内；不新增工程或向 @sse/ui 放课程代码。

| 负责人/任务 | 创建文件 | 修改已有文件 | 责任 |
|---|---|---|---|
| 集成 T1 | `apps/iwiki-api/src/services/course-resources/{contracts,schema,repository,rules}.ts`；`apps/iwiki-web/src/types/course-resources.ts` | `apps/iwiki-api/src/db/init.ts` | 类型、附加登记表、规则和仓储 |
| 集成 T2 | 同目录 `host-adapter.ts`、`managed-page-policy.ts` | API `routes/{pages,drafts,wiki-collab}.ts`、`services/collab/collab-service.ts`、`collab/yjs-server.ts`、`services/page-delete.ts` | 宿主授权、创建/写入/删除衔接、受管理字段守卫 |
| 集成 T3 | 同目录 `registration.ts`、`projection.ts`、`sync.ts` | 无其他公共文件 | 原子登记、幂等、业务历史、可恢复索引同步 |
| 集成 T4 | `apps/iwiki-api/src/routes/course-resources.ts`；服务目录 `query.ts`、`maintenance.ts` | `apps/iwiki-api/src/index.ts`；前端 `services/api.ts` | 路由挂载、查询、维护、受控客户端请求 |
| 界面 T5 | `apps/iwiki-web/src/components/course-resources/{CourseLibraryContent,CourseCard,CourseDocumentContent,ResourceDetailsModal}.vue`；`composables/course-resources/useCourseLibrary.ts`；`utils/course-resources-selection.ts` | 无共享视图 | 浏览、筛选、选择、详情、介绍 |
| 贡献 T6 | 同组件目录 `{CourseContributionModal,CourseMaintenanceModal,ResourceReportModal}.vue`；`composables/course-resources/useCourseContribution.ts` | 无上传公共代码 | 表单、去重、上传恢复、维护/举报交互 |
| 下载 T7 | API 服务目录 `{download,zip-worker}.ts`；web `services/course-resources-download.ts` | T4 路由文件仅由集成负责人挂载下载处理器 | ID 解析、安全文件读取、worker ZIP、客户端完整保存 |
| 集成 T8 | `docs/course-resources/{acceptance,platform-dependencies}.md` | web `views/{SpaceView,PageView,PageEditView,SearchView}.vue`、`components/SpaceDocumentList.vue` | 唯一挂载点、普通功能回归、上线依赖证据 |
| 集成 T9 | `docs/course-resources/handoff.md` | 验收文档 | 全量验证、独立审查、用户交付流程 |

每个实现文件旁建对应 `.test.ts`，具体见任务。测试公共夹具只由集成负责人创建 `apps/iwiki-api/src/services/course-resources/test-fixtures.ts`；它不能被生产路由导入。

顺序：0 → T1 → T2 → T3 → T4 →（T5 与 T7 可并行）→ T6 → T8 → T9。T6 在 T4 后也可提前由独立负责人做，但建议首轮仅两组并行，控制共享边界和审查成本。T7 不依赖界面实现；T5/T6 共享类型先固定。T2/T4/T8 的公共文件只归集成负责人，不并行编辑。

## 2 冻结的数据与 API 契约（T1/T4 交付后才能并行）

### 2.1 数据权威来源和边界

所有 ID 为宿主风格不透明 string，版本为从 1 开始正整数；时间服务器 ISO UTC。`Grade = '大一'|'大二'|'大三'|'大四'|'其他'`；`Semester = '春'|'秋'|'其他'`；`ResourceKind = '课件'|'真题'|'其他'`。客户端不能提交 contributorId、createdAt、状态、内部路径或任意 Markdown 作为索引写入参数。

```ts
type Actor = { userId: string };
type Course = {
  id: string; libraryId: string; indexPageId: string; name: string;
  grade: Grade; introduction: string; coverUrl: string | null;
  teacherIds: string[]; version: number;
};
type Teacher = { id: string; libraryId: string; name: string; pageId: string | null };
type UploadRef = { filename: string; originalName: string; mime: string };
type Resource = {
  id: string; courseId: string; pageId: string; teacherId: string | null;
  year: number; semester: Semester; kind: ResourceKind; title: string;
  sequence: number | null; note: string; originalName: string; mime: string;
  sizeBytes: number; downloadName: string; contributorId: string;
  createdAt: string; version: number; status: 'active'|'removed';
};
type ResourceInput = {
  courseId: string; teacherId: string | null; year: number;
  semester: Semester; kind: ResourceKind; title: string;
  sequence: number | null; note: string;
};
type RegisterInput = ResourceInput & {
  upload: UploadRef; idempotencyKey: string;
  overrideDuplicate: boolean; duplicateNote: string;
};
type RegisterResult = {
  resource: Resource; indexSync: 'synced'|'pending'; replayed: boolean;
};
type ModuleErrorCode = 'VALIDATION'|'NOT_FOUND'|'FORBIDDEN'|'CONFLICT'
  |'DUPLICATE_REVIEW_REQUIRED'|'RATE_LIMITED'|'LIMIT_EXCEEDED'
  |'FILE_UNAVAILABLE'|'PLATFORM_DEPENDENCY'|'INDEX_PENDING'|'INTERNAL';
type ModuleError = { code: ModuleErrorCode; message: string;
  fieldErrors?: Record<string,string>; retryAfterSeconds?: number };
```

`Resource` 为授权后 DTO，绝不带存储 filename；存储行另用 `ResourceRow` 包含 filename 和内部 duplicateKey。UploadRef 是当前上传返回的适配输入，originalName/mime 仅用于校验后的展示，sizeBytes 服务端实际 stat 得出。没有平台凭证时不能证明 filename 的实际上传者。启用真实贡献前，平台适配必须返回授权附件句柄；测试夹具不构成线上凭证。

LibraryConfig：`id/rootSpaceId/gradeSpaceIds/enabled/attachmentMode/maintainerIds/version`。gradeSpaceIds 为 Grade→现有 spaceId 映射，显示入口固定前三项。启用/映射只由管理员操作，初始 disabled；必须校验空间是批准的全登录可访问资料库、映射在根空间子树内，不自动创建或开放空间。attachmentMode 首版只有 `blocked|verified`；测试过程可注入 fake platform adapter，但不提供公开 API 的“绕过授权”选项。

表名：`course_libraries`、`course_courses`、`course_teachers`、`course_course_teachers`、`course_resources`、`course_reports`、`course_history`、`course_idempotency`、`course_index_sync`。宿主 pages/spaces 为关联外键，课程库删除默认 RESTRICT；资料移除保留行与原名。唯一 `(library_id, normalized_name)`、课程/资料文档 ID 唯一；idempotency 唯一 `(actor_id,key)` 并保存请求规范摘要，换 payload 重用 key 返回 409。相近资料允许明确仍上传，不给 duplicateKey 加阻止修订版的唯一索引。history 保存实体 ID、before/after/version/actor/time，权限同实体；不保存 token 或文件内容。同步表记录 desiredVersion/appliedVersion、pending/failed、attempts/nextAttemptAt，不假装跨异步平台能力原子化。

### 2.2 宿主适配接口

```ts
interface CourseHost {
  assertLibrary(actor: Actor, libraryId: string, action: 'view'|'contribute'|'maintain'): Promise<void>;
  assertPage(actor: Actor, pageId: string, action: 'view'|'edit'): Promise<void>;
  createDocument(actor: Actor, input: {
    spaceId: string; title: string; markdown: string;
    purpose: 'course-index'|'resource';
  }): Promise<{ pageId: string; revision: number }>;
  runRegistrationTransaction<T>(actor: Actor, fn: (writer: RegistrationWriter) => T): Promise<T>;
  writeIndex(input: { courseId: string; actor: Actor; expectedCourseVersion: number; expectedProjectionVersion: number }): Promise<{ revision: number }>;
  updateResourceTitle(actor: Actor, resourceId: string, title: string): Promise<void>;
}
interface AttachmentPlatform {
  resolveAuthorized(actor: Actor, resourceId: string): Promise<{
    absolutePath: string; sizeBytes: number; verifiedUploaderId: string | null;
  }>;
  validateContribution(actor: Actor, upload: UploadRef): Promise<{
    filename: string; sizeBytes: number; verifiedUploaderId: string | null;
  }>;
}
```

absolutePath 仅服务端内部传递，不能出 DTO。真实适配只在平台提供附件绑定和授权证据后启用；否则抛 PLATFORM_DEPENDENCY。本模块登记 contributorId 始终从 Actor；verifiedUploaderId 不可由前端伪造。上传全局限频是平台验收项，不能通过此接口变量宣称完成。writeIndex 无任意正文/pageId 入参，只能从已登记 courseId 生成内容，内部重查授权与版本。Course.version 只随课程元数据修改增加，course_index_sync.desiredVersion 在任何影响投影的课程/资料变更中增加；两版本均校验，不能用课程版本漏掉新增资料。同步 worker 重试使用已记录的合法贡献触发上下文；用户失权时不借管理员身份绕过，保留 pending 交维护者重试。

### 2.3 API 和响应

路由前缀 `/api/course-resources`，使用现有 authMiddleware 和权限上下文；禁用库返回统一不可用状态。标准成功 JSON 是 DTO，错误 `{error: ModuleError}`；无登录 401、无权不泄露存在性返回404、字段400、版本/重复409、资源限制413、限频/活动任务限制429且 Retry-After、平台依赖503、未预期500。这些为模块新接口契约，不改其他 API 错误格式。

| 方法与路径 | 输入 | 成功 |
|---|---|---|
| GET `/libraries/:libraryId` | Actor | 允许的配置 DTO（不暴露管理账号列表） |
| PUT `/libraries/:libraryId` | 管理员、expectedVersion、映射/maintainerIds/enabled | 配置 DTO；启用真实附件需平台依赖检查 |
| GET `/libraries/:libraryId/courses` | 可选 grade | Course[]，仅授权项 |
| POST `/libraries/:libraryId/courses` | grade/name、可选 introduction/coverUrl | Course，创建正常索引文档 |
| PATCH `/courses/:courseId` | expectedVersion、name/grade/introduction/coverUrl/teacherIds | Course，投影状态 |
| GET `/courses/:courseId` | Actor | `{course,teachers,resources,indexSync}`，各关联文档重查权限 |
| GET `/libraries/:libraryId/teachers` | 可选 q | Teacher[]，可选文档不可见时只保留获准名称，不返回引用 |
| POST `/libraries/:libraryId/teachers` | name、可选 pageId | Teacher；引用必须当前可读 |
| GET `/libraries/:libraryId/search` | q | `{courses:Course[],resources:Array<Resource & {courseName:string,indexPageId:string}>}` |
| POST `/resources/precheck` | ResourceInput | `{duplicates:Resource[]}`，权限过滤 |
| POST `/resources` | RegisterInput | 201 RegisterResult；同 key replay 200 |
| PATCH `/resources/:resourceId` | expectedVersion、业务字段及可选替换 upload | Resource，投影状态 |
| POST `/resources/:resourceId/reports` | reason | `{reportId,status:'open'}` |
| GET `/resources/:resourceId/reports` | 本人或管理员 | 仅授权举报 DTO[] |
| DELETE `/resources/:resourceId` | 管理员、expectedVersion、reason | `{status:'removed',indexSync}`；不物理删附件 |
| GET `/history/:entityType/:entityId` | course/resource、授权维护者 | 业务版本摘要 |
| POST `/history/:entityType/:entityId/restore` | targetVersion、expectedVersion | 新版本结果；不自动回滚正文或原附件 |
| POST `/courses/:courseId/sync` | 维护者 | `{indexSync}`，无任意正文 |
| GET `/resources/:resourceId/file` | Actor | 完整单文件、规范 Content-Disposition |
| POST `/downloads/zip` | `{resourceIds:string[]}` | 完整 ZIP 二进制；文件名 RFC 编码 |

前端 `services/api.ts` 暴露上述 JSON 方法，并提供 `requestCourseFile(resourceId:string,signal:AbortSignal):Promise<CourseFileResponse>`、`requestCourseZip(resourceIds:string[],signal:AbortSignal):Promise<CourseFileResponse>`，`CourseFileResponse={blob:Blob;downloadName:string}`，文件名在适配层从响应头解析。调用 `apiUrl('/course-resources/...')`，不能把服务器 `/api` 再拼进环境前缀。现有 request 函数将 error 当 string，因此新增私有 `requestCourseJson<T>(path:string,options:RequestInit):Promise<T>` 和 `CourseApiError`（status:number、detail:ModuleError），复用 apiUrl/getToken，保留结构化字段；不修改其他 API 错误契约。公开静态 URL 仅在将来平台确认权限后作为预览引用，不作本模块规范下载的替代。

后续任务引用的补充类型在 contracts/web types 明确导出：`CourseRow = Course & {normalizedName:string}`，`ResourceRow = Resource & {filename:string;duplicateKey:string}`；`CourseSearchResult` 为2.3搜索成功体；`CoursePatch` 仅name/grade/introduction/coverUrl/teacherIds可选，`ResourcePatch` 仅teacherId/year/semester/kind/title/sequence/note及可选UploadRef，禁止修改courseId/pageId/contributorId。`CourseClient` 为T4查询方法的Pick，`ContributionClient` 为创建/预查/登记/维护方法加现有uploadFile的Pick；`DownloadClient` 为两二进制方法的Pick；这些仅是类型，不另建通用SDK。`LibraryQuery`、`CourseLibraryState`、`SelectionState` 由T5以该DTO实现，字段/事件见T5断言。

`RegistrationWriter` 仅后端导出：`createDocument(input:{spaceId:string;title:string;markdown:string;purpose:'course-index'|'resource'}):{pageId:string;revision:number}`、`assertLibrary(libraryId:string,action:'contribute'|'maintain'):void`、`assertPage(pageId:string,action:'view'|'edit'):void`。runRegistrationTransaction 在一个 enqueueWrite 回调中开 SQLite 同步事务，writer调用只作同一连接的同步写入及授权；回调不能返回Promise。T3使用该writer创建原生文档与登记，保证同名并发失败回滚不留孤立文档。事务成功后再异步索引/广播与投影；createDocument 的异步外层便利接口不能在这类事务回调中使用。若实际新版宿主创建必须依赖外部异步动作，停止并修订持久化分阶段契约及孤立文档恢复测试，再实施，不能把 async 放进 SQLite 事务。

## T1：登记契约、附加迁移与规则

**Files:** 创建第 1 节 T1 四个 API 文件、web 类型、`schema.test.ts`、`rules.test.ts`、`test-fixtures.ts`；修改 `db/init.ts` 调用附加迁移。迁移函数接收 db，不隐式读生产数据。

**Interfaces:** `initCourseSchema(db: Database.Database):void`；`normalizeCourseName(name:string):string`；`validateResource(input:ResourceInput):ResourceInput`；`buildDownloadName(courseName:string,teacherName:string|null,input:ResourceInput,originalName:string):string`；`compareResources(a:Resource,b:Resource):number`；`makeDuplicateKey(input:ResourceInput):string`。repository 导出 `createCourseRecord(db:Database.Database,actor:Actor,input:Course & {normalizedName:string}):Course`、`getCourse(db:Database.Database,id:string):CourseRow|null`、`listResourceRows(db:Database.Database,courseId:string):ResourceRow[]`、`updateCourse(db:Database.Database,actor:Actor,id:string,expectedVersion:number,patch:CoursePatch):Course`；其他任务用此仓储，不散落跨表 SQL。仓储函数只能接收已经创建的宿主indexPageId，公共创建服务见T3，不先凭空落登记。

- [ ] 在 `schema.test.ts` 写失败测试 `migration_is_additive_and_idempotent`：已有普通文档内容/权限/版本不变；执行迁移两次表结构相同；同库 `" 高等数学 "` 与 `"高等数学"` 创建仅一项成功；资料原名和 removed 行仍保留。
- [ ] 在 `rules.test.ts` 写失败测试：NFKC 的全角 ASCII 等价；课程空名拒绝；课件 teacherId=null 或 sequence=null 拒绝；真题无教师接受；年份非四位拒绝；同年秋在春前、序号2在10前、同时间按ID稳定。

  关键断言（其余同上列精确场景）：
  ```ts
  assert.equal(normalizeCourseName(' ＡＢＣ '), 'ABC');
  const slides: ResourceInput = {courseId:'c1',teacherId:'t1',year:2026,semester:'秋',kind:'课件',title:'极限',sequence:2,note:''};
  assert.throws(() => validateResource({...slides,teacherId:null}));
  assert.equal(buildDownloadName('高等数学','张老师',slides,'原始.pdf'), '高等数学_张老师_2026秋_课件_02_极限.pdf');
  ```
- [ ] 在同文件写命名断言：`buildDownloadName('高等数学','张老师',课件2026秋序号2标题极限,'原始.pdf')` 等于 `高等数学_张老师_2026秋_课件_02_极限.pdf`；真题和其他分别不含教师/序号；标题 `../a:b` 不产生路径分隔符。名称按 UTF-8 总字节最多180，保留扩展名和稳定尾缀；此上限作为实现安全参数，不改变业务字段内容。
- [ ] 运行 `node --import tsx --test apps/iwiki-api/src/services/course-resources/schema.test.ts apps/iwiki-api/src/services/course-resources/rules.test.ts`，确认失败来自缺少对应模块或上述行为，记录 RED。
- [ ] 实现 contracts/schema/repository 的上述类型、外键、索引及版本 CAS；新库 disabled，迁移不自动创建空间、不更新旧 page_config。
- [ ] 实现 rules 函数；服务器与前端使用同契约枚举，web 类型无 Node/db import。重复键使用 JSON 数组规范序列化，避免字符分隔碰撞；序号正整数，必填 title/原名去空，扩展名来自已校验原名。
- [ ] 运行 T1 两测试和 `npm run build:api`，要求退出0、上述断言全部 PASS；检查迁移差异，记录本任务检查点。

## T2：宿主授权适配和受管理文档写入守卫

**Files:** T2 归属文件；创建 `host-adapter.test.ts`、`managed-page-policy.test.ts`。只在相关写路径添加小守卫，不重构整个权限、协同和文档服务。

**Interfaces:** 实现 CourseHost；`assertManagedPageMutation(pageId:string,operation:'content'|'title'|'move'|'restore'|'collab'):void`：课程索引上述操作拒绝，资料文档通用 title 拒绝但正文允许。普通文档无登记时无影响。内部生成写服务不经任意 bypass flag，采用私有函数持有 courseId 授权上下文。`onHostPageRemoved(pageId:string):Promise<void>` 标记关联失效并排队同步；读取同时检查真实宿主状态，不只相信 hook。

- [ ] 写失败测试 `ordinary_page_remains_editable_but_managed_index_is_guarded`：普通文档保存、草稿发布、历史恢复、Yjs、协同合并行为不变；登记索引相同入口均返回受管理说明且正文不变；资源文档正文保存成功，通用改标题拒绝并引导维护表单。
- [ ] 写失败测试 `module_creation_does_not_open_private_space`：私密/团队空间非全登录资料库不被强制公开；无法访问者不能创建/读取；公开已批准库创建课程和资源显式正确 visibility，普通文档默认 private 仍保持。

  对夹具中普通、课程索引、资源文档的真实登记ID执行：
  ```ts
  assert.doesNotThrow(() => assertManagedPageMutation(ordinaryId,'content'));
  assert.throws(() => assertManagedPageMutation(indexId,'content'));
  assert.doesNotThrow(() => assertManagedPageMutation(resourcePageId,'content'));
  assert.throws(() => assertManagedPageMutation(resourcePageId,'title'));
  ```
- [ ] 写失败测试 `removed_or_moved_page_is_never_visible`：软删除课程/资源或移到未获准空间后返回404，搜索/索引/下载不得从旧登记复活其标题。
- [ ] 运行 `node --import tsx --test apps/iwiki-api/src/services/course-resources/host-adapter.test.ts apps/iwiki-api/src/services/course-resources/managed-page-policy.test.ts`，确认 RED。
- [ ] 实现 host-adapter 授权与创建：复用 `buildAccessContext/canViewPageInContext`、空间校验、配额、编辑者登记、原文档 revision 初始化、目录通知与搜索索引；只提取局部可复用创建函数，不调用自己的 HTTP 接口或绕过 quota。
- [ ] 实现 runRegistrationTransaction 与同步RegistrationWriter，把宿主同步文档落库/history/quota复用在单事务内；外部搜索/广播仅事务成功后发出，测试失败事务无新增page和登记。普通页面创建不因此改变默认权限或编辑模式。
- [ ] 将守卫挂到 pages 的标题/正文修改、历史恢复、移动，以及 drafts 发布、wiki-collab、collab-service 的保存与冲突处理、Yjs 入房与持久化路径；删除继续宿主授权并调用状态 hook。复查 MCP/AI 的写工具是否复用这些服务；用 `git grep` 的每个写入点建立“已守卫/不相关”清单，发现新旁路则加确切路径与测试后再继续。
- [ ] 运行 T2 测试、已有 `node --import tsx --test apps/iwiki-api/src/services/permission.test.ts apps/iwiki-api/src/services/permissions-reset.test.ts` 和 API 构建，要求全部0；独立核验不能用前端 disabled 代替服务端守卫，保存检查点。

## T3：贡献事务、幂等与索引可恢复同步

**Files:** `registration.ts`、`projection.ts`、`sync.ts` 及各 `.test.ts`；调用 T1/T2，不改公共上传。

**Interfaces:** `createRegisteredCourse(actor:Actor,libraryId:string,input:{grade:Grade;name:string;introduction?:string;coverUrl?:string|null}):Promise<Course>`；`precheckResource(actor:Actor,input:ResourceInput):Promise<{duplicates:Resource[]}>`；`registerResource(actor:Actor,input:RegisterInput):Promise<RegisterResult>`；`renderCourseIndex(course:Course,teachers:Teacher[],resources:Resource[]):string`；`scheduleCourseSync(courseId:string,actor:Actor):void`；`syncCourseIndex(courseId:string,actor:Actor):Promise<'synced'|'pending'>`。初始后台扫描每30秒、失败指数退避30秒至5分钟，连续5次失败记 failed 并等待维护者重试；这些是进程内扫描而非新任务平台。

- [ ] 写失败测试 `duplicate_final_check_requires_note`：预查无重复后另一贡献先落库，最终登记409 DUPLICATE_REVIEW_REQUIRED；override=true但说明为空仍拒绝；说明非空追加新资料，旧记录和原名不变。
- [ ] 写失败测试 `retry_returns_same_registration`：同用户同 key/payload 两次只生成一文档/一资源；同 key 改 payload409；两人并发同名课程只创建一课程但各自资料不丢；登记账号取服务端 Actor，不能提交伪造账号/时间。

  合成平台适配下，input含同一文件和key：
  ```ts
  const first = await registerResource(actor,input);
  const second = await registerResource(actor,input);
  assert.equal(second.resource.id,first.resource.id);
  assert.equal(second.replayed,true);
  await assert.rejects(registerResource(actor,{...input,title:'另一个标题'}), {code:'CONFLICT'});
  ```
- [ ] 写失败测试 `projection_failure_is_pending_without_reupload`：登记事务成功后 writer 故障返回已登记+pending；重试同步只写一次所需投影；更新介绍和贡献竞争的最终索引包含最新介绍及两份资料，无人工正文覆盖。
- [ ] 写失败测试 `index_is_native_markdown_and_permission_filtered`：H1、两个 H2 和三分组名称准确；有权资料文档/原附件链接存在，无权或回收站关联不渲染标题；同一批版本按规则排序；Markdown 链接标题/URL 安全转义，无可执行 HTML。
- [ ] 写限频失败测试：60秒内5次最终新登记可通过，第6次429且 retryAfterSeconds；幂等成功 replay 不重复计数，预检查不代替最终计数。窗口由注入时钟控制，时间前移/重启行为写入文档。
- [ ] 运行 `node --import tsx --test apps/iwiki-api/src/services/course-resources/registration.test.ts apps/iwiki-api/src/services/course-resources/projection.test.ts apps/iwiki-api/src/services/course-resources/sync.test.ts`，确认 RED。
- [ ] 实现 registerResource：授权→校验→平台 validateContribution→runRegistrationTransaction内重新鉴权/重复/幂等/限频→writer创建资源文档及元数据/history/sync 状态。只将同步SQL写入置于事务，附件读取和异步索引在外；登记成功后的异步投影按pending恢复，失败不物理删附件。
- [ ] 实现 createRegisteredCourse：同名最终校验、宿主索引文档创建与登记同样可重入，避免并发同名留下两个索引；元数据起始version=1，正常文档模式，course_courses唯一约束作为最终保障，文档创建失败不返回课程成功。
- [ ] 实现 renderCourseIndex 和 T2 writeIndex：按课程版本重查，采用宿主 enqueueWrite、revision-writer、quota、indexPageAsync、broadcastCatalogChange；不裸改 pages.content。串行器在 writeIndex 单层使用，避免嵌套 enqueueWrite 死锁；SQL 事务在单队列回调内，不跨 await 保持 SQLite 事务。
- [ ] 实现 durable sync 状态、启动恢复和 retry；成功才能推进 appliedVersion。资料登记和课程更新始终先推进 desiredVersion；被撤权用户的重试停留pending，由有权维护者触发，不能默换管理员。
- [ ] 运行 T3 全测试和 API 构建，要求全部0；故障注入后的数据库与索引历史分别记录，保存检查点。

## T4：查询、维护、举报和 API 接入

**Files:** T4 归属文件，创建 `query.test.ts`、`maintenance.test.ts`、`routes.test.ts`。`routes.test.ts` 将 Express 挂载在 localhost 临时端口，用 Node fetch，无新测试库。

**Interfaces:** `queryCourse(actor:Actor,id:string):Promise<{course:Course;teachers:Teacher[];resources:Resource[];indexSync:'synced'|'pending'}>`；`searchLibrary(actor:Actor,libraryId:string,q:string):Promise<CourseSearchResult>`；`updateResource(actor:Actor,id:string,expectedVersion:number,patch:ResourcePatch):Promise<Resource>`；`reportResource(actor:Actor,id:string,reason:string):Promise<{reportId:string;status:'open'}>`；`removeResource(actor:Actor,id:string,expectedVersion:number,reason:string):Promise<void>`；`restoreMetadata(actor:Actor,entityType:'course'|'resource',entityId:string,targetVersion:number,expectedVersion:number):Promise<Course|Resource>`。`createCourseResourcesRouter(deps:CourseRouteDependencies):Router` 便于 route 测试与下载挂载，依赖为上述业务服务和宿主auth middleware。JSON 方法命名采用 `getCourseLibrary/updateCourseLibrary/listCourses/createCourse/updateCourse/getCourse/listCourseTeachers/createCourseTeacher/searchCourseLibrary/precheckCourseResource/registerCourseResource/updateCourseResource/reportCourseResource/getCourseReports/removeCourseResource/getCourseHistory/restoreCourseMetadata/retryCourseSync`，参数对应2.3。

- [ ] 写失败测试 `search_matches_substrings_after_authorization`：高等数学、张老师、极限三个关键词分别命中课程/资源，课程及资源两组明确；资料包含所属课程回跳ID；无权标题不出现在响应、重复提示或错误，名字相似的普通文档不会成为课程。
- [ ] 写失败测试 `maintenance_uses_versions_and_private_reports`：旧版本修改409且数据不覆盖；贡献者维护自己资料、维护者可管理；一般用户不能改别人的资料或删除；举报本人可读、其他普通用户不可读，管理员可处理；举报不自动隐藏。
- [ ] 写失败测试 `restoring_metadata_does_not_restore_deleted_files`：恢复生成新版本和历史，不回退宿主正文、不重新激活无权/失效附件；改标题由模块同步资源文档标题及去重键，索引待同步可见；移除是 soft 状态且磁盘原文件不删。
- [ ] 写路由失败测试：401/404/400/409/413/429/503 的约定体、Retry-After 和错误脱敏；正文长度/未知字段/任意 URL 拒绝；disabled库不可调用；平台依赖未就绪不能启用真实附件；冒充 contributorId 被拒绝。

  使用隔离Express的授权/无权请求结果：
  ```ts
  assert.equal(denied.status,404);
  assert.equal(JSON.stringify(await denied.json()).includes('受限测试标题'),false);
  assert.equal(stalePatch.status,409);
  assert.equal((await stalePatch.json()).error.code,'CONFLICT');
  ```
- [ ] 运行 `node --import tsx --test apps/iwiki-api/src/services/course-resources/query.test.ts apps/iwiki-api/src/services/course-resources/maintenance.test.ts apps/iwiki-api/src/services/course-resources/routes.test.ts`，确认 RED。
- [ ] 实现 query：先宿主权限过滤，再匹配/分组；教师用于教学关系，非作者；大四/其他在默认入口不显示但授权搜索可见；条件筛选从登记字段获取。
- [ ] 实现维护、举报、历史恢复，校验操作者和 expectedVersion，写 history/sync，按T2受控路径更新资源标题。replace upload 只通过平台 validateContribution，不自动改自由正文或删除原附件。
- [ ] 在 index.ts 挂载模块 router；在 services/api.ts 添加2.3方法和认证二进制请求封装，复用其base/token机制。把上传 `{url,filename,name,type}` 的读取留给贡献适配，保持 api.uploadFile 原代码及请求返回不变。
- [ ] 运行 T4 测试和 `npm run build`，要求全部0；输出冻结契约及三类测试账号（贡献者/维护者/无权用户）合成fixture，通知后续任务仅消费该契约，保存检查点。

## T5：课程入口、文档浏览与选择状态

**Files:** T5 归属文件；创建 `utils/course-resources-selection.test.ts` 和 `composables/course-resources/useCourseLibrary.test.ts`。共享视图挂载由 T8 完成；可先用内部开发 fixture 展示组件，不增加产品路由。

**Interfaces:** `useCourseLibrary(libraryId:Ref<string>,client:CourseClient)` 输出 courses/currentCourse/filters/selection/loading/error、loadCourse(id)/setFilters(filters)/toggleResource(id)/clearSelection；`createSelectionState()`、`reduceSelection(state,event):SelectionState`；组件 props `libraryId` 或 `courseId`、通过 typed emits 调用贡献和下载。CourseClient 采用 T4 已冻结请求类型；不导入后端实现或 db。

- [ ] 写失败测试 `selection_never_keeps_hidden_items`：切换课程、改变教师/年份/学期均清空选择并给可读提示；资源ID去重；删除不可下载项；空选择不调用下载；20项后提示限额，不取消前20项。

  SelectionState含courseId/selectedIds/notice，事件含course-changed/resource-toggled/filters-changed：
  ```ts
  const selected = {...createSelectionState(),courseId:'c1',selectedIds:['r1']};
  assert.deepEqual(reduceSelection(selected,{type:'course-changed',courseId:'c2'}).selectedIds,[]);
  assert.deepEqual(reduceSelection(selected,{type:'filters-changed'}).selectedIds,[]);
  ```
- [ ] 写失败测试 `stale_course_response_cannot_replace_current_course`：先A后B，A晚返回仍展示B；query denied 显示权限状态且不残留旧标题；pending同步仍呈现已登记资源及提示。
- [ ] 运行 `node --import tsx --test apps/iwiki-web/src/utils/course-resources-selection.test.ts apps/iwiki-web/src/composables/course-resources/useCourseLibrary.test.ts`，确认 RED。
- [ ] 实现状态函数/composable，仅消费T4 DTO；筛选基于 teacherId/year/semester，数量和已知总大小可见；关联信息隐藏时不将作者代入教师。
- [ ] 实现 CourseCard/LibraryContent：搜索、前三年级入口、贡献入口、响应网格；卡片只名称/可选图，图片缺失保留可点击名称；真实 link 使用现有 app-path/wiki-link helper。
- [ ] 实现 CourseDocumentContent/ResourceDetailsModal：课程名H1、两H2、介绍3行、长文展开/收起、三类分组、条目标题及类型、详情/下载/举报；短介绍无多余按钮。PC hover仅补充，移动菜单和键盘可直接打开同一详情。资料链接进入宿主原文档，未知格式明确下载提示。
- [ ] 运行 T5 测试和 `npm run build:web`，要求0；在1440、768、390px验证卡片字段、三行展开、键盘焦点、筛选和移动菜单，记录截图待T8集成复验，保存检查点。

## T6：贡献、维护表单和上传恢复

**Files:** T6 归属文件及 `useCourseContribution.test.ts`。不修改 uploads、upload-handler、upload-store 或 api.uploadFile；通过client注入接现有上传。

**Interfaces:** `useCourseContribution(client:ContributionClient)` 输出 draft/errors/stage/uploadedRef/idempotencyKey、precheck()/uploadAndRegister()/retryRegistration()/resetAfterSuccess()；stage 为 `editing|checking|duplicate|uploading|registering|registered-pending|complete|failed`。upload 成功保留 UploadRef 与同key，重试仅登记；ModuleError 用字段和可读提示，不销毁表单。

- [ ] 写失败测试 `conditional_fields_and_duplicate_override_are_enforced`：课件教师/顺序必填，真题教师可空，全部共有字段必填，年份四位、学期三枚举；重复仍上传无说明不能继续，保留原上传和备注。
- [ ] 写失败测试 `registration_retry_does_not_upload_again`：upload mock调用一次，登记先断网后成功，第二次请求同key同filename，草稿不丢；409保持输入并要求核对版本；pending显示已登记待同步，不能让用户重复提交。

  首次登记抛network、重试返回同一资源的client夹具：
  ```ts
  await flow.uploadAndRegister();
  await flow.retryRegistration();
  assert.equal(uploadCalls.length,1);
  assert.equal(registerCalls[0].idempotencyKey,registerCalls[1].idempotencyKey);
  assert.equal(registerCalls[0].upload.filename,registerCalls[1].upload.filename);
  ```
- [ ] 写失败测试 `new_course_teacher_flow_uses_server_uniqueness`：新课程仅年级/课程名，服务器同名409改选已有课程；教师新增再选择，禁止把新教师创建人当上传者；取消文件选择后已提交资源不被删除。
- [ ] 运行 `node --import tsx --test apps/iwiki-web/src/composables/course-resources/useCourseContribution.test.ts`，确认 RED。
- [ ] 实现贡献状态：字段/预检查→已有上传→登记；本地50MiB预检只是UX，服务端校验仍权威；api.uploadFile中不增加新字段。平台依赖未就绪时明确开发fixture模式，不调用真实受限附件接口。
- [ ] 实现弹层表单、新课程/教师选择、疑似重复和仍上传说明、可前台匿名但后台登记账号；实现维护元数据、版本冲突、历史恢复范围说明、举报理由，所有操作无新产品页面。
- [ ] 运行 T6 测试与web构建，要求0；浏览器测试上传进度、取消、断网再登记、双击提交、表单键盘操作和390px操作，保存完整成功及失败流程证据与检查点。

## T7：单文件规范下载与受控 ZIP

**Files:** T7 归属文件；创建 `download.test.ts`、`zip-worker.test.ts`、web `course-resources-download.test.ts`；T4 路由追加处理器由集成负责人操作。

**Interfaces:** `downloadResource(actor:Actor,resourceId:string,signal:AbortSignal):Promise<DownloadArtifact>`；`createResourceZip(actor:Actor,resourceIds:string[],signal:AbortSignal):Promise<DownloadArtifact>`；`DownloadArtifact = {path:string;downloadName:string;sizeBytes:number;dispose():Promise<void>}` 仅服务端；`saveCourseDownload(client:DownloadClient,ids:string[],signal:AbortSignal):Promise<void>` 在完整2xx Blob后才触发保存。文件/ZIP都采用受控临时产物，发送完成/异常/取消统一dispose。

- [ ] 写失败测试 `zip_limits_use_unique_ids_and_actual_bytes`：重复ID按ID去重；20项及100MiB接受、21项或多1字节413；metadata虚报大小不能绕stat；用户1/global2活动超限429；同用户60秒第3次请求429且 Retry-After。

  小型真实合成文件及授权夹具（尺寸边界另用稀疏文件或注入stat确定重现）：
  ```ts
  await assert.rejects(createResourceZip(actor,twentyOneIds,signal),{code:'LIMIT_EXCEEDED'});
  const archive = await createResourceZip(actor,['r1','r1','r2'],signal);
  assert.equal(new AdmZip(archive.path).getEntries().length,2);
  await archive.dispose();
  assert.equal(existsSync(archive.path),false);
  ```
- [ ] 写失败测试 `unsafe_files_are_rejected_before_packaging`：`../`、绝对路径、basename含分隔符、symlink、目录/非普通文件拒绝；本地路径不在错误中；任意外站URL输入400，不触发网络fetch。文件来自 UploadPlatform 授权且在宿主允许上传目录内。
- [ ] 写失败测试 `zip_is_complete_or_fails_and_rechecks_access`：生成中删除文件/权限撤销/资源移除/读取异常整批失败，不能送出任一zip；失权项不给标题；有权同名文件两项都在ZIP，用稳定resourceId后缀，不包含目录路径。
- [ ] 写失败测试 `cancel_timeout_crash_cleanup_release_resources`：取消或120秒超时 terminate worker、并发槽回收、临时目录清除；重启扫描只清理模块自己创建的 `iwiki-course-zip-*` 目录且超过15分钟，不误删其他上传/用户文件；ZIP输出超过100MiB拒绝。
- [ ] 写客户端失败测试：500/429/partial-body断流不调用save；完整2xx才触发save；Content-Disposition中文名可用，成功/失败/取消后 URL.revokeObjectURL 和loading复位，选择保留供重试。
- [ ] 运行 `node --import tsx --test apps/iwiki-api/src/services/course-resources/download.test.ts apps/iwiki-api/src/services/course-resources/zip-worker.test.ts apps/iwiki-web/src/services/course-resources-download.test.ts`，确认 RED。
- [ ] 实现文件授权与读取：初检全部项→真实大小→固定允许文件句柄→生成→再次权限/状态校验→发送；lstat/realpath/普通文件/目录包含校验，支持平台已有存储布局，不信客户端url/path。可用O_NOFOLLOW平台下安全打开并fstat，对不支持该能力的平台失败关闭或采用平台可信句柄；不要悄悄弱化symlink边界。
- [ ] 实现ZIP worker：复用现有adm-zip，在独立worker运行；最多100MiB输入，不在Express积累无界Buffer；worker设置oldGeneration内存上限256MiB，压缩临时产物先计输出再返回。父进程超时120秒和abort主动terminate。adm-zip本身需读取和压缩缓冲，必须用峰值资源测试确认边界；若现有依赖无法满足这些限制，报告所需流式库方案供平台确认，不能降限额或假装通过。开发tsx和编译dist的worker入口分别显式解析 `.ts/.js` 并测试两模式。
- [ ] 实现单文件规范名、ZIP条目去路径/重名后缀、Content-Disposition；下载路由不把 path/dispose 序列化。绑定 abort/close，并在发送结束后销毁临时产物；已经开始HTTP发送的网络故障只能由客户端完整响应判定阻止保存，不宣称可撤回已发送字节。
- [ ] 运行T7测试、API/web构建，再在编译后的API用合成20×5MiB文件测峰值内存、timeout/abort以及其他查询响应；按服务器预算记录结果。要求无崩溃、槽释放且临时目录清洁；内存预算不满足则阻塞下载验收并提出依赖调整，不扩大运行时内存隐藏问题。保存检查点。

## T8：既有页面挂载、集成回归和平台依赖验收

**Files:** 第1节T8文件；不改router路由定义、全局DocCard或 @sse/ui；模块组件由明确库/课程登记返回识别，不从标题猜测。

**Interfaces:** SpaceView/SpaceDocumentList 按已注册 libraryId 挂 CourseLibraryContent；PageView 按 indexPageId→courseId 挂 CourseDocumentContent；PageEditView 对受管理课程跳转维护入口但普通资源正常编辑；SearchView 仅课程模式调用 searchCourseLibrary；默认全平台搜索继续宿主行为。课程模式用现有搜索 query 状态，无新route。

- [ ] 先建立失败的集成验收清单：课程空间显示三入口与精简卡片；未登记空间维持原列表；同名普通文档仍普通；历史大四/其他可搜索及原链接阅读；课程原生导出包含H1/H2和链接，pending提示不伪称完成。
- [ ] 挂载T5/T6/T7，保持平台头部/侧栏/路径前缀/登录跳转；阅读和编辑页不会出现双H1、两份资料列表或嵌套滚动；普通资料文档调用现有预览，没预览能力保留明确下载。
- [ ] 在隔离开发库完成三个账号端到端：贡献新课和教师→去重说明→登记→投影→搜索→维护版本冲突→举报→管理员移除；每步保存request状态、数据库计数、相关截图；无权账号的搜索/详情/下载不泄露标题。
- [ ] 在1440/768/390px验收键盘卡片与展开、选择清空、菜单、零选禁用、20项/100MiB提示、未知格式与中文名；新课程、旧课程、多教师、无图、超长介绍、empty/error/loading/pending状态均覆盖。

  验收记录的可检查结果为：入口标签严格 `['大一','大二','大三']`；卡片可见文字严格为课程名；介绍折叠 computed line-clamp=3、展开后全文可读；筛选后 selectedIds=[]；无权下载HTTP404且保存事件数0。通过受支持浏览器DOM/截图读取记录，不因静态模板包含这些文字就判PASS。
- [ ] 回归普通空间创建/编辑/草稿/恢复/Yjs协作、文档权限/搜索/导出、现有上传50MiB和类型规则；检查源码差异确认共享上传接口和返回未被改动。
- [ ] 在platform-dependencies.md记录D01证据：平台授权附件端点、附件到文档的绑定、旧静态URL权限处理、直连未登录/失权阻断、预览兼容、部署前后测试版本。平台未实现则状态 BLOCKED，不启用真实附件。
- [ ] 同文档记录D02证据：平台返回实际上传者可验证标识/可信句柄、不能登记他人附件、不同平台入口全局上传限频；没有证据仍 BLOCKED，本模块记录登记账号不改口为上传账号。
- [ ] 执行全部本模块 API/web逻辑测试、既有权限测试与 `npm run build`；结果退出0，浏览器无新增console/API错误。更新acceptance.md R01–R25对应证据，未完成依赖清楚标注，保存检查点。

## T9：独立审查与用户交付

**Files:** `docs/course-resources/handoff.md`、acceptance.md；只修审查指出的必要差异，修复由各文件负责人执行并重跑受影响测试。

- [ ] 对实际基线和当前diff做独立审查，重点权限、受管理写旁路、数据并发、下载资源界限、普通文档回归；审查者只读，不并行改共享文件；每项问题给文件位置、复现和严重性。
- [ ] 修复阻塞问题后重新执行受影响测试；最终完整构建一次即可，无新改动不反复全量跑。交付精确HEAD/工作树diff摘要、测试命令退出码、迁移/回退、依赖状态和证据路径。
- [ ] 在handoff.md按附件准备候选流程：用户提交推送功能分支→协调共享测试站并部署该分支→验证→Gitee PR→管理员合并master→测试master整体验收→管理员发布同一已验收release。正式推送/PR之前复核D04的团队流程，用户操作或另行授权。
- [ ] 列明D01/D02仍BLOCKED时只可交付合成演示与代码审阅、不能声称真实资料权限验收完成；不访问生产数据或部署台。无需为本轮计划收集Gitee登录、测试站凭证。

## 3 并行执行安排与项目归属

建议选择按任务实现与独立审查的方式；用户要求的可见窗口通过Codex项目任务创建，不能只用隐藏协作者充当这些窗口。集成负责人先完成0–T4、冻结契约，再开两个项目内可见任务：A“课程浏览与贡献”（T5/T6新前端文件）；B“资料下载与验证”（T7新服务及测试）。共享挂载补丁交集成负责人T8处理，审查只读。

执行时重新 `list_projects` 核对同一 projectId/path 及可用模型，再 `create_thread`，target.type=project、projectId上述准确ID、environment按真实Git状态选择受支持worktree。该创建必须发生在本计划获审阅且用户选择执行方式以后。工作树属于既有iwiki项目的隔离Git工作区，不重新创建工程；应用工具返回的真实目录才可写入。不使用只绑定local的窗口冒充隔离；如worktree不可用，则严格划分新文件写入范围，两个任务不能编辑公共文件，由集成负责人串行合并。

若采用受支持create_worktree，先使用using-git-worktrees技能并检查list_artifacts，复用适合的现有工作树。项目任务从已明确的功能分支起点创建；不遗漏未提交共享契约。用户未授权提交时，集成负责人以可审阅的文件补丁把T1–T4固定版本同步到各工作树，记录SHA/文件清单；任务不得从旧master猜接口，也不得为方便同步擅自commit。合并补丁必须检查共享基础、冲突和文件归属。若支持的工作树无法准确传递当前未提交状态，则选严格本地写入范围，不创建脱离契约的分支。

常规UI/确定规则可用gpt-6-luna或当时等价高效模型medium；集成/授权/ZIP资源边界用gpt-6.1-sol high；独立终审用当时可用的强模型high。用户已授权自行合理选择，不默认所有窗口最高模型；执行时以工具可用列表为准。每个任务提示携带设计+计划路径、实际基线、契约摘要、允许写入清单、合成数据限制、禁止提交推送和阻塞回报方式。创建新任务不迁移旧会话、不改应用数据库，不用侧栏分类伪装项目绑定。

备选方式：同一负责人按上述顺序串行实现，完成后独立终审。成本低且共享文件协调少；独立审查发生较晚。无论选哪一种，先审阅本计划；“之前认可设计”不省略这一步。

## 4 阶段验收、需求覆盖与交付证据

| 阶段 | 任务 | 必须给出的证据 |
|---|---|---|
| 安全准备/契约 | 0、T1、T2 | 原工程备份、真实远程/祖先/HEAD、文档SHA不变、附加迁移、普通文档守卫回归、固定接口 |
| 登记/索引/接口 | T3、T4 | 幂等/并发/重复说明、pending故障恢复、版本历史、授权过滤、API错误契约 |
| 交互/下载 | T5、T6、T7 | 草稿恢复、移动键盘截图、完整ZIP内容、超限撤权取消、资源峰值测试 |
| 集成/平台验收 | T8 | 原生路由/导出/协同回归、R01–R25证据、D01/D02平台实证或BLOCKED |
| 交付审查 | T9 | 独立审查结论、最终build/test、迁移回退、用户推送及团队流程候选 |

| 需求 | 对应任务 |
|---|---|
| R01 | T3/T8 |
| R02、R03、R04、R05 | T5/T8 |
| R06、R07、R08 | T4/T5/T7/T8 |
| R09 | T4/T8 |
| R10 | T3/T6 |
| R11、R12、R13、R14 | T1/T3/T6 |
| R15 | T3/T6 + D02 |
| R16 | T1/T7 |
| R17、R18 | T1/T3 |
| R19 | T2/T4/T8 + D01 |
| R20 | T3/T4/T6 + D02 |
| R21 | T1/T4，输出稳定ID和结构，不实施双链 |
| R22 | T2/T3/T8 |
| R23 | T3/T5/T7 |
| R24 | T6/T8 |
| R25 | 0/第3节/T9 |

`acceptance.md` 每条记录：需求ID、用例、测试命令/浏览器动作、预期/实际、退出码、截图或日志路径、基线、PASS/FAIL/BLOCKED。不得把源码阅读、函数存在或 mock授权通过作为真实平台权限验收。无权项日志不写标题/path/token；截图只有合成数据。

## 5 计划自查与审阅入口

已对设计14节及R01–R25逐项映射；D01/D02明确依赖，D03自动索引与编辑守卫有T2/T3，D04有T9候选流程。五项Review Focus分别有明确测试；新接口命名和DTO由T1/T4冻结再并行；每项有失败行为测试或浏览器验收、GREEN命令和检查点。所有写入均留待计划审阅后，没有将本计划伪装成已实现代码。

下一步只需要审阅此计划并选择：按任务实现/独立审查（推荐，可在契约完成后开两组项目内窗口），或同一负责人串行实现/最终独立审查。实际部署前才需要平台负责人完成D01/D02与团队流程确认，不以这些依赖强迫现在提供账号或生产权限。

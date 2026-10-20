# 学生组织传承库 API

基础路径 `/api/heritage`。所有请求复用真实 iWiki `Authorization: Bearer <session token>`；禁止使用用户 ID 充当 token。只读 API token 无写权限。所有响应 `Cache-Control: private, no-store`。错误 JSON `{error: string}`（中文）；401 重新登录，403 无权限，404 不存在或不可见，409 数据变化需刷新后编辑，413 内容超限，429 生成繁忙。JSON 正文限 256 KB，字符串字段拒绝未知身份/权限字段。

所有稳定 ID 都是字符串。时间戳 ISO 8601；活动和评价日期 `YYYY-MM-DD`。普通列表默认 50，`limit=1..100`、`offset=0..100000`，返回数组。组织成员图当前最多 1000 条任职；bootstrap 自己的申请最多 100 条。各 ID 从服务器 DTO 获取，不应依赖默认种子 ID。

## DTO

```ts
type Role = "member" | "department_leader" | "organization_leader";
type Visibility = "private" | "organization" | "public";
type Organization = {
  id: string;
  name: string;
  description: string;
  version: number;
};
type Department = {
  id: string;
  organizationId: string;
  parentId: string | null;
  name: string;
  version: number;
};
type Membership = {
  displayName: string;
  id: string;
  userId: string;
  organizationId: string;
  departmentId: string | null;
  role: Role;
  startedAt: string;
  endedAt: string | null;
};
type Application = {
  applicantName: string;
  id: string;
  userId: string;
  organizationId: string;
  departmentId: string | null;
  role: Role;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  decidedBy: string | null;
  version: number;
  name?: string;
};
type Attachment = {
  id: string;
  recordId: string;
  name: string;
  sizeBytes: number;
  createdAt: string;
};
type WorkRecord = {
  tags: string[];
  id: string;
  userId: string;
  membershipId: string;
  activityId: string;
  organizationId: string;
  departmentId: string | null;
  title: string;
  content: string;
  reflection: string;
  visibility: Visibility;
  createdAt: string;
  updatedAt: string;
  deletedAt: null;
  version: number;
  authorName: string;
  activityTitle: string;
  canManage: boolean;
  files: Attachment[];
};
type Activity = {
  id: string;
  organizationId: string;
  departmentId: string | null;
  title: string;
  content: string;
  date: string;
  createdBy: string;
  version: number;
  canManage: boolean;
};
type Evaluation = {
  id: string;
  membershipId: string;
  teacherId: string;
  periodStart: string;
  periodEnd: string;
  rating: "优秀" | "称职" | "不称职";
  comment: string;
  updatedAt: string;
  version: number;
};
```

tags 最多 8 个，每个 1–30 字，去重；新建省略为空数组，编辑省略保留已有标签，传 [] 清空。前端按标签文字固定颜色映射，不将人工标签伪称 AI 标签。

工作正文、主文档和复盘为自由 Markdown；前端使用禁止原生 HTML 的既有安全 Markdown renderer。记录拥有者可编辑和软删除；负责人/教师也不能代看或修改其他人的私密文档。`content` 最多 100000 字符、`reflection` 20000、标题和名称 200、组织说明 2000、评价说明 5000。

## 登录与组织

- `GET /bootstrap` → `{user:{id,name},permissions:{isTeacher,isPlatformAdmin},organizations:Organization[],departments:Department[],memberships:Membership[],applications:Application[]}`。不种虚构用户、角色、评价和工作记录。部门列表可用于申请下拉框，无须先加入组织。
- `GET /organizations/:id` → `{organization,departments,members:Array<Membership & {name,canViewTimeline}>}`。仅本组织成员、指导教师和平台管理员；members 是真实任职简介，无私密字段/正文/其他组织任职。根据 `canViewTimeline` 显示详细页按钮。
- `PUT /organizations/:id` `{name,description,expectedVersion}` → Organization。仅组织总负责人。
- `POST /departments` `{organizationId,parentId:null|string,name}` → Department，201。组织负责人可新建根节点；部门负责人可在自己部门下新增。
- `PUT /departments/:id` `{name?:string,parentId?:null|string,expectedVersion}` → Department。所属部门负责人可改名；`name` 省略保留原名，显式空名称仍拒绝；`parentId` 省略表示层级不变，显式传 null 才移到根级；移位需总负责人，检查同组织和树循环。
- `DELETE /departments/:id?expectedVersion=N` → `{deleted:true}`。仅负责人；有子节点、任职、申请、活动或历史记录的节点不可删除，保护历史引用。

组织图谱默认浏览模式，组织/部门负责人从页顶进入编辑模式。组织负责人可新增直属组织的部门、增删改移部门、编辑介绍；部门负责人仍仅能维护自己负责的部门。保存成功保留编辑模式；切换组织或有效任职范围变化时退出并关闭旧弹窗。

- `PUT /organizations/:orgId/members/:id/department` `{kind:'membership'|'archive',departmentId:null|string,expectedDepartmentId:null|string,expectedVersion?:number}` → `{id,departmentId}`。仅本组织总负责人；两个部门字段均必填，档案还必须带当前 `expectedVersion`。组织级成员汇总区域及成员详情提供入口，汇总区域本身不是可改名/删除的真实部门。
- 调整正式成员时结束旧任职并建立相同身份的新任职，原工作记录、活动和评价保持原归属；已有相同目标任职返回 409。组织负责人保留组织级，部门负责人不能移到无部门状态。已绑定档案与同一节点上的当前任职在同一事务中调整；未绑定档案只更新原档案部门和版本，不创建账号或授予身份。临时测试任职的替代行同步登记，恢复真实身份时一并清理。

## 申请、审批与管理员引导

- `POST /applications` `{organizationId,departmentId:null|string,role,applicantName?:string}` → Application，201。applicantName 为 1–50 字姓名，省略使用真实账号显示名；该姓名仅作任职展示，不改变服务器账号身份。每次可新增一个任职申请，提交后可继续申请不同部门/职务。`department_leader` 必选部门；`organization_leader` 不可选部门。申请绝不立即生效，重复待审或已有相同有效任职 409。
- `GET /applications?organizationId=...` → 当前调用者可审批的 pending Application[]（含申请人 name）。总负责人审批本组织 member/department_leader；部门负责人仅审批本部门 member；平台管理员处理 organization_leader；所有人禁止自审。
- `POST /applications/:id/decision` `{decision:'approved'|'rejected',expectedVersion}` → Application。状态更新和任职创建在同一事务，重复/并发审批 409。
- `GET /admin/users?q=搜索文字` → `Array<{id,name}>`，仅平台管理员，必填 q，支持分页；不返回邮件、OAuth 标识等敏感字段。
- `POST /admin/grants` `{userId,role:'teacher',enabled?:boolean}` 或 `{userId,role:'organization_leader',organizationId,enabled?:boolean}` → `{userId,role,organizationId?,enabled}`。仅平台管理员对真实账号操作，禁止自授，省略 enabled 等价 true。教师与组织负责人可撤销，下一次请求生效；撤销组织负责人保留历史任职。

## 活动与个人文档

- `GET /activities?organizationId=...&departmentId=...` → Activity[]。下拉列表只含任职范围内活动；departmentId 筛选同时包含组织级活动。教师可查看全部活动，但教师身份不赋予创建活动权限。
前端入口：相应组织图谱页顶“新建活动”，在浏览模式即可使用；创建后可查看活动主文档，并供符合任职范围的成员在足迹表单选择。创建权限按当前组织/部门负责人任职计算，纯教师及普通成员没有入口。

- `POST /activities` `{organizationId,departmentId:null|string,title,content,date}` → Activity & `{contributions:WorkRecord[]}`，201。仅范围内负责人；部门负责人不能开组织级活动。
- `GET /activities/:id` → Activity & `{contributions:WorkRecord[]}`，贡献最多 100 条，逐条按访问者权限过滤。更多贡献使用 `/records?activityId=...&offset=...`。
- `PUT /activities/:id` `{title,content,date,expectedVersion}` → 同上。创建后组织/部门不变；版本冲突 409。
- `POST /records` `{membershipId,activityId,title,content,reflection,visibility,tags?:string[]}` → WorkRecord，201。必须选择本人有效任职及同组织、本部门或组织级已有活动。任职 ID 决定归属，不能由客户端冒填 author/user/role。
- `GET /records/:id` → WorkRecord。
- `PUT /records/:id` `{title,content,reflection,visibility,tags?:string[],expectedVersion}` → WorkRecord。所属任职和活动不可通过编辑换绑。只修改本人记录，无需仍拥有负责人权限。
- `DELETE /records/:id?expectedVersion=N` → `{deleted:true}`。软删除即时阻断所有详情、附件、书房、复盘和活动贡献入口。
- `GET /records` → WorkRecord[]。支持 organizationId、departmentId、activityId、userId、membershipId、tag（单个标签精确匹配）、search（标题/正文，按字面匹配，最长 100 字，超出部分截断）及分页。按 userId 或 membershipId 枚举他人完整历史时 organizationId 必填（缺失或不匹配范围一律 403），且需额外的负责人/教师范围权限，部门负责人只返回负责部门记录。
- `GET /members/:userId/timeline?organizationId=...` → WorkRecord[]。organizationId 必填，可加 departmentId、membershipId、分页。本人可看自己的全部可用记录；组织负责人本组织；部门负责人本部门；教师全部组织。所有情况仍排除他人 private。
- `GET /library` → 仅 public WorkRecord[]，筛选同 `/records`。
- `GET /library/archives` → 当前账号有权读取的 ArchiveDocSummary[]，支持 organizationId、departmentId、search（标题及正文，截断至100字）、tag、limit、offset。历史策划案标签固定为「策划案」；其他标签返回空。权限与文稿详情一致：本组织当前成员、教师、平台管理员或本组织已绑定档案本人。按源文稿唯一ID汇总，不因多人引用而重复，不要求档案先绑定账号，不复制或修改历史足迹。仅返回列表元信息及去重的引用足迹数；原文及原件沿用认证详情/下载接口。前端将其与公开 WorkRecord 合并展示，复盘成果池仍只读取公开的非空复盘。
- `GET /reflections` → 仅有非空 reflection 的 public WorkRecord[]，筛选同 `/records`。均实时读取唯一源记录，不复制内容。

`private` 仅作者；`organization` 同组织当前成员或教师；`public` 所有已登录用户。普通成员可读组织共享单篇资料，但不允许查看他人完整时间轴。平台管理员身份本身不豁免记录私密/组织权限。

## 附件

`POST /records/:id/files` 原始二进制正文，`Content-Type: application/octet-stream`，`X-Filename: encodeURIComponent(originalName)`，返回 Attachment，201。只能给本人未删除记录上传。单文件 20 MB，每记录最多 50 个/200 MB，空正文（0 字节）直接 400 拒绝，文件名不允许路径和控制字符。

`GET /files/:id` 使用同样真实 Bearer token 认证，成功返回原始字节；`application/octet-stream`、`attachment`、nosniff、CSP sandbox。附件位于独立私有目录，禁止静态文件直链。前端通过认证 fetch 转 Blob 触发下载；不能直接放不带 token 的 URL。图像可在客户端验证 MIME 后使用 Blob URL 展示，并及时 revokeObjectURL。权限继承源记录，每次读取重新检查；隐藏文件也不会通过 metadata 泄露。

## 教师评价

- `GET /evaluations?membershipId=...&organizationId=...` → `Array<Evaluation & {userId,organizationId,departmentId,role,memberName}>`。教师可查全部，本人仅自己的评价；负责人不会获得教师评价权限。
- `POST /evaluations` `{membershipId,periodStart,periodEnd,rating,comment,expectedVersion?}` → Evaluation。仅服务器授予的教师角色。期间需有效且与该任职期间相交；三种评级严格校验。首次保存省略 expectedVersion，相同任职+期间已有评价则 409；编辑带当前 expectedVersion。多任职精确绑定 membershipId。

## 教师评价汇总与漏评提醒

- `GET /evaluation-reports/preview?periodStart=YYYY-MM-DD&periodEnd=YYYY-MM-DD&organizationId=...&departmentId=...` → `{periodStart,periodEnd,organizationId,organizationName,departmentId,departmentName,rows,archives,total,evaluated,missing}`。组织和部门可省略；选择部门必须同时选择其所属组织，未知字段拒绝。
- `POST /evaluation-reports` `{periodStart,periodEnd,organizationId?,departmentId?,allowIncomplete?:boolean}` → 保存的汇总（上述字段加 `id,createdAt,teacherName`），201。每次从数据库重新检查，漏评默认 409；明确传 `allowIncomplete:true` 才可保留未评价行。两个名录均为空时 400。
- `GET /evaluation-reports?limit=1..100&offset=0..100000` → 当前教师自己的汇总摘要数组（不含 rows/archives），按生成时间倒序。
- `GET /evaluation-reports/:id` → 保存时的完整汇总快照；`GET /evaluation-reports/:id/workbook` → 相同快照生成的 `.xlsx`，认证附件下载，`nosniff`。每次读取重新验证教师资格和创建者身份，他人报告 404，撤权后 403。
- `GET /evaluation-memberships/:id` → `Membership & {name,canViewTimeline:true}`，仅教师，用于精确定位已结束或不在当前图谱名单中的任职。客户端还须核对任职所属用户和组织。

本期按**任职**统计，不按姓名去重；包含与考核期间相交的已结束任职，没有图谱 1000 行或评价列表分页的截断。每条任职采用与考核期间相交的评价，按评价结束日期、更新时间、ID 倒序取第一条，并在表格显示其实际评价期间。没有相交评价即为漏评。`rows` 包含任职编号、账号编号、姓名、组织/部门、职务、任职日期和选中评价（评级、评语、教师、评价期间、更新时间），不包含工作记录或私密文档。

`archives` 是独立的历史档案及其教师评级，没有考核日期，不参与本期任职总数/已评价/漏评。Excel 分为「本期任职评价」和「历史档案评级（不计本期考核）」两张工作表；所有单元格写入纯字符串，姓名和评语不能成为公式。生成后 JSON 快照保存在 `heritage_evaluation_reports`，后续评价/任职/姓名变更不改旧报告。

漏评列表中的「去评价」携带具体 `membership`、`org`、`periodStart`、`periodEnd`，跳转个人时间轴并选择对应任职。页面的学期预设按上海日期取秋季 8 月 1 日至次年 1 月 31 日、春季 2 月 1 日至 7 月 31 日，可直接改为自定义期间；这只是筛选预设，不修改学校校历或任职数据。导出记录仅创建教师可见，不授予组织负责人、普通成员或仅平台管理员教师权限。

## 策划案文稿与历史人物评级

策划案原件承载为可读的「策划案文稿」：`heritage_archive_documents` 以原件 sha256 为主键关联，档案时间轴里引用同一校验值的来源自动带 `documentId`，前端一键跳转文稿页（正文 Markdown 呈现，附原件认证下载与出处回链）。

- `GET /archives/documents?organizationId=...` → `ArchiveDocSummary[]`（含 `citedEntries` 引用计数）。门禁同档案名录：本组织成员、教师、平台管理员或本组织已绑定档案本人。
- `GET /archives/documents/:id` → `ArchiveDocDetail & {citations}`。citations 为引用该文稿的时间轴条目 `{entryId,title,date,dateLabel,personId,personName,locator}`。
- `GET /archives/documents/:id/original` → 原件字节。真实 Bearer 认证，`application/octet-stream`、`attachment`（UTF-8 文件名）、nosniff、CSP sandbox、`private, no-store`；原件存 `IWIKI_DATA_DIR/archive-documents/<sha256>`，目录 0700、文件 0600、拒符号链接，未上传返回 404。
- `POST /admin/archive-documents` `{batchId,documents:[{organizationId,departmentId,title,content,fileKind,fileName,sha256,sizeBytes,note}]}` → `{documentsInserted}`，201。仅平台管理员；单批 ≤200，正文 ≤300000 字，fileKind ∈ docx/doc/pdf/txt/md/other；按 sha256 幂等（重复且一致零新增），同一校验值不同内容 409 整批回滚。
- `POST /admin/archive-documents/:id/original` 原始二进制（≤50 MB）→ `{saved:true,sizeBytes}`，201。sha256 与 sizeBytes 必须与登记一致，以 sha256 落盘天然幂等。

历史档案人物没有任职记录，评级独立于教师评价表：`heritage_archived_evaluations` 按（人物，教师）唯一，重复评价即覆盖。

- `GET /archives/:id/evaluation` → `{canRate,mine,evaluations}`。可读时间轴者可见全部教师评级（含教师显示名）；`canRate` 仅服务器授予的教师为 true。
- `POST /archives/:id/evaluation` `{rating:'优秀'|'称职'|'不称职'}` → 同上。非教师 403；评级即覆盖更新，不可代评、无评论字段（沿用档案只读原则）。
- `GET /archives/ratings?organizationId=...` → `{canRate,ratings:Array<{personId,mine,evaluations}>}`。评测记录页一次取回全组织档案评级；门禁同档案名录，逐人评级仍只对可读时间轴者可见（普通成员最多看到自己绑定档案的评级）。缺 `organizationId` 400，未知查询字段拒绝。

## 运维与边界

新增独立 `heritage_*` 表，由路由注册幂等初始化；旧 `organization_*` 数据和 API 不变。默认结构只首次播种，后续编辑/删除不会重启复原。私有路径为 `IWIKI_DATA_DIR/heritage-uploads`，权限目录 0700、文件 0600，拒绝符号链接目录和公开上传/静态目录。

当前保留核心闭环；换届/退出流程、新组织申请、精选排序/相似推荐另行迭代。附件先提供安全认证下载，不包含 Office/PDF 在线预览或自动执行上传内容。

## 先建成员档案再绑定账号

未绑定成员直接参与图谱构建；基本名录、时间轴权限及账号绑定契约见 [成员档案与账号绑定](./heritage-archives.md)。绑定不创建当前任职，保留同一人员和全部来源记录。

## 测试身份切换（仅测试账号）

名单内账号（`heritage_test_accounts`，由 `scripts/heritage-test-account.mts` 维护）可在真实角色之间自由切换，用于从教师/负责人/成员三种视角验收界面。切换是**服务端真实角色行增删**：被置换的原始行记入 `heritage_test_role_log`，每次切换先归还原托管行再写入目标身份，全程单事务。

- bootstrap 的 `permissions` 增加 `testAccount: boolean`，仅名单内账号为 true；前端据此显示头像菜单。
- `GET /test/roles` → `{current, organizations}`。`current` 为当前生效身份：`clear`（真实身份）、`teacher`、`leader:<orgId>`、`member:<orgId>`。
- `POST /test/roles` `{target}` → 同上。目标校验：未知格式 400，未知组织 404；名单外读写一律 403。
- 切到负责人/成员时会同时摘除教师行（教师可见全部组织，会掩盖目标视图）；切回 `teacher` 或 `clear` 时按台账原样写回（含原 `grantedBy`）。
- 台账只托管切换器自己创建/置换的行；审批台、图谱、书房等界面在切换后与真实角色行为完全一致。测试期间产生的业务数据（记录/活动/评价）是真实数据，不会随「恢复真实身份」删除。

# 科研与项目空间 V1 Domain Contract

> 状态：C02 frozen candidate，待 M0/Gate A 验收。事实基线为 `existing-iwiki-contract.md`，执行边界为 `master-orchestration-plan.md`，前端最终规范为 `frontend-design-spec.md`。

本文只冻结后续 worker 共同依赖的领域、SQLite、API、DTO、权限、状态机和同步边界，不代表业务代码已经实现。若实现发现与现有代码事实冲突，必须停止修改冻结项并交由 M0 裁决。

## C13R Additive Contract Extension: Final Permission Model

This user-approved extension supersedes the earlier single-admin/single-publisher wording in this frozen draft. It does not weaken the UniversalDocumentAdapter, Page ACL, managed-section isolation, or outbox contracts below.

- `research_space_role_memberships(user_id, role, added_by, created_at)` is the stable role assignment source for `research_admin`, `meeting_publisher`, `content_publisher`, and `professor_manager`. Existing `research_space_admins` and publisher rows remain compatible during migration; administrators can revoke legacy memberships through the permission API.
- First-admin bootstrap is `POST /api/research-space/permissions/bootstrap`, called by an authenticated platform administrator only while no research admin exists. It assigns the caller, never a source-coded user ID. Thereafter `GET /permissions/users?q=...`, `PUT /permissions/:userId/:role`, and `DELETE /permissions/:userId/:role` are restricted to a research admin. `GET /capabilities` is the canonical frontend capability source.
- `research_admin` manages all research records and permission memberships. `meeting_publisher` may create meetings and may update/withdraw only records with matching `created_by`. `content_publisher` may create activities and mentor projects and may update/withdraw only own records. A research admin overrides ownership; a second publisher does not. Ordinary users may read published content and create/edit/withdraw only their own team posts.
- `professor_manager` manages structured professor, direction, professor-direction, and research-group association records. `professor_editor` is not a global role: edit access to a bound professor UniversalDocument requires the professor's user binding plus existing page ACL, or research-admin fallback. Sync actors retain their narrow Adapter authority only.
- Publishable records carry `created_by` and expose `createdByUserId` plus backend-computed `canEdit`; all writes recheck roles and ownership. Activity `pageId` is required and must bind a public universal document. Mentor project `pageId` is optional. Withdrawal is status-based/soft and does not delete source records.
- The permission-management UI is deferred to C16; backend assignment, user search, capability DTO, ownership enforcement, and bootstrap are part of C13R and do not require permanent manual DB or `.env` edits.

## 1. V1 核心决定

1. 导师、方向、课题组、组会、竞赛、活动、项目、招募、组队均为独立实体，不合并成 JSON 大字段。
2. 科研表使用 `research_` 前缀；主键是稳定 `TEXT` ID，姓名、标题和 URL 都不是主键。
3. `Professor.userId -> users.id` 可空且唯一；一位用户最多绑定一位导师。
4. Professor 与 ResearchDirection 多对多；Professor 与 Page 一对一。
5. `ProfessorDocumentBinding.documentId -> pages.id`；不向 `pages` 增加 professorId。
6. 文档 URL 不落库，读取 Page 当前 `space_id` 后动态生成 `/space/:spaceId/page/:pageId`。
7. 导师卡片和姓名直接进入该 URL；禁止导师详情前端路由。
8. 新导师文档默认 `pageType=universal + editorMode=block + collabMode=normal`，放在配置的非个人共享 Space。
9. 普通学生是普通已登录用户；科研公开接口仍使用现有 `authMiddleware`。
10. 科研管理员由 `research_space_admins` 表示；平台管理员自动具备该业务权限。业务管理员身份不会绕开 Page ACL，Adapter 必须将其映射到现有 editor 权限。
11. 自动同步以业务表为权威，文档系统区块只是可重建投影；同步必须使用真实 `syncActorUserId` 并经过 `canEditPage()`，禁止直接写 `pages`。
12. Recruitment 状态固定为 `draft | published | ended | withdrawn`。
13. KnowledgeRef 未绑定、目标删除或不可读时返回 `clickable=false`，不得生成假 URL 或 404。
14. 时间戳为 UTC ISO-8601；组会另带 IANA 时区，默认 `Asia/Shanghai`。

冲突优先级：用户最新要求 > `frontend-design-spec.md` > 本文数据/API > 总控文档 > 旧 PRD。

## 2. ER / 关系

```mermaid
erDiagram
  users ||--o| research_professors : account
  users ||--o{ research_space_admins : administers
  research_professors ||--o{ research_professor_directions : has
  research_directions ||--o{ research_professor_directions : classifies
  research_professors ||--o{ research_group_professors : joins
  research_groups ||--o{ research_group_professors : contains
  research_groups ||--o{ research_meeting_schedules : schedules
  research_professors ||--o{ research_meeting_schedules : hosts
  research_professors ||--o{ research_project_professors : joins
  research_projects ||--o{ research_project_professors : has
  research_projects ||--o{ research_recruitments : recruits
  research_competitions ||--o{ research_recruitments : recruits
  research_professors ||--o{ research_recruitments : owns
  users ||--o{ research_team_posts : authors
  research_team_posts ||--o{ research_team_post_roles : needs
  research_professors ||--o| research_professor_document_bindings : binds
  pages ||--o| research_professor_document_bindings : document
  pages ||--o{ research_knowledge_refs : target
  research_professors ||--o{ research_managed_sections : owns
  research_domain_events ||--o{ research_sync_logs : attempts
```

- ResearchGroup/Lab 共用 `research_groups`，由 `kind=research_group|lab` 区分。
- Project 可有多位导师；Recruitment 必须有一个负责 professorId，以确定文档同步目标。
- KnowledgeRef 是 typed resolver，不强塞进仅支持“术语 -> 文档”的既有 `glossary_terms`；C08 可兼容读取它。
- ManagedSection 只记录投影元数据，正文仍写现有万能文档。

## 3. 通用数据约定

- 服务端 ID 建议使用实体前缀加 `nanoid(8)`；导入方不得用姓名代替 ID。
- SQLite boolean 为 `INTEGER CHECK(value IN (0,1))`，DTO 映射 boolean。
- 根实体有 `version INTEGER NOT NULL DEFAULT 1`；更新原子加一。写 DTO 可传 `expectedVersion`，不匹配返回 `409 VERSION_CONFLICT`。
- 可导入根实体有 `source_system TEXT NOT NULL DEFAULT 'manual'`、`external_key TEXT`，并建部分唯一索引 `UNIQUE(source_system,external_key) WHERE external_key IS NOT NULL`。
- `q` trim 后最长 100 字符；转义 `%/_` 并使用参数化 LIKE。排序只能使用白名单。
- 外链只允许 http/https；内部 route 必须以单个 `/` 开头且不能含 scheme。
- JSON 列仅允许 primitive array 或事件 payload，不得用 JSON 替代独立业务实体。

## 4. SQLite 表结构草案

C03 在 `apps/iwiki-api/src/db/research-space-schema.ts` 以 `CREATE TABLE/INDEX IF NOT EXISTS` 幂等实现，由 `initSchema()` 接线；不引入 ORM/migration 框架。

### 4.1 导师与方向

**`research_professors`**

- `id TEXT PRIMARY KEY`
- `user_id TEXT REFERENCES users(id) ON DELETE SET NULL`
- `name TEXT NOT NULL`（不唯一）、`title TEXT NOT NULL DEFAULT ''`、`organization TEXT NOT NULL DEFAULT ''`
- `avatar_url TEXT`、`profile_summary TEXT NOT NULL DEFAULT ''`、`homepage_url TEXT`、`contact_summary TEXT NOT NULL DEFAULT ''`
- `status TEXT NOT NULL CHECK(status IN ('active','inactive')) DEFAULT 'active'`
- `sort_order INTEGER NOT NULL DEFAULT 0`
- source/external key、version、`created_at/updated_at`、`created_by/updated_by -> users.id ON DELETE SET NULL`
- 索引/约束：`UNIQUE(user_id) WHERE user_id IS NOT NULL`；导入部分唯一；`(status,sort_order,name)`；`name COLLATE NOCASE`。

**`research_directions`**

- `id TEXT PRIMARY KEY`、`name TEXT NOT NULL COLLATE NOCASE UNIQUE`
- `plain_description`（白话介绍）、`undergraduate_work`、`prerequisites` 均为非空文本默认空串
- `keywords_json TEXT NOT NULL DEFAULT '[]'`，只存 string[]
- `is_featured/is_enabled` boolean、`sort_order`、source/external key、version、审计列
- 索引 `(is_enabled,is_featured DESC,sort_order,name)`。

**`research_professor_directions`**

- `professor_id` FK professor CASCADE、`direction_id` FK direction CASCADE、`is_primary` boolean、`sort_order`、`created_at`
- PK `(professor_id,direction_id)`；索引 `(direction_id,sort_order,professor_id)`；部分唯一 `UNIQUE(professor_id) WHERE is_primary=1`。

### 4.2 课题组与组会

**`research_groups`**：`id` PK；`kind research_group|lab`；`name UNIQUE COLLATE NOCASE`；description；`status active|inactive`；sort、source/external key、version、审计列。

**`research_group_professors`**：group/professor FK CASCADE；`role lead|member`；sort；PK `(group_id,professor_id)`；每组最多一个 lead（部分唯一索引）。

**`research_meeting_schedules`**

- `id` PK；必填 `group_id` FK CASCADE；可空 `professor_id` FK SET NULL
- `subgroup_name`、`topic`
- `weekday INTEGER CHECK 1..7`（1=周一）、`start_time/end_time`（`HH:mm` 且 start < end）、`timezone`
- `meeting_mode online|offline|hybrid`；`location`、`meeting_code`、`join_url`、`join_note`、`audience_note`
- `is_public` boolean；`valid_from/valid_until` ISO date；`status active|inactive`
- sort、source/external key、version、审计列
- online 时 code 或 join URL 至少一个非空；索引 `(status,is_public,weekday,start_time)`、group、professor。

### 4.3 项目与竞赛

**`research_competitions`**：id；name；category；summary；typical_schedule；bonus_info；details；official_url；is_featured；`status active|inactive`；sort、source/external key、version、审计列。索引 `(status,is_featured DESC,sort_order,name)`。

**`research_activities`**：id；title；`activity_type competition|activity|lecture|other`；source_name；summary/details/detail_url；starts_at/ends_at；`status draft|published|ended|cancelled`；published_at；sort、source/external key、version、审计列。索引 status/time/source。

**`research_projects`**：id；title；summary/details；`status planned|active|completed|cancelled`；starts_on/ends_on；detail_url；sort、source/external key、version、审计列。

**`research_project_professors`**：project/professor FK CASCADE；`role lead|member`；PK pair；每个项目至少一位 lead 由 service 事务校验。

**`research_recruitments`**

- id PK；`professor_id` 必填 FK professor RESTRICT；可空 `project_id/competition_id` FK SET NULL
- title、summary、details、requirements、contact；`needed_roles_json` string[]
- deadline_at；`status draft|published|ended|withdrawn`
- published_at/ended_at/withdrawn_at；source/external key、version、审计列
- 索引 `(status,deadline_at)`、`(professor_id,status,updated_at DESC)`、project、competition。

**`research_team_posts`**：id；created_by FK users RESTRICT；`target_type competition|project|other` 与对应 nullable FK 的一致性 CHECK；title/summary/initiator_grade/contact；`status draft|open|closed|withdrawn`；expires_at；version、审计列。

**`research_team_post_roles`**：team_post FK CASCADE；`role_key`、label、sort；PK `(team_post_id,role_key)`。角色可扩展，不硬编码六个选项。

### 4.4 文档、权限、链接与同步

**`research_professor_document_bindings`**

- `professor_id TEXT PRIMARY KEY REFERENCES research_professors(id) ON DELETE CASCADE`
- `document_id TEXT NOT NULL UNIQUE REFERENCES pages(id) ON DELETE CASCADE`
- `status active|soft_deleted|unavailable`；created/updated 和 actor 审计
- 不保存 spaceId/URL。软删除时禁止自动创建第二篇；须恢复或管理员显式解绑。硬删除级联删除 binding。

**`research_space_admins`**：`user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE`、added_by、created_at。V1 只有全科研空间 admin；平台管理员无需重复入表。

**`research_knowledge_refs`**

- id；`ref_type course|research_direction|technology|lab|other`；ref_key；label；definition
- nullable `target_kind document|route`；nullable `target_document_id -> pages.id ON DELETE SET NULL`；nullable target_route；is_enabled；version/审计
- UNIQUE `(ref_type,ref_key)`；CHECK 保证 target_kind 与两种 target 互斥一致。
- Resolver 仍须检查 Page 未软删且当前用户 `canViewPage()`。

**`research_managed_sections`**：id；professor FK；document FK；`section_key recruitments|projects`；last_render_hash；last_source_watermark；last_synced_at/updated_at。唯一 `(document_id,section_key)` 和 `(professor_id,section_key)`；不存第二份业务正文。

**`research_domain_events`**（事务 outbox）：id；event_type；aggregate_type/id/version；professor_id；operation；payload_json；`status pending|processing|processed|failed`；attempt_count；available_at/created_at/processed_at/last_error。唯一 `(event_type,aggregate_type,aggregate_id,aggregate_version,professor_id)`；索引 `(status,available_at,created_at)`。

**`research_sync_logs`**：id；event_id；`idempotency_key UNIQUE`；professor/document/section/actor；source_type/id/version；operation；`result pending|succeeded|failed|skipped`；attempt_no；before/after hash；error code/message；started/finished。索引 professor/time 和 source/version。

**`research_import_runs`**：id；source_system；schema_version；dry_run；`status running|succeeded|failed`；summary_json/error_json；created_by；created_at/finished_at。只存审计结果，不存上传凭据。

## 5. REST API Contract

基础路径 `/api/research-space`。公开读表示“所有已登录用户可读”；管理写使用 `requireResearchAdmin`（科研管理员或平台管理员）。

### 5.1 导师、方向、组会

| Method + path | 权限 | 说明 |
|---|---|---|
| `GET /professors` | 登录 | `q,directionId,hasActiveOpportunity,page,pageSize,sort` |
| `GET /professors/:professorId` | 登录 | 业务 DTO，不对应导师详情页面 |
| `POST /professors` / `PATCH /professors/:id` | 管理员 | 创建/更新 |
| `PUT /professors/:id/directions` | 管理员 | 原子替换方向关联 |
| `PUT /professors/:id/user-binding` | 管理员 | `{userId|null,expectedVersion}` |
| `GET /professors/:id/document` | 登录 | 按当前用户解析 Page target |
| `POST /professors/:id/document:get-or-create` | 管理员 | 由 C07 Adapter 幂等执行 |
| `GET /directions` | 登录 | `featured,enabled,q,page,pageSize` |
| `GET /directions/:id` | 登录 | 方向与导师预览 |
| `GET /directions/:id/professors` | 登录 | 分页 ProfessorCard |
| `POST /directions` / `PATCH /directions/:id` | 管理员 | 创建/维护/启停 |
| `GET /groups` | 登录 | active group/lab；`kind,q` |
| `POST /groups` / `PATCH /groups/:id` | 管理员 | 维护组与导师关联 |
| `GET /meetings` | 登录 | 仅 active+public+有效；筛选 professor/group/weekday |
| `GET /admin/meetings` | 管理员 | 包含 inactive/private |
| `POST /meetings` / `PATCH /meetings/:id` | 管理员 | 创建/维护/停用 |

`hasActiveOpportunity=true` 只匹配 published Recruitment 或 active Project。公共组会无数据返回 200 空分页，不返回 404。

### 5.2 项目与竞赛

| Method + path | 权限 | 说明 |
|---|---|---|
| `GET /competitions[/:id]` | 登录 | 固定/竞赛列表与详情 |
| `POST /competitions` / `PATCH /competitions/:id` | 管理员 | 维护 |
| `GET /activities[/:id]` | 登录 | `upcoming,source,type,page,pageSize` |
| `POST /activities` / `PATCH /activities/:id` | 管理员 | 维护/状态变化 |
| `GET /projects[/:id]` | 登录 | `professorId,status,q,page,pageSize` |
| `POST /projects` | 管理员或导师本人 | 本人只能将自己设为 lead |
| `PATCH /projects/:id` | 管理员或项目 lead | 更新并产生领域事件 |
| `GET /recruitments[/:id]` | 登录 | 稳定列表/详情 |
| `POST /recruitments` | 管理员或对应导师 | 创建 draft |
| `PATCH /recruitments/:id` | 管理员或对应导师 | 修改；published 修改发事件 |
| `POST /recruitments/:id/publish` | 同上 | draft -> published；重复调用幂等 |
| `POST /recruitments/:id/end` | 同上 | published -> ended；重复调用幂等 |
| `POST /recruitments/:id/withdraw` | 同上 | draft/published -> withdrawn；重复调用幂等 |
| `GET /team-posts[/:id]` | 登录 | 默认 open；筛选 target/status/q |
| `POST /team-posts` | 登录 | 创建自己的帖子 |
| `PATCH /team-posts/:id` | 作者或管理员 | 修改/关闭/撤回 |

Recruitment 筛选固定为 `professorId,projectId,competitionId,status,q,deadlineFrom,deadlineTo,page,pageSize,sort`。普通用户不能借 query 读取无权访问的 draft/withdrawn。

### 5.3 管理、KnowledgeRef、导入、同步观察

| Method + path | 权限 | 说明 |
|---|---|---|
| `GET /admins` | 管理员 | 科研管理员列表 |
| `PUT/DELETE /admins/:userId` | 平台管理员或科研管理员 | 增删并衔接 Page ACL；不可删最后一名 |
| `GET /knowledge-refs/resolve?type=&key=` | 登录 | 单条 resolver |
| `POST /knowledge-refs/resolve-batch` | 登录 | 最多 100 个 `{type,key,label?}` |
| `GET/POST /knowledge-refs`、`PATCH /knowledge-refs/:id` | 管理员 | 管理 target |
| `POST /admin/imports?dryRun=true|false` | 管理员 | V1 import envelope |
| `GET /admin/imports/:runId` | 管理员 | 导入结果 |
| `GET /admin/sync-logs` | 管理员 | 同步审计查询 |
| `POST /admin/sync-events/:eventId/retry` | 管理员 | failed event 重试，沿用幂等键 |

同步只通过内部 service/outbox 消费，不提供绕过认证的公开 Page 写接口。

### 5.4 前端稳定路由

```text
/research                    -> /research/professors
/research/professors         导师库
/research/directions         研究方向
/research/meetings           组会橱窗
/research/projects           项目与竞赛四区块
/research/recruitments/:id   招募稳定详情
/research/projects/:id       可选项目详情态
/research/competitions/:id   可选竞赛详情态
/research/activities/:id     可选活动详情态
```

禁止 `/professor/:id`、`/research/professors/:id` 等导师详情页面。导师文档使用现有 `/space/:spaceId/page/:pageId`。

## 6. DTO、分页和错误

分页 query：page 默认 1；pageSize 默认 20、范围 1～100。响应固定：

```ts
type PageResult<T> = { items: T[]; total: number; page: number; pageSize: number; totalPages: number };
type ResearchApiError = { error: string; code: ResearchErrorCode; details?: Record<string, unknown>; requestId?: string };
```

空列表为 `200 {items:[],total:0,page:1,pageSize,totalPages:0}`。`error` 保留现有前端兼容，code 用于机器判断。

### 6.1 共享和导师 DTO

```ts
type DirectionRefDto = { id: string; name: string; isPrimary: boolean };
type ProfessorRefDto = { id: string; name: string; title: string; avatarUrl: string | null };
type ProfessorDocumentTargetDto = {
  state: 'ready'|'missing'|'soft_deleted'|'unavailable'|'forbidden';
  clickable: boolean; pageId: string|null; spaceId: string|null;
  href: string|null; canEdit: boolean;
};
type ProfessorCardDto = {
  id: string; name: string; title: string; organization: string;
  avatarUrl: string|null; profileSummary: string; directions: DirectionRefDto[];
  hasActiveOpportunity: boolean;
  opportunity: null|{ id:string; kind:'recruitment'|'project'; title:string;
    summary:string; status:'published'|'active'; deadlineAt:string|null; href:string };
  contactSummary: string; homepageUrl: string|null; document: ProfessorDocumentTargetDto;
};
type ProfessorDto = ProfessorCardDto & {
  userId: string|null; status:'active'|'inactive'; sortOrder:number;
  version:number; createdAt:string; updatedAt:string;
};
type ResearchDirectionDto = {
  id:string; name:string; plainDescription:string; undergraduateWork:string;
  prerequisites:string; keywords:string[]; isFeatured:boolean; isEnabled:boolean;
  sortOrder:number; professorCount:number; professorPreview:ProfessorRefDto[];
  knowledgeRef:KnowledgeTargetDto|null; version:number;
};
```

普通读响应可将 Professor.userId 省略/null。方向完全由 API 渲染，不把首批 8 个方向固化在组件中。

### 6.2 组会和项目 DTO

```ts
type MeetingScheduleDto = {
  id:string; group:{id:string;kind:'research_group'|'lab';name:string};
  professor:ProfessorRefDto|null; subgroupName:string; topic:string;
  weekday:1|2|3|4|5|6|7; startTime:string; endTime:string; timezone:string;
  meetingMode:'online'|'offline'|'hybrid'; location:string|null;
  meetingCode:string|null; joinUrl:string|null; joinNote:string; audienceNote:string;
  validFrom:string|null; validUntil:string|null; status:'active'|'inactive';
  isPublic:boolean; version:number;
};
type CompetitionDto = { id:string;name:string;category:string;summary:string;
  typicalSchedule:string;bonusInfo:string;details:string;officialUrl:string|null;
  isFeatured:boolean;status:'active'|'inactive';version:number };
type ActivityDto = { id:string;title:string;activityType:'competition'|'activity'|'lecture'|'other';
  sourceName:string;summary:string;details:string;detailUrl:string|null;
  startsAt:string|null;endsAt:string|null;status:'draft'|'published'|'ended'|'cancelled';version:number };
type ProjectDto = { id:string;title:string;summary:string;details:string;
  status:'planned'|'active'|'completed'|'cancelled';
  professors:Array<ProfessorRefDto & {role:'lead'|'member'}>;
  startsOn:string|null;endsOn:string|null;href:string;version:number;updatedAt:string };
type RecruitmentDto = { id:string;title:string;summary:string;details:string;
  requirements:string;neededRoles:string[];contact:string;professor:ProfessorRefDto;
  project:{id:string;title:string}|null;competition:{id:string;name:string}|null;
  status:'draft'|'published'|'ended'|'withdrawn';deadlineAt:string|null;
  publishedAt:string|null;endedAt:string|null;withdrawnAt:string|null;
  href:string;canEdit:boolean;version:number;updatedAt:string };
type TeamPostDto = { id:string;title:string;summary:string;
  targetType:'competition'|'project'|'other';target:{id:string;label:string;href:string|null}|null;
  initiatorGrade:string;neededRoles:Array<{key:string;label:string}>;contact:string;
  status:'draft'|'open'|'closed'|'withdrawn';expiresAt:string|null;
  canEdit:boolean;version:number;updatedAt:string };
```

### 6.3 KnowledgeRef DTO

```ts
type KnowledgeRefType = 'course'|'research_direction'|'technology'|'lab'|'other';
type KnowledgeTargetDto = {
  type:KnowledgeRefType; key:string; label:string; definition:string;
  clickable:boolean;
  target:null|{kind:'document'|'route';href:string;documentId?:string;spaceId?:string};
  reason:null|'unbound'|'disabled'|'missing'|'deleted'|'forbidden';
};
```

Resolver 始终 200 返回 DTO；未绑定不是错误，只有 malformed type/key 为 400。

### 6.4 错误码

| HTTP | code | 场景 |
|---|---|---|
| 400 | `VALIDATION_ERROR` | 字段/query/URL/时间非法 |
| 401 | `AUTH_REQUIRED` | 未登录 |
| 403 | `FORBIDDEN` | 无权管理 |
| 404 | `NOT_FOUND` | 业务实体不存在 |
| 409 | `VERSION_CONFLICT` | expectedVersion 落后 |
| 409 | `INVALID_TRANSITION` | 非法状态迁移 |
| 409 | `PROFESSOR_USER_CONFLICT` | userId 已绑定其他导师 |
| 409 | `DOCUMENT_BINDING_CONFLICT` | professor/document 已被绑定 |
| 409 | `DOCUMENT_SOFT_DELETED` | 已绑定文档在回收站 |
| 409 | `IDEMPOTENCY_CONFLICT` | 同幂等键 payload 不同 |
| 422 | `IMPORT_INVALID` | 导入校验失败 |
| 503 | `DOCUMENT_PERMISSION_SYNC_FAILED` | ACL 衔接失败 |
| 503 | `SYNC_FAILED` | 系统区块同步失败 |
| 500 | `INTERNAL_ERROR` | 内部错误；不返回 stack |

KnowledgeRef 无目标和 Professor 无文档都不返回 404。

## 7. 搜索、筛选、排序

- Professor q 匹配姓名、职称、单位、简介、方向名称/keyword、published 招募和 active Project 的标题/摘要；使用 EXISTS 去重。
- Professor 默认 `sort_order,name,id`；可选 `name|recentOpportunity`。
- Direction 默认只看 enabled，featured 在前；`featured=true` 只是筛选，不代表永远只有 8 个。
- Meeting 公共查询同时要求 group active、schedule active、is_public、当前日期在有效范围；按 weekday/start/group 排序。
- Competition 默认 active/featured 优先；Activity upcoming 只看 published 且未结束。
- Recruitment 默认 published，按 deadline（null 后置）、updatedAt、id；ended 需显式筛选。
- TeamPost 默认 open；过期 open 查询时视为 closed，并由维护任务持久化。
- 前端建议 250～400ms 防抖，但后端正确性不依赖防抖。

## 8. 权限矩阵

“本人导师”由 `req.user.id === professor.user_id` 判定，不使用姓名/email。页面查看/编辑最终仍由现有 `canViewPage/canEditPage` 判定。

| 能力 | 学生 | 本人导师 | 其他导师 | 科研管理员 | 平台管理员 | sync actor |
|---|---:|---:|---:|---:|---:|---:|
| 读公开四模块 | 是 | 是 | 是 | 是 | 是 | 按需 |
| 读 inactive/draft | 否 | 仅自己项目/招募 | 仅自己项目/招募 | 是 | 是 | 否 |
| 管理导师/方向/组会/竞赛/活动 | 否 | 否 | 否 | 是 | 是 | 否 |
| 创建/改自己的 Project/Recruitment | 否 | 是 | 仅自己的 | 是 | 是 | 否 |
| 管理他人 Project/Recruitment | 否 | 否 | 否 | 是 | 是 | 否 |
| 创建 TeamPost | 是 | 是 | 是 | 是 | 是 | 否 |
| 修改 TeamPost | 仅本人 | 仅本人 | 仅本人 | 全部 | 全部 | 否 |
| 绑定 professor user/page | 否 | 否 | 否 | 是 | 是 | 否 |
| 查看导师文档 | Page ACL | Page ACL | Page ACL | Page ACL | 现有平台能力 | 仅同步目标 |
| 编辑导师文档 | 否 | 仅自己且是 page editor | 否 | Adapter 授予 editor | 现有平台能力 | Adapter 授予 editor |
| 自动写受管区块 | 否 | 否 | 否 | 只触发业务事件 | 可触发 | 是，且必须过 ACL |

边界：

- 增删 `research_space_admins` 必须由 C07 补偿/同步已有导师 Page 的 editor；不能修改 `permission.ts` 让该表直接绕过 ACL。
- 导师 userId 非空且能查看目标共享 Space 后才能加入 `page_editors`。个人 Space 不可作为导师文档容器。
- 导师文档禁止 `allowAllEdit=true`，否则“其他导师不可编辑”不成立。
- sync actor 是最小权限 service user，不应设为平台管理员。

## 9. 状态机

### 9.1 Recruitment（冻结）

```text
draft --publish--> published --end--> ended
  |                     |
  +----withdraw-------->+----withdraw--> withdrawn

published --publish--> published  (幂等，不增加 version/event)
ended --end-----------> ended      (幂等)
withdrawn --withdraw--> withdrawn  (幂等)
```

- 创建固定为 draft；draft 修改不触发文档同步。
- publish、published 内容修改、end、withdraw 在业务写同一事务中写 outbox event。
- ended/withdrawn 不可重开；V1 需要重开时复制为新 Recruitment。

### 9.2 其他状态

- Project：`planned -> active -> completed`；planned/active 可 `-> cancelled`，终态不可回退。
- Activity：`draft -> published -> ended`；draft/published 可 `-> cancelled`。
- TeamPost：`draft -> open -> closed`；draft/open 可 `-> withdrawn`。
- Professor/Group/Meeting/Competition active/inactive 与 Direction enabled 可由管理员往返；inactive 不出公开列表。
- DocumentBinding：`active -> soft_deleted -> active`（Page 恢复）；硬删除使 binding 行级联删除；unavailable 修复配置/ACL 后回 active。
- DomainEvent：`pending -> processing -> processed`；失败可退回 pending 重试，超限为 failed。

## 10. ManagedSection Contract

### 10.1 模板与边界

导师万能文档创建模板使用现有 Tiptap/StarterKit 标准节点：

```markdown
# <导师姓名>
## 基本信息
## 研究方向
## 个人简介与履历
## 代表成果
## 在研课题与本科生招募
## 项目与竞赛动态
## 联系方式
```

系统仅拥有两个保留 H2 后面的节点范围：

| sectionKey | 唯一保留 H2 |
|---|---|
| `recruitments` | `在研课题与本科生招募` |
| `projects` | `项目与竞赛动态` |

范围从 H2 后第一节点开始，到下一个 level<=2 heading 之前结束，H2 本身不替换。

### 10.2 结构与替换算法

现有 `SlBlockEditor.vue` 使用 StarterKit、Link 和已有 embed extension，未发现 ManagedSection node。V1 不虚构新 schema，只生成现有标准 `heading/paragraph/bulletList/listItem/text/link/hardBreak`；完整 JSON 必须是 `{type:'doc',content:[...]}`。

1. Adapter 读取最新 Page、`pageConfig.doc` 与 revision 基线。
2. 校验 universal + block + normal。
3. 保留 H2 必须恰好一个；缺失/重复时 fail closed，不 append、不全篇覆盖，记录 `MANAGED_SECTION_BOUNDARY_INVALID`。
4. 从业务 DB 全量读取该教授该 section 当前权威记录，并按固定排序生成节点。
5. 仅替换边界内节点，其他节点/attrs 原样保留。
6. 对生成节点 canonical JSON 后算 SHA-256；hash 相同记 skipped，不制造 revision。
7. 通过 UniversalDocumentAdapter/现有版本化保存提交合法 `pageConfig.doc` 和一致 Markdown 投影；禁止直接写表。
8. 版本冲突重新读取/定位/生成，最多 3 次，仍失败则保留 failed event。

导师/管理员可以编辑非受管区块。受管范围的人工作品会在下次成功同步被业务投影覆盖，UI 应标记“系统维护”。

### 10.3 展示规则

- Recruitment 投影 published 和 ended：分别显示“招募中”“已结束”；draft/withdrawn 不显示。
- 每条招募包含稳定 `/research/recruitments/:id` 链接，修改/结束仍是同一 sourceId。
- Project 投影 active/completed；planned/cancelled 不显示。active 在前，之后 updatedAt/id。
- 空区块保留“暂无公开信息”段落，不删除 H2。
- contact、履历、代表成果等人工内容绝不进入自动投影。

## 11. Sync Contract

冻结事件：

```text
recruitment.published / recruitment.updated / recruitment.ended / recruitment.withdrawn
project.activated / project.updated / project.completed / project.cancelled
professor.renamed
```

事件最小字段：`id,type,aggregateType,aggregateId,aggregateVersion,professorId,operation,occurredAt`。Project 多导师时必须每位导师有明确 event/SyncLog，不能用一个模糊结果覆盖多人。

- 幂等键 `${event.id}:${professorId}:${sectionKey}`，SyncLog 唯一。
- 消费语义 at-least-once；“全量重建 section + hash skip”保证幂等。
- 业务更新和 outbox insert 同一 SQLite transaction。
- Page 保存成功后才标 SyncLog/event 成功；崩溃重放由 hash 安全跳过。
- 自动重试最多 3 次，建议 1s/5s/30s；之后 failed，管理员可 retry。
- syncActorUserId 必须存在、可查看科研 Space、且为 Page editor；权限失败不得降级直接写库。
- 未绑定导师可调用 C07 getOrCreate；绑定 Page 软删时禁止创建第二篇，等待恢复/显式解绑。
- professor.renamed 经 Adapter 更新 Page title；模板 H1 只有仍等于上次系统标题时才同步，否则保留人工 H1 并记录 detail。
- 可重试：version conflict、短暂 SQLite lock、临时保存失败。不可自动重试：边界非法、Space 缺失/personal、actor 无 ACL、错误 pageType。

## 12. UniversalDocumentAdapter Contract

```ts
interface UniversalDocumentAdapter {
  getProfessorDocument(professorId:string, viewerUserId:string): ProfessorDocumentTargetDto;
  getOrCreateProfessorDocument(professorId:string, actorUserId:string): Promise<{documentId:string}>;
  resolveProfessorDocumentUrl(professorId:string, viewerUserId:string): ProfessorDocumentTargetDto;
  grantProfessorEditor(professorId:string, professorUserId:string, actorUserId:string): Promise<void>;
  revokeProfessorEditor(professorId:string, professorUserId:string, actorUserId:string): Promise<void>;
  reconcileResearchAdminEditors(actorUserId:string): Promise<void>;
  updateTitle(professorId:string, title:string, actorUserId:string): Promise<void>;
  replaceManagedSection(input:ReplaceManagedSectionInput): Promise<ReplaceManagedSectionResult>;
}
```

创建必须通过唯一约束/事务并发安全落 binding，竞争失败方读取赢家。通用 Page create 应从 `routes/pages.ts` 最小提取给 route 与 Adapter 共用，不能复制大段 SQL，也不能后端自调 HTTP。

## 13. Seed / Import Contract

JSON 为权威格式，CSV 由 C15 转为相同内部结构：

```json
{
  "schemaVersion": 1,
  "sourceSystem": "product-provided-file",
  "professors": [], "directions": [], "professorDirections": [],
  "groups": [], "groupProfessors": [], "meetings": [],
  "competitions": [], "activities": [], "projects": [],
  "projectProfessors": [], "recruitments": [], "teamPosts": [],
  "knowledgeRefs": []
}
```

1. 根记录必须有 externalKey；关联以同文件 externalKey 引用，先全量解析再写。
2. 默认 dry-run，输出 create/update/unchanged/error 和逐条路径错误。
3. `dryRun=false` 时整个 envelope 一个事务；任一错误全部回滚。
4. Upsert key `(sourceSystem,externalKey)`；重复导入不产生新 ID。
5. 新文件未出现的旧记录不自动删除/停用；明确提供 join 数组时才替换关联。
6. 导入 published Recruitment 时业务写与 event 同事务，走正常 Sync Contract。
7. userId/documentId/会议号不得猜测。仓库 `_tmp.xlsx` 不是科研 seed，当前没有真实科研数据。
8. seed 只能提供明确 fixture，不得伪造生产导师、会议号、spaceId/pageId。

## 14. Frontend Design Input 兼容性

| 最终前端要求 | Contract 支撑 | 结论 |
|---|---|---|
| 左侧四模块、无顶部重复导航 | `/research/*` 四一级 route | 兼容 |
| 导师搜索/方向筛选/仅看机会 | Professor query | 兼容 |
| 导师卡字段 | ProfessorCardDto 含头像、职称、方向、机会、联系摘要 | 兼容 |
| 卡片/姓名直达万能文档 | 动态 DocumentTarget | 兼容；无导师详情页 |
| 无文档安全态 | state + clickable=false/href=null | 兼容 |
| 方向说明/前置知识/更多 | API driven Direction DTO | 兼容；不写死 8 个 |
| 组会展示与复制会议号 | Meeting DTO | 兼容 |
| 固定竞赛/近期活动/招募/组队 | 四类独立实体/API | 兼容 |
| 招募稳定详情 URL | `/research/recruitments/:id` | 兼容 |
| KnowledgeLink 无目标不 404 | resolver 200 + clickable=false | 兼容 |
| 系统区块不覆盖人工内容 | H2 边界、全量重建、fail closed | 兼容现有 Tiptap schema |
| Loading/Empty/Error/移动端 | 空分页+结构化 error；UI 由 C09～C13 | 兼容 |

已阅读 `frontend-design-spec.md`，未发现其与现有代码事实或本文数据/API 的硬冲突。C09～C14 的前端/展示实现必须同时阅读四份规定文档并以该设计规范为最终 UI 依据。

## 15. 冻结项、可细化项和风险

### 15.1 V1 冻结，修改须经 M0

- 实体拆分、表名、PK/FK、一对一/多对多关系。
- Recruitment 枚举/状态机；API 基础路径、资源路径、分页/error envelope。
- DTO 必填字段及 DocumentTarget/KnowledgeTarget 安全降级。
- 四一级前端 route、招募详情 route、没有导师详情 route。
- universal+block+normal、非个人共享 Space、URL 不落库。
- 权限边界、不得绕过 Page ACL。
- ManagedSection 两个 key、保留 H2、全量重建/hash/fail-closed。
- outbox、SyncLog 幂等键、业务表 -> 文档单向投影。
- KnowledgeRef 类型/降级；Import v1/externalKey/dry-run/事务。

### 15.2 实现可细化

- 字段最大长度（C03 集中 validator）；SQL/service 文件拆分；runner 轮询间隔。
- 多个 opportunity 的 tie-breaker（默认最新 published Recruitment 优先）。
- UI 视觉细节完全服从 `frontend-design-spec.md`。

### 15.3 风险/未给真实值

1. Page create 尚在 route，C07 需最小提取共享 service。
2. 管理员表与 Page ACL 双写需要补偿/重试。
3. `pageConfig.doc` 与 Markdown 投影必须一致，C14 要做 Block Editor round-trip 测试。
4. 保留 H2 被改名/重复时同步会 fail closed，需管理员可见 SyncLog 提示。
5. `researchProfessorSpaceId`、`syncActorUserId`、首批科研管理员没有真实值，必须部署配置，禁止硬编码。
6. 无真实科研数据；C15 可先做 importer，真实内容验收依赖后续数据。
7. SQLite outbox 多实例要防重复消费；唯一 event/sync key 是最终防线。
8. V1 不支持 collab 模式 CRDT 局部 patch；若未来切换，须重新评审 ManagedSection Contract。

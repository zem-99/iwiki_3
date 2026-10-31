# 黑客松作品后端与资料接入

**Goal / Spec:** 用户明确要求后端，在已认可的首页横幅、作品展厅与详情设计上，接入本次提供的两份金山文档真实资料。代码、数据、测试站均可审阅后，按既有仓库流程发布正式站。

**Architecture:** Express + 现有 SQLite，当前组织隔离。组织管理员或平台管理员维护作品；已登录当前组织成员只看到发布作品。Vue 使用现有统一 API 客户端。先通过测试站验证完整同一发布包。

## Global Constraints

- 不增加依赖；沿用 authMiddleware、canManageOrganization 和 API 令牌权限。
- 每个查询和写入都约束 req.organizationId，不信任请求体组织 ID；未归属组织拒绝访问。
- 作品事实来自用户资料，不虚构名称、简介、技术、奖项；未核实记录保存草稿，不公开补交说明、成员账号或填写 ID。
- 保留首页、展厅、详情设计和 640/900px 响应式；错误、加载、空结果分开呈现。
- 数据库独立新增表，初始化幂等，不修改既有业务表；备份和回滚保留。
- 以版本号防止并发覆盖；下架用 draft/archived 可恢复状态，不永久删除。
- 人审要求沿用仓库《AI编码使用规范》，用户已授权部署，不重复请求发布许可。

## API Contract

Base /api/hackathon
HackathonProject 与现有前端 catalog.ts 字段相同。
Record = HackathonProject + { status: 'draft'|'published'|'archived', sortOrder: number, version: number, createdAt: string, updatedAt: string }。
GET /projects -> { projects: Record[], canManage: boolean }，仅 published，按 sortOrder ASC, slug ASC。
GET /projects?manage=1 -> 同结构，管理员可看全部；普通成员403。
GET /projects/:slug -> Record，普通成员仅 published，不存在或草稿404。
POST /projects -> 201 Record；请求为 HackathonProject + status + sortOrder；管理员。
PUT /projects/:slug -> Record；完整同 POST 字段 + expectedVersion；slug 不可变；管理员。版本冲突409。
GET /access -> {canManage:boolean}。
请求字段严格校验，长度/数组上限、危险URL、重复slug400/409，内部错误不泄露数据库。

## Task 1: 后端数据与接口

**Files:** apps/iwiki-api/src/services/hackathon.ts, routes/hackathon.ts, routes/hackathon.test.ts, index.ts。
实现上述 API、SQLite 表（organization_id,slug联合唯一）、管理员角色接入、鉴权和组织隔离、乐观锁和持久化。表保存可验证结构化作品JSON并包含版本状态和排序列。拒绝超大输入，允许受控站内路径与https，拒绝javascript等。允许未填写cover/links等，允许空sections/technologies，但必填字段不空。
TDD先覆盖成员不能写、草稿不可见、跨组织同slug隔离、排序、版本冲突、非法字段/URL、重启后持久/初始化幂等。运行针对性测试和 API build。只编辑后端文件；不提交，主控统一提交避免共享索引冲突。报告保存本计划 SDD 工作目录 backend-report.md。

## Task 2: 前端接口与管理页

**Files:** feature/hackathon, services/api.ts, router/index.ts, WikiHeader.vue（仅相关改动）。
去掉静态projects.json运行时数据源，以统一api request封装方法。展示页保留projects prop供组件测试，未注入时从后端加载。首页banner、展厅、详情都有真实API来源；避免跨账号/组织缓存（实例请求即可），处理晚到请求/销毁安全。详情使用后端详情接口，404单独呈现，其他错误可重试。展厅读取canManage展示管理入口；/hackathon/manage路由必须置于动态slug路由前，后端access决定权限。管理页：列表、搜索，新增/编辑完整作品信息（名称/slug/团队/届次/分类/简介/技术/奖项/封面和外链/详细介绍），发布/草稿/归档、首页推荐开关、排序、版本冲突提示和重新读取。可选通过现有api.uploadFile上传图片，转换为正确环境API路径，或填写封面链接；不造新上传体系。不使用JSON编辑器作为主用户流程。用简明表单维护介绍和截图，每行技术/每行截图链接等合理。
TDD先验证真实API加载、失败重试、权限入口和管理保存版本。现有组件测试继续通过。运行前端构建。只编辑前端，不提交；报告 frontend-report.md。

## Task 3: 资料、集成、审查与发布

主控整理已提取的48条记录，读取已能访问的作品说明/演示/源码，核对后导入测试数据库（默认草稿，明确内容可展示的作品再发布）；没有附件时不得编造图片和简介。后端与前端接口交叉核对，编译、行为测试、真实浏览器管理/展厅/详情/手机验证。独立审查并处理问题；更新PR102说明及文档。构建封存release，测试站验收后等待明确人审结果，再按既有合并与正式站发布流程继续。

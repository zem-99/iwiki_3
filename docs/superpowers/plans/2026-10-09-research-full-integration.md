# 科研业务完整接入 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** 修复最小组会整合的日期问题，接入原research-and-projects未接入业务，保留当前科研视觉和旧文档/讨论，同步最新军理/组织/课程，发布测试站。
**Architecture:** 从39e9ea0选择性复用research-space服务、schema、路由、客户端契约及导入/同步工具；现有科研iframe继续显示研究方向/导师/论文文档，新增业务栏目沿用同一sidebar与行列表。新增操作通过受控RPC交由宿主已登录客户端执行，令牌不传入iframe。
**Tech Stack:** Vue3/TypeScript，现有纯JS科研专题，Express/better-sqlite3，Node测试和真实浏览器。
**Spec:** 用户2026-10-09授权修复两项日期缺陷、接入未接入功能、同步当前代码并部署。既有research-branch-audit-20261009.md与源branch39e9ea0确定业务范围。

## Global Constraints

- 目标仅测试站；不合并master、不改正式站。不覆盖既有SQLite用户、ACL、正文、修订、课程或军理资料。
- 保留原#/direction、#/teacher、#/paper分享URL和讨论定位；前端保持现有科研sidebar/列表/蓝灰风格及返回首页。
- 同步军理97933b4和组织模块dd7d284，单选即时反馈/多选提交、匿名头像、课件展开均保留。
- 公开会议有效期沿用源数据；按会议时区计算日期，明确具体日期，允许公开未来公告，过期不作为可参加会议。
- 管理员/发布者/所属人权限在服务端校验，科研权限不扩大到其他空间；禁止导入源users/memberships/secrets。
- 复用源实现时完整迁移依赖并验证；不引入原branch对共同shell/router/PageView的整体覆盖。
- 真实来源不足的栏目保留可用空状态/接口，不伪造资料或把示例当真实活动。

### Task 1: 同步基线与接入后端领域
**Files:** API research-space schema/services/routes/middleware，db/init.ts，index.ts，permission/page-create依赖逐块适配；research-meetings兼容层与回归测试；frontend已有文件不得覆盖。
**Interfaces:** 复用源/api/research-space REST契约，researchSpaceApi调用；getCapabilities区分管理员/导师管理/会议发布/活动发布/项目招募/普通学生组队。
- [ ] 同步military97933b4，初始化保留course/organization/military/research，各模块schema测试通过。
- [ ] 先写两项日期回归：10-13两条源会议均过期、上海午夜后到期不再公开；保留未来公告可见。
- [ ] 从39e9ea0迁移API业务schema、services、routes、middleware及真实依赖，保留当前共享代码。
- [ ] 注册初始化与API/sync worker，收窄科研Page访问/管理权限到明确科研范围；无配置时提供清晰状态，不授权无关空间。
- [ ] 组会CRUD/撤销、课题组、导师/方向、项目招聘生命周期、竞赛目录/时间轴、活动/撤销、组队、权限管理、导入与Page绑定均接通源服务。
- [ ] 修复组会日期与时区，移除错误延长有效期的seed影响；元数据只保留来源记录。
- [ ] 执行隔离API测试和TypeScript构建，提交只属于本任务的文件。

### Task 2: 当前科研外观上的业务交互
**Files:** web services/research-space-api.ts，types/research-space.ts，services/research-portal-bridge.ts；KnowledgeTopicView.vue；public/knowledge/research/workspace.js，app.js，index.html，styles.css；真实渲染与bridge契约测试。
**Interfaces:** 仅暴露researchSpaceApi具名白名单方法及数据；当前loadModule兼容或迁移，禁止任意URL/方法调用和凭据跨iframe。
- [ ] 保留研究方向/导师现有阅读和QA，为组会、科研组、项目招聘、竞赛/活动、组队、管理设置增加一致sidebar栏目。
- [ ] 组会支持课题组/导师/星期筛选、会议号复制、ICS导出、发布/编辑/撤销；展示完整有效日期/模式/地点/备注。
- [ ] 项目招聘支持列表、详情、发布表单和结束/撤销；竞赛支持目录/时间轴、活动详情和发布/编辑/撤销；组队支持普通登录用户发帖、岗位、编辑/结束。
- [ ] 管理设置支持导师/方向/科研组维护、绑定现有Page/创建文档和角色查询管理；未授权按钮不显示，所有操作仍由后端再校验。
- [ ] 先添加真实组件/DOM失败测试，连接白名单RPC和原客户端，验证保存失败保留表单、重复点击防护、取消/路由切换不串数据及状态反馈。
- [ ] Web类型检查/build和科研页面测试通过；仅提交本任务文件。

### Task 3: 真实数据与整合验收
**Files:** docs/research-space来源snapshot/resources及部署说明，独立导入脚本/alias映射，仅适配当前数据目录和实际科研Space。
**Interfaces:** 使用后端source import/snapshot工具，先dry-run和一致备份，限科研业务/pages/resources，保留全部用户/ACL和既有正文。
- [ ] 独立审查Task1/2并修复重大问题，统一meeting/topic契约与能力显示。
- [ ] 识别原snapshot真实导师/方向/组会/活动/项目/组队/竞赛及资源，去重保留来源与有效期；不能整库覆盖。
- [ ] 验证Page绑定与受控managed section，不覆盖原静态文档和讨论，关联通过旧文档导航或实际Page链接。
- [ ] 隔离综合测试与前后端build通过；推送独立科研PR（基于当前military分支），PR描述只含最终实现和证据。
- [ ] 按部署台命令发布科研整合分支到测试站，核对release/health和正式站不变。
- [ ] Chrome/Safari实测科研读写、非发布者权限、旧文档与QA、军理/课程/组织回归，保存截图与记录。

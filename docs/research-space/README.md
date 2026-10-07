# 科研与项目空间 V1 运维与验收说明

> 状态：C16 / Gate E / C17 收口版（2026-10-06）。前端视觉以 `frontend-design-spec.md` 和 `ui-reference/` 为准；导师、方向、论文以 `data/c16-reference-original/` 为交互母版。

## 1. 模块与路由

| 模块 | 路由 | 说明 |
|---|---|---|
| 导师库 | `/research/professors` | 搜索、方向筛选、仅看开放机会；卡片直接进入导师 Universal Document |
| 研究方向 | `/research/directions` | canonical Direction 卡片与完整 Direction Document |
| 组会橱窗 | `/research/meetings` | 公开组会、会议号复制与线上会议入口 |
| 竞赛与项目 | `/research/projects` | 竞赛目录、近期竞赛/活动、组队、导师项目；课题招募发布后可按权限编辑或撤销 |
| 项目招聘 | `/research/projects/professor-projects` | 项目实体卡片与项目 Universal Document |
| 近期动态 | `/research/projects/activities` | 只分“竞赛”和“活动”；讲座归入活动 |
| 竞赛时间轴 | `/research/projects/catalog?view=timeline` | 与最终竞赛 Excel 及正式散装竞赛共用数据 |
| 权限管理 | `/research/admin/permissions` | `research_admin` 管理四类科研角色 |

导师 Universal Document 的“开放项目”由 C14 `projects` managed section 投影：仅当导师存在开放项目时显示项目名称链接，链接由现有 Project `page_id` 和 Page `space_id` 动态生成；不复制项目正文。招聘结束/撤回或项目完成/取消后自动消失，重复同步不会产生重复条目。

## 2. 数据库新增表（24）

核心资料与关系：

- `research_professors`
- `research_directions`
- `research_professor_directions`
- `research_groups`
- `research_group_professors`
- `research_meeting_schedules`
- `research_competitions`
- `research_activities`
- `research_projects`
- `research_project_professors`
- `research_recruitments`
- `research_team_posts`
- `research_team_post_roles`

文档、权限、同步与导入：

- `research_professor_document_bindings`
- `research_space_admins`
- `research_knowledge_refs`
- `research_managed_sections`
- `research_domain_events`
- `research_sync_logs`
- `research_import_runs`
- `research_space_role_memberships`
- `research_space_publishers`
- `research_competition_catalog`
- `research_catalog_import_state`

Schema 由 `initSchema()` 幂等初始化；不得手工删表或绕过既有 Page/ACL 写入。

## 3. 配置项

| 环境变量 | 必需性 | 含义 |
|---|---|---|
| `RESEARCH_PROFESSOR_SPACE_ID` | 导师文档创建必需 | 公开、非个人共享 Space 的稳定 ID，不是 URL |
| `RESEARCH_SYNC_ACTOR_USER_ID` | C14 同步必需 | 最小权限同步账号的 `users.id`；必须能访问 Space 且为目标 Page editor |
| `RESEARCH_SYNC_POLL_MS` | 可选 | Outbox 轮询间隔；默认 1000 ms，最小 250 ms |
| `RESEARCH_BOOTSTRAP_OAUTH_ID` | 首次初始化可选 | 允许指定 OAuth 身份执行一次 `research_admin` bootstrap；完成后移除 |
| `IWIKI_DATA_DIR` | 部署必需 | SQLite 持久化目录 |
| `IWIKI_UPLOAD_DIR` | 部署必需 | 附件持久化目录 |

示例已写入 `apps/iwiki-api/.env.example` 与 `deploy/split/api/.env.example`。真实 ID、Token 和密钥不得提交。

## 4. Seed / import

标准导入接口：

- `POST /api/research-space/admin/imports?dryRun=true`：完整校验并回滚，部署前先执行。
- `POST /api/research-space/admin/imports?dryRun=false`：按 `(sourceSystem, externalKey)` 幂等 upsert。
- `GET /api/research-space/admin/imports/:runId`：查看路径错误和导入摘要。
- CSV 导入需设置 `Content-Type: text/csv`，并提供 `X-Research-Source-System` 或 query `sourceSystem`。

C16 内容补全脚本：

```powershell
python apps/iwiki-api/src/scripts/c16-content-completion-db.py --db <目标 iwiki.db>
```

脚本只应对明确的目标数据库执行；先备份并运行 dry-run/测试环境验证。`c16-final-frontend.ts` 依赖真实 Space 与同步账号，仅用于一次性 C16 数据迁移，不是常驻服务。

## 5. 本地启动、构建与测试

本项目 API 原生 SQLite 模块使用 Node 18 ABI。先切换 Node 18，再执行：

```powershell
npm.cmd run dev:api
npm.cmd run dev:web
```

构建：

```powershell
npm.cmd run build:api
npm.cmd run build:web
```

API 测试文件可在 `build:api` 后逐个运行 `apps/iwiki-api/dist/**/*.test.js`。Windows 沙箱若禁止 Node test runner 子进程，应逐文件运行，不要重装依赖。前端至少执行：

```powershell
node node_modules/vue-tsc/bin/vue-tsc.js -p apps/iwiki-web/tsconfig.json --noEmit
```

完整证据见 `e2e-report.md`。

## 6. 权限初始化

1. 配置临时 `RESEARCH_BOOTSTRAP_OAUTH_ID`，由对应平台管理员登录。
2. 调用一次 `POST /api/research-space/permissions/bootstrap`。
3. 进入 `/research/admin/permissions`，为真实 iWiki 用户授予：
   - `research_admin`
   - `content_publisher`
   - `meeting_publisher`
   - `professor_manager`
4. 确认至少保留一名 `research_admin`，再移除 bootstrap 环境变量。
5. 导师本人编辑权通过 professor-user binding 同步到 Page ACL；不要手工扩大同步账号权限。

## 7. 部署注意

- 只从已验收 commit 构建；测试站先于正式站。
- 部署前备份 `data/` 与 `upload/`，确认两个 volume 均持久化。
- 迁移时同时保留 `data/secret.key`，否则历史加密配置无法解密。
- 检查部署 `.env` 是否补齐新增科研配置。
- 初始化 schema 可重复执行；禁止复制第二份方向正文或项目正文。
- 共享测试站部署前必须协调窗口，避免覆盖他人正在验收的 release。
- 正式发布流程见仓库根 README 和 `docs/部署指南.md`；本分支不得直接部署 production。

## 8. 手工验收 checklist

- [ ] PC 与移动端进入四个科研入口，刷新、前进、后退正常。
- [ ] 在 375×812 与 320×568 下逐一验证导师库/导师文档/研究方向/Direction 文档/Paper 文档/组会/项目详情/竞赛详情：左上角返回控件始终可见、热区不小于 44×44px；有科研内部历史时执行路由回退，直接打开深层 URL 时回到对应科研模块，且不关闭页面或跳出科研空间。
- [ ] 导师搜索、方向筛选、仅看开放机会正常；导师名与卡片进入同一 Universal Document。
- [ ] 导师有开放项目时只显示项目名称链接；无开放项目时整段消失。
- [ ] Direction 卡片无已有内容占位文案；Direction Document 五节完整。
- [ ] Paper 主标题为本科生友好中文问题，第二层为不重复的英文原题；关系区为 compact entity。
- [ ] 两场组会显示真实会议号；复制会议号与“进入会议”正常。
- [ ] 项目招聘显示正在招聘的智能病床项目并进入其 Project Universal Document。
- [ ] 近期动态只显示“竞赛”和“活动”两个区块；source-pending 卡片不出现。
- [ ] 银发、Virtual Embryo、AIC、荣耀页面只有一个外层 H1，正文结构统一。
- [ ] 发布/修改/结束/撤回触发 C14 同步；重复事件幂等；人工正文不丢。
- [ ] KnowledgeRef 无目标时降级为文字，不 404。
- [ ] 普通 Page、旧 `/spaces`、编辑、协作、软删除/回收站 smoke 正常。

## 9. 已知限制

- 图灵微信来源的完整正文当前不在本地，只保留后台 source-pending，正式前端隐藏。
- 银发经济赛程图/报名二维码以及 Virtual Embryo 三张原图当前未在 repo、下载目录或已知 source package 中找到；对应 Universal Document 已预留真实 asset slot，但不会用无关图片或生成图替代。解压并提供原包后可原位补入。
- 正式列表过滤 source-pending，但后台记录保留，便于日后更新同一 external key。

## 10. V1.1 backlog

- 为活动 Universal Document 增加管理员附件槽位维护界面，减少一次性导入脚本依赖。
- 增加正式的浏览器 E2E runner 与 PC/mobile 截图基线。
- 增加开放项目关系的组件级渲染测试。
- 在不改变 canonical 内容来源的前提下完善更多 Direction 的问题卡、学习路径和代表工作。
- 为 source-pending 增加后台待办与来源恢复流程，但继续禁止在学生端展示占位卡。

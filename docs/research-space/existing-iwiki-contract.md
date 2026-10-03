# 科研与项目空间：现有 iWiki 能力契约

> 勘察范围：当前仓库 `master`，提交 `5cde4d4`。勘察日期：2026-10-04。
>
> 本文只记录从当前代码与仓库文件中确认的事实，并把“现状”和“后续建议”明确分开。本次没有实现导师库、研究方向、组会橱窗、项目与竞赛等业务，也没有修改万能文档逻辑或数据库结构。

## 1. 仓库技术栈

| 层次 | 已确认技术 | 依据 |
| --- | --- | --- |
| 前端 | Vue 3.4、TypeScript、Vite 5、Vue Router 4、Pinia 2 | `apps/iwiki-web/package.json`、`apps/iwiki-web/src/main.ts` |
| 公共 UI/编辑器 | 独立 workspace `@sse/ui`；Vue 3、Tiptap 3、Markdown-It、Yjs/y-prosemirror | `packages/sse-ui/package.json` |
| 后端 | Node.js、TypeScript、Express 4 | `apps/iwiki-api/package.json`、`apps/iwiki-api/src/index.ts` |
| 实时协作 | Yjs、y-websocket、ws；WebSocket 路径 `/ws/collab/:pageId` | `apps/iwiki-api/src/collab/yjs-server.ts`、`apps/iwiki-api/src/index.ts` |
| 数据库 | SQLite，驱动为 `better-sqlite3`；WAL、外键约束开启；`sqlite-vec` 是可选扩展 | `apps/iwiki-api/src/db/init.ts` |
| ORM | 未使用 ORM；SQL 直接写在 route/service/db 文件中 | `apps/iwiki-api/src/db/init.ts`、`apps/iwiki-api/src/routes/*.ts`、`apps/iwiki-api/src/services/*.ts` |
| migration | 未发现独立 migration 工具、版本表或 `migrations/` 目录。`initSchema()` 建基础表，多个 `ensure*()` 用 `PRAGMA table_info`、`ALTER TABLE`、`CREATE TABLE IF NOT EXISTS` 在启动时幂等升级 | `apps/iwiki-api/src/db/init.ts`、`apps/iwiki-api/src/index.ts` |
| MCP | 独立 stdio workspace，直接复用 API 的数据库、认证和 MCP server | `apps/iwiki-mcp/src/index.ts`、`apps/iwiki-mcp/package.json` |

数据库文件位置为 `${IWIKI_DATA_DIR}/iwiki.db`；未设置 `IWIKI_DATA_DIR` 时，代码使用 `apps/iwiki-api/data/iwiki.db`（编译后相对 `__dirname` 计算）。见 `apps/iwiki-api/src/db/init.ts`。

仓库要求 Node 18.x，`.nvmrc` 固定 `18.20.2`。`scripts/run-with-node18.mjs` 说明 API 的 `better-sqlite3` 原生模块按 Node 18 ABI 构建，不能直接用当前机器的 Node 22 启动 API。

## 2. 目录结构

仓库是 npm workspaces monorepo，根 `package.json` 的 workspace 范围为 `packages/*` 与 `apps/*`：

```text
apps/
  iwiki-web/       Vue 前端
  iwiki-api/       Express API、SQLite schema、WebSocket/Yjs、业务 service
  iwiki-mcp/       stdio MCP server
packages/
  sse-ui/          公共 Vue 组件、块编辑器、Markdown 渲染、嵌入块
scripts/           根级开发、构建前和打包脚本
deploy/            部署相关文件
docs/              项目文档
```

前端真实源码位于 `apps/iwiki-web/src/`，主要目录为 `views/`、`components/`、`composables/`、`layouts/`、`router/`、`services/`、`stores/`、`types/`、`styles/`。

后端真实源码位于 `apps/iwiki-api/src/`，主要目录为 `routes/`、`services/`、`middleware/`、`db/`、`collab/`、`mcp/`、`config/`。当前没有 controller、model、repository 独立目录；Express handler 直接位于 `routes/*.ts`，数据映射与业务能力主要位于 `services/*.ts`。

根命令如下，来源为根 `package.json`：

| 用途 | 命令 | 说明 |
| --- | --- | --- |
| 安装依赖 | `npm install` | 根 `README.md`、`docs/README.md` 给出的 workspace 安装方式 |
| 前后端一起开发 | `npm run dev` 或 `npm run dev:all` | 调用 `scripts/dev-all.mjs` |
| 仅 API 开发 | `npm run dev:api` | 经 `scripts/run-with-node18.mjs` 强制使用 Node 18，再运行 API 的 `tsx watch src/index.ts` |
| 仅 Web 开发 | `npm run dev:web` | 运行 Web workspace 的 Vite dev server |
| 已构建 API 启动 | `npm run start -w iwiki-api` | `node dist/index.js` |
| Web 构建预览 | `npm run preview -w iwiki-web` | `vite preview` |
| MCP stdio 启动 | `npm run start -w iwiki-mcp` | `tsx src/index.ts`；要求配置数据目录和 API Token |
| 全量 build | `npm run build` | 顺序执行 `build:web`、`build:api` |
| Web build | `npm run build:web` | `vue-tsc -b && vite build`；前置执行 `scripts/copy-pdf-worker.mjs` |
| API build | `npm run build:api` | `tsc` |
| 公共 UI build | `npm run build:ui` | `vite build && vue-tsc --emitDeclarationOnly` |
| API seed | `npm run seed -w iwiki-api` | `tsx src/db/seed.ts` |
| API 强制重置 seed | `npm run seed:reset -w iwiki-api` | `tsx src/db/seed.ts --force` |
| lint | 未配置 | 根及各 workspace 均无 `lint` script |
| test | 未配置统一命令 | 仓库存在 `.test.ts`，但根及各 workspace 均无 `test` script |

## 3. Router / Layout / Sidebar

- 主 Router：`apps/iwiki-web/src/router/index.ts`。
- 路由方式：Vue Router `createRouter()` + `createWebHistory(getAppBasePath())`；页面组件使用动态 `import()` 懒加载。
- 主 Layout：`apps/iwiki-web/src/layouts/WikiLayout.vue`。
- 桌面端一级侧栏/导航：`apps/iwiki-web/src/components/AppRail.vue`。
- 文档树上下文侧栏：`apps/iwiki-web/src/components/WikiTreeSidebar.vue`。
- 移动端底部导航：`apps/iwiki-web/src/components/MobileTabBar.vue`。
- 顶栏：`apps/iwiki-web/src/components/WikiHeader.vue`。

受登录保护的主站页面均挂在 `/` 路由的 `WikiLayout` children 下。现有文档核心路由为：

```text
/spaces
/space/:spaceId
/space/:spaceId/page/:pageId
/space/:spaceId/page/:pageId/edit
/space/:spaceId/page/:pageId/conflict
```

以后新增“科研与项目空间”，按现有结构应在 `apps/iwiki-web/src/router/index.ts` 的 `WikiLayout` children 层挂载，而不是另起一个平行根 Layout。一级入口还需分别加入 `AppRail.vue` 和 `MobileTabBar.vue`。

PC 与移动端已有统一的响应式壳，但导航项配置不是同一份：

- `AppRail.vue` 在 `max-width: 900px` 时隐藏，当前含知识库、我的文档、收集、用户组以及按管理员身份显示的管理入口。
- `MobileTabBar.vue` 在 `max-width: 900px` 时显示，当前含知识库、我的文档、用户组、个人入口，没有收集和管理入口。
- `WikiLayout.vue` 根据 route name 决定是否显示文档树、移动底栏与沉浸式文档页面。

因此后续新增入口时必须同时处理桌面、移动导航和 `WikiLayout.vue` 的 route-name 判断；当前没有可只改一处的统一导航配置。

## 4. 登录与用户身份

认证链路如下：

1. 前端 `apps/iwiki-web/src/stores/auth.ts` 负责 OAuth 登录和 session 恢复。
2. Bearer token 存在浏览器 `localStorage` 的 `iwiki-token`，封装在 `apps/iwiki-web/src/services/api.ts`。
3. session 恢复调用 `GET /api/auth/me`；整站业务数据初始化调用 `GET /api/bootstrap`，见 `apps/iwiki-web/src/composables/auth/useAppBootstrap.ts`、`apps/iwiki-web/src/stores/wiki.ts`。
4. 后端 `apps/iwiki-api/src/middleware/auth.ts` 的 `authMiddleware`/`resolveUser` 解析 Bearer token，也支持 `iwk_` API Token。
5. OAuth 用户落库在 `apps/iwiki-api/src/services/oauth-user.ts`：外部 `user_id` 保存为 `users.oauth_id`，内部主键生成为 `user-oauth-${oauthId}`。

业务权限使用的 userId 是内部 `users.id`，前端对应 `auth.user.id` 和 `wiki.currentUser.id`。`users.role` 是字符串字段，新 OAuth 用户当前写入 `编辑者`；但资源权限函数的 `_userRole` 参数当前没有参与判权，平台管理员也不由该字段决定。

平台管理员的真实判定在 `apps/iwiki-api/src/services/platform-admin.ts`：先由内部 userId 查 `users.oauth_id`，再查 `platform_admins.oauth_id`。后端中间件为 `requirePlatformAdmin`；前端从 `/api/auth/me` 或 `/api/bootstrap` 获得 `isPlatformAdmin`。

后续判断“当前用户是不是这位导师本人”时，最合理的关联字段是新导师业务记录上的可空 `user_id -> users.id`，判定使用当前 `req.user.id`/`wiki.currentUser.id`。姓名会变化且不唯一，不能作为身份关联键；`oauth_id` 是登录提供方标识，但现有页面编辑授权表 `page_editors.user_id` 使用的仍是内部 `users.id`。

## 5. 权限体系

仓库已有实际落到后端的 ACL/RBAC 组合能力，核心在 `apps/iwiki-api/src/services/permission.ts`：

- 空间可见/创建/管理：`canViewSpace`、`canCreateInSpace`、`canManageSpace`。
- 页面可见/编辑/删除：`canViewPageCore`、`canViewPage`、`canEditPage`、`canDeletePage`。
- 平台管理员：`platform_admins` + `isPlatformAdmin()`。
- 团队角色：`team_members.role` 的 `owner | admin | member`。
- 空间用户白名单：`space_allowed_users`。
- 空间团队授权：`space_allowed_teams.access_role` 的 `viewer | editor`。
- 页面用户白名单：`page_allowed_users`。
- 页面指定编辑者：`page_editors`。
- 页面团队授权：`page_allowed_teams.access_role` 的 `viewer | editor`。
- 访问申请审批后的只读授权：`access_grants`。

后端并非只依赖前端隐藏按钮：`apps/iwiki-api/src/routes/pages.ts`、`routes/drafts.ts`、`routes/wiki-collab.ts`、`routes/spaces.ts` 等写接口均调用权限函数；`apps/iwiki-api/src/collab/yjs-server.ts` 在 WebSocket 建连时区分 editor/viewer，viewer 的写更新不应落库。前端 `apps/iwiki-web/src/composables/wiki/permission.ts` 与 `apps/iwiki-web/src/stores/wiki.ts` 有镜像判权，作用是 UI 展示与交互保护，后端仍是最终权威。

主 Router 的全局守卫只检查 public route、OAuth pending 状态和是否存在 token；页面级资源权限在加载页面数据及执行 API 时校验，不由 Router meta 承担。见 `apps/iwiki-web/src/router/index.ts`。

`canEditPage()` 当前允许以下主体编辑：

- `public` 且 `allowAllEdit=true` 时，能进入空间的用户；
- `pages.editor_id`；
- `page_editors` 中的用户；
- 平台管理员；
- 页面团队授权为 `editor` 的团队成员；
- 页面所在团队的 owner/admin；
- 空间额外团队授权为 `editor` 的成员。

重要边界：`canEditPage()` 先要求 `canViewSpace()`。个人空间只允许空间 owner 查看，所以即便把外部导师写进个人空间文档的 `page_editors`，仍不能获得编辑权。导师文档应放在非个人、对目标读者可见的共享空间中。

## 6. 万能文档前端实现

万能文档不是独立的业务详情页，而是通用 `Page` 的一个 `pageType='universal'`：

- 类型声明与新建菜单元数据：`apps/iwiki-web/src/types/page-type.ts`。
- 阅读/协同编辑页面：`apps/iwiki-web/src/views/PageView.vue`。
- 普通模式独立编辑页面：`apps/iwiki-web/src/views/PageEditView.vue`。
- 编辑器宿主：`apps/iwiki-web/src/components/PageEditorSurface.vue`。
- 页面编辑状态、草稿、发布、元数据自动保存：`apps/iwiki-web/src/composables/wiki/usePageEditor.ts`。
- 块编辑器：`packages/sse-ui/src/components/SlBlockEditor.vue`。
- 富文档只读查看器：`packages/sse-ui/src/components/SlDocViewer.vue`。
- Markdown fallback：`packages/sse-ui/src/components/SlMarkdownView.vue`。
- PDF/PPT/HTML/附件/流程图等嵌入能力位于 `packages/sse-ui/src/embed/` 及相关组件。

`PageEditorSurface.vue` 对 `universal` 固定使用 `SlBlockEditor`，把 `pageConfig.doc` 作为结构化文档 JSON，并开启万能文档专属嵌入插入项。`PageView.vue` 的只读路径同样用 `SlBlockEditor readonly` 渲染 `pageConfig.doc`，因此嵌入块在查看页仍可交互；没有结构化 doc 时回退到 Markdown 渲染。

当前 URL：

- 只读/统一入口：`/space/:spaceId/page/:pageId`。
- 普通模式独立编辑：`/space/:spaceId/page/:pageId/edit`。
- 冲突处理：`/space/:spaceId/page/:pageId/conflict`。

共享在线文档在只读/统一入口内直接进入协同编辑态，不要求导师卡片跳到 `/edit`。因此未来导师卡片和导师姓名都应链接统一入口。

## 7. 万能文档后端实现

万能文档复用通用页面 API，路由在 `apps/iwiki-api/src/index.ts` 中挂载：

| 能力 | HTTP | 实现 |
| --- | --- | --- |
| 创建 | `POST /api/pages` | `apps/iwiki-api/src/routes/pages.ts` |
| 读取 | `GET /api/pages/:pageId` | `apps/iwiki-api/src/routes/pages.ts` |
| 读取编辑基线 | `GET /api/wiki/page/:pageId` | `apps/iwiki-api/src/routes/wiki-collab.ts` |
| 版本感知保存 | `POST /api/wiki/page/:pageId/save` | `routes/wiki-collab.ts` -> `services/collab/collab-service.ts` |
| 解决冲突 | `POST /api/wiki/page/:pageId/resolve-conflict` | 同上 |
| 兼容/简单更新 | `PUT /api/pages/:pageId` | `routes/pages.ts`；正文变化时追加 revision |
| 轻量元数据 | `PATCH /api/pages/:pageId/meta` | 标题、可见性、`allowAllEdit`、`pageConfig` |
| 编辑者成员 | `GET/PUT /api/pages/:pageId/members` | `routes/pages.ts` |
| 完整权限设置 | `PUT /api/pages/:pageId/permissions` | `routes/pages.ts` |
| 云草稿兼容接口 | `GET/PUT /api/pages/:pageId/draft`、`POST .../draft/publish` | `apps/iwiki-api/src/routes/drafts.ts` |
| 删除 | `DELETE /api/pages/:pageId` | `routes/pages.ts` -> `services/page-publish.ts` -> `services/page-delete.ts` |
| 回收站/恢复 | `GET /api/pages/trash`、`POST /api/pages/:pageId/restore` | `routes/pages.ts`、`services/page-delete.ts` |

创建接口接受 `pageType`、`pageConfig`、`editorMode`、`collabMode`、`editorUserIds`、`allowedUserIds`、`allowedTeams`、`visibility` 等。万能文档应传 `pageType: 'universal'`、`editorMode: 'block'`，正文结构放入 `pageConfig.doc`；接口返回 `{ page }`，从 `page.id` 与 `page.spaceId` 即可拼出访问 URL。

保存机制分两类：

- `collabMode='normal'`：前端每 800ms 防抖把草稿写入 localStorage；显式发布时先读基线版本，再调用 `savePageWithMerge()`，发生并发变化时走三路合并或冲突页。相关代码在 `apps/iwiki-web/src/composables/wiki/usePageEditor.ts` 和 `apps/iwiki-api/src/services/collab/`。
- `collabMode='collab'`：Yjs WebSocket 实时同步；服务端停写 2 秒后把 Y.Doc 状态写入 `yjs_docs`，把 Markdown 快照通过 revision 链同步到 `pages.content`。标题和 `pageConfig` 由前端 1 秒防抖调用 `PATCH /meta`。相关代码在 `apps/iwiki-api/src/collab/yjs-server.ts`。

当前代码已“去发布化”：`POST /api/pages` 默认 `published=1`，可见性决定谁能看；`published=false` 只为旧流程、模板/导入等兼容。普通模式 UI 中的“发布”实质是把正式内容写入版本链并进入阅读 URL。

删除是软删除：`services/page-delete.ts` 对文档及其连续子树写 `deleted_at` 和同一 `deletion_batch_id`，并丢弃在线协作房；可从回收站恢复。没有单独的 archive/归档字段或归档 API。只有显式销毁空间等内部流程使用硬删除。

## 8. 万能文档数据模型

核心表为 `pages`，基础建表与增量列均在 `apps/iwiki-api/src/db/init.ts`。当前业务模型 `Page` 位于 `apps/iwiki-api/src/types.ts`，数据库行映射在 `apps/iwiki-api/src/services/permission.ts`。

关键字段：

| 字段 | 含义 |
| --- | --- |
| `pages.id` | documentId/pageId；创建时为 `page-${nanoid(8)}` |
| `space_id` | 所属空间，URL 必需参数 |
| `parent_id` | 文档树父节点，可空 |
| `title` | 标题 |
| `content` | Markdown 文本/Markdown 投影 |
| `page_type` | 万能文档为 `universal` |
| `page_config` | JSON 字符串；万能文档的结构化块正文为 `pageConfig.doc` |
| `editor_id` | 创建者/页面 owner |
| `visibility` | `public | private | restricted` |
| `allow_all_edit` | public 文档是否允许空间内所有人编辑 |
| `editor_mode` | `rich | markdown | block` |
| `collab_mode` | `collab | normal` |
| `published` | 兼容的发布态字段，当前新建默认 1 |
| `latest_rev_no` | 最新 revision 序号 |
| `deleted_at`、`deletion_batch_id` | 软删除/批次恢复 |

相关表：

- `page_editors`：指定用户编辑者。
- `page_allowed_users`：指定用户可见。
- `page_allowed_teams`：团队 viewer/editor。
- `page_drafts`：服务端草稿。
- `wiki_revision`：正文 revision、reverse diff/快照、结构化 `config_snapshot`。
- `wiki_edit_lock`、`wiki_temp_draft`：编辑锁与冲突草稿。
- `yjs_docs`：协作文档 CRDT 二进制状态。
- `access_grants`：访问审批后的页面查看授权。

正文不是单一字段：

- 普通 Markdown/富文档的文本落在 `pages.content`。
- 万能文档的结构化权威内容在非协作块模式下是 `pages.page_config` 中的 `doc`；`pages.content` 是检索、导出、版本处理使用的 Markdown 投影。
- 使用 Yjs 协同块编辑时，`SlBlockEditor.vue` 明确把 Yjs fragment 作为实时权威，不再持续回写 `pageConfig.doc`；CRDT 状态落在 `yjs_docs.ydoc_state`，Markdown 快照仍写入 `pages.content`/revision。

Markdown 不保证字节级原样保存。`apps/iwiki-api/src/services/markdown-normalize.ts` 会移除 BOM、统一 CRLF/CR 为 LF、在特定条件下把字面 `\n` 解码为换行，并去除包住整篇内容的 Markdown fence。

未发现页面 slug 字段。`GET /api/pages/:pageId/path` 返回的是文档树祖先路径，不是 URL slug。`spaceId` 存在，页面移动到其他空间后 URL 中的 `spaceId` 会变化，所以业务绑定应只持久化 documentId，并在生成链接时读取文档当前的 `spaceId`。

## 9. 万能文档权限能力

### 已可直接复用

- 指定单个用户为编辑者：有，数据在 `page_editors`，创建时可传 `editorUserIds`，后续可调用 `PUT /api/pages/:pageId/members` 或权限接口。
- 指定单个用户只读：有，使用 `page_allowed_users`/页面权限设置；访问申请通过后也可写 `access_grants`。
- 团队 viewer/editor：有，使用 `page_allowed_teams.access_role`。
- owner：有，`pages.editor_id` 表示创建者/owner，且删除权限原则上只给 owner 或平台管理员。
- 多人协作：有，Yjs WebSocket、presence、`yjs_docs`、revision 与冲突处理均已存在。
- 后端强制权限：有，REST 与 WebSocket 均校验；不是只在前端隐藏按钮。
- 平台管理员编辑非个人空间文档：有，`canEditPage()` 放行平台管理员。

### 角色模型的限制

当前不是一张统一的 `owner/editor/viewer` ACL 表：owner 在 `pages.editor_id`，额外 editor 在 `page_editors`，viewer 分散在页面/空间白名单、团队授权和访问 grant 中。团队自身另有 `owner/admin/member`。

针对未来规则：

| 需求 | 当前能力 | 结论 |
| --- | --- | --- |
| 普通学生可查看导师文档 | 共享空间可见性、页面 public/restricted、用户/团队 viewer | 可复用；需科研空间明确选择可见性策略 |
| 对应导师本人可编辑 | `page_editors.user_id` | 可复用；前提是导师业务记录已绑定 `users.id`，且导师能查看所属共享空间 |
| 项目管理员可编辑 | 平台管理员、空间所属团队 owner/admin、页面/空间 team editor、指定用户 editor | 若“项目管理员”映射为上述任一身份可复用；若是科研业务独立角色，必须新增业务角色到文档授权的映射 |
| 其他导师不可编辑 | 不把其加入 editor，且不给其 team owner/admin、team editor、平台管理员身份 | 基本可复用；应避免用 `allowAllEdit` |
| 系统服务自动更新部分内容 | 有版本化保存 service 和 Agent/MCP 全文/配置更新，但没有系统身份、字段/区块级 patch、幂等同步协议 | 只能复用底层保存能力，必须补 Adapter 和自动同步规则 |

## 10. 文档创建/读取/修改/跳转完整链路

### 创建导师万能文档

现有 API 可以创建：调用 `POST /api/pages`，由一个有权在目标共享空间创建文档的真实用户执行，建议参数至少包含：

```json
{
  "spaceId": "<科研共享空间 id>",
  "title": "<导师姓名>",
  "pageType": "universal",
  "editorMode": "block",
  "collabMode": "normal 或 collab（需先确定自动同步策略）",
  "visibility": "public 或 restricted",
  "editorUserIds": ["<导师 users.id>"],
  "pageConfig": {}
}
```

这与现有共享文档创建路径 `apps/iwiki-web/src/composables/wiki/useStartNewDocument.ts` 传空配置的行为一致；如果由程序预置结构化内容，则必须传符合当前 Tiptap schema 的完整 `pageConfig.doc`，不能传不完整的占位 JSON。

`POST /api/pages` 的创建逻辑目前直接在 route handler 中，没有抽成可复用的通用 create service。Agent 的 `write_note` 也自行执行 SQL，且只创建普通 note，不适合作为导师万能文档创建入口。

### 获取 documentId 与 URL

创建响应为 `{ page }`：

- documentId：`page.id`。
- spaceId：`page.spaceId`。
- 只读/统一访问 URL：`${appBase}/space/${page.spaceId}/page/${page.id}`。
- 普通模式编辑 URL：`${appBase}/space/${page.spaceId}/page/${page.id}/edit`。

线上主站以用户给出的 `https://iwiki.ssemarket.cn` 为 base 时，访问形式为 `https://iwiki.ssemarket.cn/space/<spaceId>/page/<pageId>`。前端实际通过 `getAppBasePath()` 支持部署前缀，业务代码应优先按 Router 生成链接，而不是硬编码域名。

导师卡片与导师姓名都应生成相同的统一访问 URL。对于 `collab` 文档，有编辑权的人会在该页面内进入协同编辑；对于 `normal` 文档，页面再提供进入 `/edit` 的操作。

### 读取与修改

1. `GET /api/pages/:pageId` 调用后端 `canViewPage()`，返回 page 与 space。
2. 正常页面保存优先使用 `GET /api/wiki/page/:pageId` 获取 `baseRevNo`，再调用 `POST /api/wiki/page/:pageId/save`。
3. `savePageWithMerge()` 位于 `apps/iwiki-api/src/services/collab/collab-service.ts`，负责后端编辑权限、版本基线、三路合并、revision、页面元数据、索引和广播，是后续程序化保存最应复用的现有 service。
4. `apps/iwiki-api/src/services/agent/tools.ts` 已实现 `append_to_doc`、`edit_doc`、`edit_page_config`，并由聊天 Agent 与 MCP 共用。它们按传入 userId 校验现有权限，最终调用 `savePageWithMerge()`；`edit_doc` 是完整 Markdown 替换，`edit_page_config` 是完整配置替换，都不是局部 patch。

因此“是否支持程序化修改”答案是有，但现有能力要求一个真实、已授权的 userId，且更新粒度是追加、全文替换或完整配置替换。当前没有不经用户 ACL 的 system principal，也没有“只替换导师文档中某个受管区块”的公开 service/API。

### professorId -> documentId 绑定与 getOrCreate

后续应在科研业务自己的导师表或一对一绑定表保存 `professor_id -> document_id`，`document_id` 对应 `pages.id`，并建立唯一约束；不要往万能文档核心表添加 `professor_id`，也不要用标题或 URL 作为绑定。

`getOrCreate` 应位于新的科研后端 service 中，由数据库唯一约束保证并发幂等，并经 UniversalDocumentAdapter 调用文档创建能力。它不应放在导师卡片前端，也不应塞进 `routes/pages.ts`。已软删除的绑定文档需要明确“恢复还是重建”的业务策略，不能看到 404 就无条件新建。

导师姓名变化后的标题同步应由科研导师 service 在成功修改导师姓名后触发 Adapter；Adapter 再调用 `savePageWithMerge()` 或元数据更新能力。标题同步不应由万能文档页面反向推导，也不应由前端组件承担。

## 11. 后续科研空间可直接复用的能力

1. 主站 Vue Layout、Router、登录守卫、桌面和移动响应式壳。
2. OAuth 登录用户、内部 `users.id`、`/api/auth/me`、`/api/bootstrap`。
3. 平台管理员、团队 owner/admin/member、页面指定 editor、用户/团队 viewer/editor、访问申请与后端 ACL。
4. `Page`/`Space` 通用文档模型及软删除、回收站、历史版本、配额、RAG 索引、评论/批注、阅读统计。
5. 万能文档的块编辑器、只读渲染、PDF/PPT/HTML/附件/流程图等嵌入块。
6. 普通模式的版本化保存和冲突处理：`getPageEditInfo()`、`savePageWithMerge()`、`resolveConflictSave()`。
7. 协同模式的 Yjs 房间、presence、CRDT 落盘和 viewer/editor WebSocket 权限。
8. Agent/MCP 的 `read_doc`、`append_to_doc`、`edit_doc`、`get_page_config`、`edit_page_config` 程序化能力。
9. 公共词库：`glossary_terms(term, aliases, definition, doc_id)` 与 `/api/glossary`，阅读页能把术语跳到一篇用户可读的文档。实现位于 `apps/iwiki-api/src/services/glossary.ts`、`routes/glossary.ts`、`apps/iwiki-web/src/views/PageView.vue`。

词库只能表示“词条 -> 文档”，写操作仅平台管理员；它没有课程/研究方向实体类型、业务 id、目标路由类型。因此若“专有名词/课程/研究方向跳转”最终都只是跳某篇万能文档，词库可部分复用；若需跳业务筛选页或实体页，仍要新接口/新字段。

## 12. 后续科研空间必须新开发的能力

根据当前仓库搜索结果，以下均不存在，需后续从 0 开发：

- 导师、研究方向、组会、项目、竞赛、招募的业务表、数据模型、seed/import。
- 四个模块的前端列表/筛选/管理页面与组件；本项目不建议新增“导师详情页”，导师卡片直接跳绑定的万能文档。
- 科研业务 API、route/service、输入校验、分页/搜索/筛选。
- `professor.user_id -> users.id` 的登录身份绑定与管理流程。
- `professor_id -> pages.id` 的一对一文档绑定、并发安全 getOrCreate、软删除后的处置规则。
- 科研业务管理员角色，以及它到现有页面 editor/team editor 的授权衔接（若不直接复用现有平台/团队角色）。
- 导师姓名到文档标题的同步、研究方向/项目/招募到导师文档受管区块的同步。
- 面向系统同步的 service identity、审计来源、幂等键、重试和冲突策略。
- 局部 Markdown/结构化区块更新协议；现有 Agent 工具是追加或整体替换。
- 课程/研究方向等 typed deep-link API；现有 glossary 只有可选 `doc_id`。

万能文档本身可直接作为导师最终内容页，但“科研数据如何可靠地写进文档”不是现成能力。

## 13. 推荐新增目录

以下是基于当前目录约定的后续建议，不是现有代码，也不在本次实现范围内。

| 内容 | 推荐目录/文件 | 原因 |
| --- | --- | --- |
| 前端页面 | `apps/iwiki-web/src/views/research-space/` | 当前页面在 `views/`；四个新模块规模足以用领域子目录隔离 |
| 前端业务组件 | `apps/iwiki-web/src/components/research-space/` | 导师卡片、筛选器等仅属于科研空间，不应进入通用 UI 包 |
| 前端 composables | `apps/iwiki-web/src/composables/research-space/` | 延续现有 composable 组织 |
| 前端 API client | `apps/iwiki-web/src/services/research-space-api.ts` | 避免继续扩大已有 `services/api.ts` |
| 前端业务类型 | `apps/iwiki-web/src/types/research-space.ts` | 与现有 `types/` 对齐 |
| 后端 route/controller | 小规模先用 `apps/iwiki-api/src/routes/research-space.ts`；拆分时用 `routes/research-space/*.ts` 并由一个 index router 汇总 | 当前没有 controller 层，handler 位于 routes；不建议只为该领域凭空增加一套 controller 架构 |
| 后端 service | `apps/iwiki-api/src/services/research-space/` | 放导师、方向、组会、项目/竞赛的业务逻辑与数据访问 |
| 万能文档适配层 | `apps/iwiki-api/src/services/research-space/universal-document-adapter.ts` | 让科研业务依赖窄接口，不直接操作 `pages`/`page_config`/Yjs 表 |
| 业务类型/DTO | `apps/iwiki-api/src/services/research-space/types.ts` | 当前无 ORM model 目录；领域内聚优于虚构 ORM model 层 |
| schema/migration | `apps/iwiki-api/src/db/research-space-schema.ts`，由 `initSchema()` 调用 | 当前 migration 机制就是启动时幂等 ensure；在未引入正式 migration 框架前应沿用这一事实 |
| seed | `apps/iwiki-api/src/db/seed-research-space.ts`，由既有 seed 明确调用 | 与 `src/db/seed.ts` 同层 |
| 一次性导入脚本 | `apps/iwiki-api/scripts/research-space/` | API workspace 已有 `scripts/` 用于运维/一次性脚本 |
| 测试 | 与实现同目录的 `*.test.ts`，例如 `services/research-space/*.test.ts`；route 集成测试可放 `routes/research-space.test.ts` | 当前 11 个测试均为 colocated `.test.ts` |
| 文档 | `docs/research-space/` | 本契约所在目录 |

`UniversalDocumentAdapter` 建议暴露窄能力，例如 `createProfessorDocument`、`grantProfessorEditor`、`updateTitle`、`updateManagedSection`、`resolveUrl`。它应依赖现有 `permission.ts`、`page-types.ts`、`collab/collab-service.ts`、revision/RAG/广播能力，而不是直接让各科研 service 写 `pages` 表。

但当前创建页面逻辑仍内嵌于 `routes/pages.ts`。后续若实现 Adapter，宜先把“通用建页”抽成不改变行为的共享 service，供现有 route 与 Adapter 共用；否则 Adapter 只能复制 SQL 或从后端自调 HTTP，两者都不是稳定契约。本次未做该重构。

## 14. 现有可用数据

仓库文件名和内容搜索结果：

| 数据 | 结果 |
| --- | --- |
| `teachers_clean_data.json` | 未发现 |
| 导师列表 | 未发现 |
| 导师官网数据 | 未发现 |
| 研究方向数据 | 未发现 |
| 组会排期 | 未发现 |
| 比赛/竞赛数据 | 未发现 |
| 项目数据 | 未发现 |
| 招募数据 | 未发现 |

仓库中唯一非 package/tsconfig 的数据型文件是根目录 `_tmp.xlsx`。只读检查确认它有两个工作表：

- `功能点清单`：22 行、4 列，列为 `序号`、`功能点`、`优先级`、`包含内容`，内容是 iWiki 通用功能路线图。
- `统计`：6 行、2 列，按 P0-P3 汇总 21 项功能。

该表不包含导师、研究方向、组会、项目/竞赛或招募业务数据，不能作为科研空间数据源。

## 15. 未确认问题和风险

1. **导师数据源与稳定主键未提供。** 后续无法在没有来源契约的情况下设计 professorId、去重、增量导入和官网同步。
2. **导师账号绑定策略未定义。** 需要确认如何把导师业务记录安全绑定到 `users.id`，以及尚未登录导师的处理方式。
3. **科研空间承载方式未定。** 必须确定是一个共享 Space、一个 Team 下的多个 Space，还是每个导师独立文档但共享可见性；个人空间不适合指定外部导师编辑。
4. **项目管理员定义未定。** 若它不是平台管理员或团队 owner/admin/editor，需要新增科研角色并在创建/同步时映射为页面 editor。
5. **万能文档存在多份表示。** `page_config.doc`、Markdown 投影、Yjs CRDT 状态和 revision 配置快照必须保持一致。尤其协同万能文档以 Yjs fragment 为实时权威，而 `edit_page_config` 更新的是 `page_config`；自动同步前必须选定安全写路径并验证只读用户看到的内容一致。
6. **现有程序化更新不是局部 patch。** `edit_doc`/`edit_page_config` 都是整体替换，缺少“系统受管区块”的边界、冲突合并、幂等键和人工内容保护。
7. **没有 system principal。** 现有 service/Agent/MCP 都以具体 userId 判权。系统自动同步需要明确服务账号、最小权限、审计与 token 生命周期，不能绕过 `canEditPage()` 直接写库。
8. **通用建页没有 service 契约。** 创建逻辑在 `routes/pages.ts`，后续 Adapter 需要先抽取共享 service 或接受复制逻辑风险。
9. **URL 含 spaceId。** 文档跨空间移动后旧 URL 可能失效；业务只保存 documentId，点击时根据当前 page 解析最新 spaceId。
10. **软删除绑定策略未定。** professor 绑定的文档进入回收站后，getOrCreate 应恢复、报错还是新建，需要产品规则。
11. **标题同步方向未定。** 建议导师业务名称为权威、单向更新文档标题；若允许用户手工改文档标题，需要定义是否回写或下一次同步覆盖。
12. **migration 无版本记录。** 当前 ensure 方案适合现状，但新增多张科研表后，回滚、上线顺序与失败恢复能力有限。
13. **专有名词跳转只能部分复用。** glossary 只能关联文档，不能表达课程/研究方向业务实体或带筛选条件的路由。
14. **当前检出环境依赖缺失。** 本次无法获得真实编译/测试通过基线，见下一节。

## 16. build / lint / test 基线结果

执行环境：Windows PowerShell；当前系统 `node v22.19.0`、`npm 10.9.3`；仓库要求 Node `18.20.2`。

| 检查 | 实际执行/检查 | 结果 |
| --- | --- | --- |
| Git 初始状态 | `git status --short` | 执行前为空；无既有未提交改动 |
| Build | `npm.cmd run build` | **失败于环境依赖缺失**：`prebuild:web` 先提示缺少 `node_modules/pdfjs-dist/build/pdf.worker.min.mjs`，随后 Web build 报 `'vue-tsc' is not recognized`，API build 因前序失败未执行 |
| 依赖存在性 | 检查 `node_modules/.bin` 和依赖目录 | `vue-tsc`、`vite`、`tsx`、`typescript`、`better-sqlite3` 均未安装 |
| Lint | `npm.cmd run lint` | **无法运行**：根 `package.json` 没有 `lint` script；各 workspace 也未配置 |
| Test 标准命令 | `npm.cmd test` | **无法运行**：根 `package.json` 没有 `test` script |
| 已有测试文件 | `rg --files -g "*.test.ts" -g "*.spec.ts"` | 发现 11 个 `.test.ts`，分布在 API、Web、`sse-ui`；因 `tsx`/TypeScript 等依赖缺失，未做非标准显式执行 |
| 工作树影响 | 基线命令后 `git status --short` | 仍为空；构建尝试未产生受 Git 跟踪的改动 |

本结果只能说明当前检出环境未安装依赖，不能据此判断代码本身是否能编译或测试通过。要得到代码基线，需要先在 Node 18.20.2 下按 lockfile 安装依赖，再执行 build，并为现有 11 个测试补统一 test script 或用明确的 `tsx --test` 命令运行；仓库还需要决定并配置 lint 工具与 script。

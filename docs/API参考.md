# sse-iwiki API 参考

> **产品**：sse-iwiki  
> **版本**：v3.3  
> **Base URL**：生产 `https://ssemarket.cn/iwiki-api` · 本地 `http://localhost:3001`  
> **鉴权**：除 OAuth 与健康检查外，请求头 `Authorization: Bearer <token>`（登录会话 token 或 API Token，见第 11 节）

---

## 1. 通用约定

### 1.1 响应格式

- 成功：JSON 对象
- 失败：`{ "error": "说明" }` 或 `{ "code": 4xx, "msg": "说明" }` + HTTP 状态码

| 状态码 | 含义 |
|--------|------|
| 401 | 未登录 |
| 403 | 无权限 |
| 404 | 资源不存在 |
| 400 | 参数错误 |
| 409 | 并发冲突（协同保存） |

---

## 2. 认证

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/auth/oauth/config` | UniSSO 登录配置（前端展示用） |
| GET | `/api/auth/oauth/login-url` | 获取 UniSSO 授权 URL（PKCE S256 + 一次性 state） |
| POST | `/api/auth/oauth/token` | code + state 换 sessionId（服务端换 token、验 id_token） |
| POST | `/api/auth/oauth/userinfo` | sessionId 换本地用户；多组织返回 `requiresOrgSelection` + `pendingToken`，无组织返回 `requiresOrganizationJoin` |
| POST | `/api/auth/oauth/callback` | 一步完成登录（兼容脚本），返回会话 token |
| POST | `/api/auth/org/select` | 多组织登录：选择组织后签发会话 token |
| POST | `/api/auth/org/switch` | 已登录会话切换进入的组织（只影响当前设备） |
| GET | `/api/auth/orgs` | 当前用户可进入的组织 |
| GET | `/api/auth/me` | 当前用户（含组织信息；会话 token 或 API Token 均可） |
| POST | `/api/auth/logout` | 退出：吊销当前会话 |
| POST | `/api/auth/logout-all` | 全端下线：吊销本人全部会话 |
| GET | `/api/auth/sessions` | 本人仍有效的会话（设备）列表 |
| DELETE | `/api/auth/sessions/:id` | 下线某台设备 |
| GET | `/api/auth/users` | 用户列表（**仅管理员**） |

### 2.1 登录会话 token

登录返回的 `token` 是服务端签发的**随机不透明串**（`iwks_<64位hex>`），不是用户 ID：

- 库里只存 sha256 hash；不认识的 token 一律 401，无法枚举、无法伪造。
- 30 天有效，使用中滑动续期（剩余不足一半时补满）；可用 `IWIKI_SESSION_TTL_DAYS` 调整。
- 每个用户最多 20 个并发会话，超出时淘汰最旧的一个。
- `POST /api/auth/logout` 只下线当前设备；`POST /api/auth/logout-all` 全端下线。

> 历史版本把 `users.id`（形如 `user-oauth-561`）直接当 Bearer 用。用户 ID 可枚举，
> 等于任何人猜到 ID 就能冒充对方，已废弃：这类值现在一律 401，需要重新登录。
> 脚本 / AI 助手请改用 API Token（第 11 节）。

### 2.2 组织（租户）

知识空间、用户组和会话都带组织归属；默认组织是 SSE，改造前的用户与内容全部归入其中。新 SSO 用户不会自动加入组织，需提交申请并由组织管理员审批。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/orgs` | 我的组织；`?all=1` 且为平台管理员时返回全部 |
| GET | `/api/orgs/joinable?q=` | 可搜索、可申请加入的组织（含成员数、是否已是成员、待审批申请） |
| GET | `/api/orgs/join-requests/mine` | 我的加入申请与审批状态 |
| POST | `/api/orgs/:orgId/join-requests` | 提交加入申请（已是成员/已有待审批申请时 409） |
| POST | `/api/orgs/join-requests/:requestId/cancel` | 撤销自己的待审批申请 |
| GET | `/api/orgs/:orgId/join-requests?status=` | 组织 owner/admin 查看加入申请（默认 pending） |
| POST | `/api/orgs/:orgId/join-requests/:requestId/approve` | 同意申请：成为成员并自动进入组织 |
| POST | `/api/orgs/:orgId/join-requests/:requestId/reject` | 拒绝申请（之后可重新申请） |
| POST | `/api/orgs` | 新建组织（**仅平台管理员**） |
| GET | `/api/orgs/:orgId` | 组织详情 + 首页配置 + `canManage` |
| PUT | `/api/orgs/:orgId` | 修改名称/主题色/首页模式/主页面/根页面/根空间（组织 owner/admin） |
| DELETE | `/api/orgs/:orgId` | 删除组织（仅平台管理员；默认组织与仍有共享空间的组织不可删） |
| GET | `/api/orgs/:orgId/members` | 成员列表（组织 owner/admin 或平台管理员） |
| POST | `/api/orgs/:orgId/members` | 添加成员（按站内用户 ID） |
| PUT | `/api/orgs/:orgId/members/:userId` | 调整成员角色（owner/admin/member） |
| DELETE | `/api/orgs/:orgId/members/:userId` | 移除成员（至少保留一名 owner） |

---

## 3. 启动数据

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/bootstrap` | 用户、空间、页面、授权页 ID 等 |

---

## 4. 空间与页面

### 文档历史与回收站（2026-09-19）

以下路径为服务内部 `/api` 路由；测试站代理请求使用 `https://test.iwiki.ssemarket.cn/iwiki-api/pages/...`，不再重复追加 `/api`。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/pages/mine` | 当前用户创建的可见文档，排除回收站 |
| GET | `/api/pages/:pageId/history` | 版本列表、当前正文/版本及回滚支持范围；需阅读权限 |
| GET | `/api/pages/:pageId/history/:revNo/content` | 按需还原指定版本 Markdown；不存在或断链返回 410 |
| POST | `/api/pages/:pageId/rollback` | `{revNo, expectedRevNo}`；追加新版本，旧历史保留；需编辑权限 |
| GET | `/api/pages/trash` | 有权管理的回收站文档列表 |
| POST | `/api/pages/:pageId/restore` | 恢复同批次子树，返回 `{page, restoredIds}`；父级未恢复返回 409 |
| DELETE | `/api/pages/:pageId` | 普通文档删除改为软删除，保留正文、配置、版本和权限 |

回滚当前仅支持普通文档的 Markdown 正文，不恢复标题/权限/结构化配置；协同或已有 Yjs 状态的文档明确拒绝回滚。预期版本不匹配或他人持锁时拒绝写入。结构化发布及云草稿携带 `pageType`、`pageConfig`、基线版本；并发配置变更返回 409，不通过 Markdown 三路合并静默覆盖配置。


| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/spaces` | 空间列表 |
| POST | `/api/spaces` | 创建空间 |
| GET | `/api/spaces/:id/documents` | **知识库文档列表**（含子空间）：排序 / 筛选 / 搜索，见 4.2 |
| GET/PUT/DELETE | `/api/spaces/:id/quota` | **空间配额**（文档数 / 存储上限），见 4.4 |
| GET | `/api/pages` | 可访问页面列表 |
| GET | `/api/pages/:id` | 页面详情（**正式版**） |
| POST | `/api/pages` | 新建页面 |
| PUT | `/api/pages/:id` | 直接更新正式版（兼容 / 管理） |
| DELETE | `/api/pages/:id` | 删除（创建者） |
| GET | `/api/pages/search?q=` | 全文搜索 |
| GET | `/api/pages/hot` | 热榜 |
| GET | `/api/pages/recent` | 最近阅读 |
| GET | `/api/pages/favorites` | 我的收藏（置顶优先） |
| POST | `/api/pages/:id/favorite` | 收藏文档（body：`pinned` 可选） |
| PATCH | `/api/pages/:id/favorite` | 置顶 / 取消置顶（body：`pinned`） |
| DELETE | `/api/pages/:id/favorite` | 取消收藏 |
| POST | `/api/pages/:id/view` | 记录浏览 |
| POST | `/api/pages/:id/publish-to-space` | 发布到其他空间 |

### 4.1 用户组与团队空间

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/teams` | 当前用户加入或管理的用户组；平台管理员可查看全部 |
| POST | `/api/teams` | 创建用户组，创建者自动成为 owner |
| GET | `/api/teams/:teamId` | 用户组详情 |
| PUT | `/api/teams/:teamId` | 修改名称或简介（owner/admin） |
| DELETE | `/api/teams/:teamId` | 删除无团队空间的用户组（owner） |
| GET | `/api/teams/:teamId/members` | 成员列表 |
| POST | `/api/teams/:teamId/members` | 批量添加成员，body：`userIds`、`role` |
| PUT | `/api/teams/:teamId/members/:userId` | 修改成员角色 |
| DELETE | `/api/teams/:teamId/members/:userId` | 移除非 owner 成员 |
| GET | `/api/teams/:teamId/spaces` | 该用户组的团队空间 |

创建团队空间时，`POST /api/spaces` 可额外传入：

```json
{
  "name": "软工1班资料库",
  "teamId": "team-xxx",
  "visibility": "team",
  "allowedTeams": [{ "teamId": "team-yyy", "role": "viewer" }],
  "allowedUserIds": ["user-xxx"]
}
```

用户组角色为 `owner/admin/member`；额外空间授权为 `viewer/editor`。权限以后端判断为准，前端隐藏按钮不作为安全措施。

### 4.2 文档收藏与置顶

收藏是**用户维度**的数据，与文档权限解耦：只要当前用户可见该文档就能收藏；失去可见权限后该条目不再出现在列表（记录保留，权限恢复后自动回来）。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/pages/favorites` | 我的收藏：置顶在前，其余按收藏时间倒序；返回 `{ favorites: [{ record, page, space }] }` |
| POST | `/api/pages/:pageId/favorite` | 收藏；body `{ "pinned": true }` 可同时置顶；重复调用幂等 |
| PATCH | `/api/pages/:pageId/favorite` | 置顶开关；body `{ "pinned": true }` / `{ "pinned": false }`；未收藏时 404 |
| DELETE | `/api/pages/:pageId/favorite` | 取消收藏（幂等） |

`record` 结构：`{ pageId, spaceId, pinned, favoritedAt, pinnedAt }`。

### 4.3 知识库文档列表（排序 / 筛选 / 搜索）

`GET /api/spaces/:spaceId/documents`：返回该空间**及其全部后代子空间**的文档（仅元数据，不含正文），
按当前用户权限过滤（子空间内的文档按其所属空间判权）。

| 参数 | 取值 | 说明 |
|------|------|------|
| `sort` | `recent`（默认）\| `updated` \| `size` \| `title` | 最近访问（未读的沉底，同档按最近更新）/ 最近更新 / 文件大小（正文 UTF-8 字节数）/ 标题 |
| `published` | `all`（默认）\| `published` \| `draft` | 发布状态（`published` 为空的历史数据视为已发布） |
| `favorited` | `all`（默认）\| `yes` \| `no` | 是否已收藏（当前用户维度） |
| `q` | 关键词 | 同时匹配**文档标题**与**作者名**（不区分大小写） |
| `limit` / `offset` | 默认 20 / 最大 100 | 分页 |

响应：`{ spaceId, sort, published, favorited, q, total, limit, offset, hasMore, truncated, documents }`，
`documents[]` 每项为 `{ id, spaceId, spaceName, parentId, title, editorId, editorName, updatedAt, published, collabMode, sizeBytes, lastViewedAt, favorited, pinned }`。

- `lastViewedAt` 为**当前用户**最近一次打开该文档的时间，空串表示未访问过。
- `truncated=true` 表示文档数超过单次扫描上限（5000 篇），列表只覆盖扫描到的部分，需用筛选/搜索缩小范围。
- 前端知识库页（`SpaceView` / `SpaceCatalogView`）的「文档」区即调用此接口（[SpaceDocumentList.vue](../apps/iwiki-web/src/components/SpaceDocumentList.vue)）。

### 4.4 空间配额（限制文档数与存储）

给空间设置配额后，**写入该空间及其全部后代子空间**的文档都要先过配额校验（根知识库的配额覆盖整棵子树）。
配额由空间管理者或平台管理员设置（与「重命名空间」同一权限）。
前端入口：知识库页右上角「空间配额」按钮，或侧栏中对该空间 / 知识库右键 →「空间配额…」（无权限时不显示）。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/spaces/:spaceId/quota` | 读取配额 + 用量，返回 `{ spaceId, limits, usage, inherited }` |
| PUT | `/api/spaces/:spaceId/quota` | 设置配额；body `{ "maxPages": 200, "maxBytes": 104857600 }`，`null`/留空表示该项不限，两项都为空等于取消 |
| DELETE | `/api/spaces/:spaceId/quota` | 取消配额（回到不限） |

- `limits`：`{ maxPages, maxBytes }`，`null` = 不限；`maxBytes` 为**正文 UTF-8 字节数**合计。
- `usage`：本级 + 全部后代子空间的合计（篇数 / 字节）。
- `inherited`：祖先空间上仍生效的配额（含各自用量），用于前端提示「上级配额」。

**校验点**（超限返回 403 并附可读原因，例如
`空间「根知识库」文档数配额不足：已用 2/2 篇，本次操作还需 1 篇`）：

| 写入路径 | 计入 |
|----------|------|
| `POST /api/pages` 新建文档 | 1 篇 + 正文字节 |
| `PATCH /api/pages/:id/move` 跨空间移动 | 目标空间 1 篇 + 正文字节 |
| `PUT /api/pages/:id` 保存 | 正文增量字节 |
| `POST /api/pages/:id/draft/publish` 发布云草稿 | 正文增量字节 |
| `POST /api/wiki/page/:id/save` 协作保存 | 正文增量字节（按提交正文估算） |
| `POST /api/wiki/page/:id/resolve-conflict` 解决冲突 | 正文增量字节 |
| CodeWiki 成页（后台任务） | 每篇 1 篇 + 正文字节；超限时任务失败并返回配额原因 |

> 说明：删除文档、把正文改小不受影响；「移动整棵子空间」（`POST /api/spaces/:id/move`）暂不做预校验。

---

## 5. 多人协作（推荐）

前缀：`/api/wiki/page`

### 5.1 获取编辑信息

```
GET /api/wiki/page/:pageId
```

**响应：**

```json
{
  "code": 0,
  "data": {
    "title": "部署指南",
    "latestRevNo": 15,
    "baseRevNo": 15,
    "content": "最新 Markdown 正文",
    "lock": {
      "locked": true,
      "lockedByMe": true,
      "expireTs": 1720000000000
    }
  }
}
```

打开编辑页时调用；同时尝试获取 5 分钟编辑锁。

### 5.2 保存（三路合并）

```
POST /api/wiki/page/:pageId/save
Content-Type: application/json

{
  "baseRevNo": 15,
  "draftContent": "# 标题\n正文...",
  "title": "可选",
  "visibility": "public",
  "allowedUserIds": []
}
```

**成功（200）：**

```json
{
  "code": 0,
  "msg": "保存成功",
  "newRevNo": 16,
  "page": { /* WikiPage */ }
}
```

**冲突（409）：**

```json
{
  "code": 409,
  "msg": "多人并发修改，请处理冲突后重新提交",
  "data": {
    "mergedDraft": "<<<<<<<\n...\n=======\n...\n>>>>>>>",
    "conflictList": [
      {
        "startLine": 3,
        "endLine": 7,
        "oursContent": ["我方段落"],
        "theirsContent": ["线上段落"]
      }
    ]
  }
}
```

### 5.3 冲突处理完成

```
POST /api/wiki/page/:pageId/resolve-conflict

{
  "finalContent": "无冲突标记的纯净正文",
  "title": "可选",
  "visibility": "public",
  "allowedUserIds": []
}
```

**响应：**

```json
{
  "code": 0,
  "msg": "冲突处理完成，保存成功",
  "newRevNo": 17,
  "page": { /* WikiPage */ }
}
```

### 5.4 恢复冲突草稿

```
GET /api/wiki/page/:pageId/draft
```

5 分钟内未处理的冲突草稿；无则 `data: null`。

> 注意：与 `GET /api/pages/:id/draft`（整篇编辑暂存）路径不同，用途不同。

---

## 6. 整篇暂存（编辑辅助）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/pages/:id/draft` | 获取整篇暂存 |
| PUT | `/api/pages/:id/draft` | 保存整篇暂存（编辑时自动调用） |
| POST | `/api/pages/:id/draft/publish` | 旧版发布（编辑页已改用 collab save） |
| DELETE | `/api/pages/:id/draft` | 删除暂存 |

---

## 7. 权限

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/permissions/:pageId/access-requests` | 申请权限，body `{ type: "view"\|"edit", message? }` |
| GET | `/api/permissions/:pageId/access-requests/pending` | 该文档待处理申请（创建者/管理员） |
| GET | `/api/permissions/me/access-requests` | 我的申请 |
| GET | `/api/permissions/me/pending-approvals` | 待我审批（文档创建者 + 平台管理员） |
| POST | `/api/permissions/access-requests/:id/approve` | 通过（view → 授权查看；edit → 加入可编辑成员） |
| POST | `/api/permissions/access-requests/:id/reject` | 拒绝 |
| POST | `/api/permissions/access-requests/:id/remind` | 申请人发送/重发邮件提醒（5 分钟限频） |
| GET | `/api/permissions/email-action?token=` | 邮件一键审批（免登录，一次性 token，72h 有效） |
| GET | `/api/permissions/me/grants` | 我的授权 |

用户搜索（成员选择器用）：`GET /api/auth/users/search?q=`，所有登录用户可用，仅返回 `id/name/avatar_url`。

### 7.1 邮件通知（SMTP）

支持两种 `.env` 写法（可混用，优先读 SSE Market 风格）：

| 用途 | 变量 |
|------|------|
| 主发信（审批提醒等） | `SMTP_EMAIL_USERNAME` / `SMTP_EMAIL_PASSWORD` / `SMTP_ADDR`（如 `smtp.163.com:465`）/ `SMTP_HOST` |
| 通知发信（审批结果等，可选） | `SMTP_NOTICE_EMAIL_USERNAME` / `SMTP_NOTICE_EMAIL_PASSWORD` / `SMTP_NOTICE_ADDR` / `SMTP_NOTICE_HOST` |
| 通用备选 | `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` |
| 邮件内链接 | `PUBLIC_WEB_URL` / `PUBLIC_API_URL` |

未配置时相关接口返回「未配置邮件服务」，其余流程不受影响。端口 465 默认 SSL；25/587 自动启用 STARTTLS。

- 申请人点击「发送邮件提醒」→ 审批人（文档创建者 + 平台管理员）收到含「通过 / 拒绝」按钮的邮件，点击后免登录完成审批；
- 审批完成后申请人收到结果邮件（需已绑定邮箱，OAuth 登录自动获取）。

---

## 8. AI 问答

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/ai/models` | 可用模型列表 |
| POST | `/api/ai/ask` | 非流式问答 |
| POST | `/api/ai/ask/stream` | **SSE 流式**问答 |

流式事件类型：`meta` · `thinking` · `delta` · `done` · `error`

---

## 9. 平台管理（管理员）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET/POST/DELETE | `/api/admin/admins` | 管理员 CRUD |
| GET/PUT/DELETE | `/api/admin/settings/ai` | AI Key 配置 |
| GET/PUT/DELETE | `/api/admin/settings/rag` | RAG 配置 |
| POST | `/api/admin/rag/reindex` | 全量重建 RAG 索引 |
| GET | `/api/admin/users` | 用户列表 |
| GET | `/api/admin/pages/:id` | 页面详情 |
| DELETE | `/api/admin/pages/:id` | 删除页面 |
| POST | `/api/admin/spaces` | 创建空间 |
| PUT/DELETE | `/api/admin/spaces/:id` | 空间管理 |
| GET | `/api/admin/audit-logs` | **操作审计日志**：按 `userId` / `action` / `q` / `from` / `to` / `page` / `pageSize` 筛选，返回 `{ logs, total, page, pageSize, actions, users }` |

### 9.2 文档评论与行内批注

仅「**已发布 + 公开**」的文档开放评论区；批注可作用在文档正文与评论内容上。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/pages/:pageId/comments` | 评论列表 + 可见批注，返回 `{ enabled, publisherId, comments, annotations }` |
| POST | `/api/pages/:pageId/comments` | 发表评论，body `{ "content": "Markdown 文本", "parentId": "顶层评论 id（可选）" }`；回复只允许指向顶层评论（**最多两级**，回复回复返回 400）；文档非「已发布 + 公开」时 403 |
| PUT | `/api/comments/:commentId` | 修改评论（仅作者本人；平台管理员可代为修改） |
| DELETE | `/api/comments/:commentId` | 删除评论（仅作者本人或平台管理员，评论上的批注级联删除） |
| GET | `/api/pages/:pageId/annotations` | 仅取可见批注（渲染正文高亮时用） |
| POST | `/api/pages/:pageId/annotations` | 新增批注：`{ quote, prefix?, suffix?, startOffset?, endOffset?, body, commentId? }`，`commentId` 为空表示批注正文 |
| PUT | `/api/annotations/:annotationId` | 修改批注内容（仅本人） |
| DELETE | `/api/annotations/:annotationId` | 取消批注（仅本人或平台管理员） |
| GET | `/api/pages/:pageId/comment-limits` | 读取本页评论/批注上限与用量（仅作者或平台管理员） |
| PUT | `/api/pages/:pageId/comment-limits` | 调整上限，body `{ "maxComments": 500, "maxAnnotations": 1000 }`（仅作者或平台管理员，超出范围夹到边界值） |

**上限与截断**：每个文档的评论/批注上限可由**文档作者或平台管理员**在评论区调整（默认评论 500、批注 1000；可调范围评论 50–5000、批注 100–10000）。

- 上限是**硬上限**：达到后继续发表返回 403「该文档评论数已达上限（N 条），请联系作者在评论区调整上限」。
- 列表也按上限加载（多取一条判断是否还有更多），超出部分仍在库里但不显示，响应里 `truncated.comments` / `truncated.annotations` 为 `true`，前端提示「仅显示前 N 条」。

**可见性规则**（服务端过滤，前端拿不到别人的批注）：

- `scope=author`：文档发布者（创建者）的批注，**所有可见该文档的人都能看到**高亮与批注内容。
- `scope=mine`：其他阅读者的批注，**只有本人可见**。
- 查询条件恒为 `user_id = 当前用户 OR user_id = 文档创建者`；删除批注仅限本人（平台管理员例外）。

**定位方式**：批注存 `quote`（选中文字）+ `prefix`/`suffix`（前后各 40 字）+ 渲染文本偏移。
渲染时优先按偏移命中，其次按「前后文 + 引用」搜索，最后直接搜引用；正文改动后仍未命中的批注会在批注列表里标记「原文已改动，未能在正文中定位」。

**限制**：评论 ≤ 8000 字，批注正文 ≤ 4000 字，被批注文本 ≤ 2000 字。评论为**两级结构**（评论 + 回复），删除顶层评论会连同其回复一起删除（回复上的批注随之级联删除）。

**管理权限**：

- 评论：作者本人可改/删；**平台管理员可改/删任意评论**（前端对管理员显示「删除（管理员）」，编辑仍需本人）。
- 批注：本人可改/删，**平台管理员可删**（编辑需本人，避免篡改他人原话）。
- 私人批注仍然**不可见**：列表只返回「发布者批注 + 当前用户自己的」，管理员看不到他人的私人批注，只能按 id 删除（用于处理投诉）。

**防刷**：同一用户 60 秒内最多发表 30 条评论/批注，超出返回 429「操作过于频繁，请稍后再试」（进程内存滑动窗口）。

### 9.1 操作审计

后端在 `/api` 上挂了审计中间件：凡写操作（`POST/PUT/PATCH/DELETE`）在响应结束时落库一条记录，字段为
`{ id, userId, userName, method, path, action, targetType, targetId, status, ip, detail, durationMs, createdAt }`。

- **记录时机**：响应 `finish` 之后写入，因此能拿到鉴权中间件解析出的用户与最终状态码（登录失败的尝试也会被记下）。
- **动作名**：按路由映射成中文可读动作（新建文档 / 更新文档 / 删除文档 / 发布到空间 / 收藏文档 / 调整文档权限 / 登录…）；未登记的新写接口统一记为「其他写操作」，不会漏审。
- **不入库**：浏览打点 `POST /api/pages/:id/view`、正文预取 `/api/pages/batch-content`、云草稿自动暂存、AI 问答 `/api/ai/*`、通知已读 `/api/notifications/*`。
- **脱敏**：请求体里字段名含 `secret/password/token/key/credential` 的值一律记为 `<已隐藏>`；其余字段只记标题、名称、空间 id、可见性等白名单值，正文等大字段只记字段名与类型。
- **容量**：最多保留最近 20000 条，超出后按时间淘汰最旧的（每 200 次写入检查一次）。

---

## 10. 健康检查

```
GET /api/health
→ { "ok": true, "service": "iwiki-api" }
```

---

## 11. API Token（开放 API）

供脚本 / AI 助手调用开放 API。用户在个人页「API Token」区块创建，Token 明文格式 `iwk_<48位hex>`，**仅创建时返回一次**，服务端只存 sha256 hash。

鉴权：任意接口的 `Authorization: Bearer` 值以 `iwk_` 开头时按 API Token 校验，命中后以 Token 所属用户身份执行（权限与本人一致），并记录 `last_used_at`。

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/tokens` | 创建，body `{ "name": "用途" }`，响应含明文 `token`（仅此一次） |
| GET | `/api/tokens` | 我的有效 Token 列表（id/name/createdAt/lastUsedAt，不含明文） |
| DELETE | `/api/tokens/:id` | 吊销（仅本人） |

每用户上限 10 个有效 Token；吊销后立即失效。

AI 助手使用指南（含 curl / PowerShell 示例、协作保存 409 冲突处理）：[`docs/skills/iwiki-api/SKILL.md`](./skills/iwiki-api/SKILL.md)

---

## 12. CodeWiki（代码仓库 Wiki）

粘贴 Git 地址后异步克隆、过滤资源文件；Agent **自行判断项目类型**，依次探索功能 / 技术架构 /（若有）HTTP API 入参出参，再经 Writer + Verifier 生成专业 Markdown，写入全局空间 `space-code-wiki`（`editorId` = 生成者）。删除登记时级联删除文档树。

依赖：已配置的 AI Chat Key。**默认模型 `deepseek-v4-flash`**（DeepSeek 可用时），也可在登记时传 `modelId`。源码拉取**不依赖本机 `git`**：GitHub 优先 ZIP；Gitee 用 `isomorphic-git` 浅克隆（网页 ZIP 有人机验证，不可用）。可选管理员配置平台 Gitee 账号做鉴权重试。

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/code-wiki` | 登记并入队，body `{ "repoUrl", "modelId?" }`；同仓已存在返回 `kind: "existing"`；失败任务自动重试 |
| GET | `/api/code-wiki/me` | 我的列表 + 配额 |
| GET | `/api/code-wiki/:id` | 任务详情（含 `progressDetail` 清单：功能/架构/API 是否探索完毕） |
| POST | `/api/code-wiki/:id/update` | 手动全量更新，body `{ "modelId?" }` |
| POST | `/api/code-wiki/:id/retry` | 失败重试，body `{ "modelId?" }` |
| DELETE | `/api/code-wiki/:id` | 删除登记并级联删 Wiki 树 |
| GET | `/api/code-wiki/quota-approvers` | 可选审批人（平台管理员） |
| GET | `/api/code-wiki/quota-requests/me` | 我的配额申请 |
| GET | `/api/code-wiki/quota-requests/pending` | 待审批配额申请（管理员） |
| POST | `/api/code-wiki/quota-requests` | 发起配额申请，body `{ "requestedQuota", "message?" }` |
| POST | `/api/code-wiki/quota-requests/:id/remind` | 向所选管理员发邮件，body `{ "approverIds?" }` |
| POST | `/api/code-wiki/quota-requests/:id/approve\|reject` | 管理员站内审批 |
| GET/PUT | `/api/admin/settings/code-wiki` | 管理员：默认配额 `defaultQuota`；GET 另含 `users`、`gitCredentials.gitee` |
| PUT/DELETE | `/api/admin/settings/code-wiki/git-credentials` | 管理员：保存/清除平台 Gitee 拉取账号，body `{ "username", "secret" }`（secret 可为私人令牌） |
| PUT | `/api/admin/settings/code-wiki/users/:userId` | 管理员：设置用户专属配额 `{ "quota": number }`；传 `null` 清除覆盖 |

配额申请邮件一键审批复用 `GET /api/permissions/email-action?token=`（token `kind=code_wiki_quota`）。

状态：`pending` → `cloning` / `analyzing` / `writing` / `indexing` → `ready`，或 `failed`；更新时为 `updating`。

任务持久化在表 `code_wiki_jobs`；API 重启后重新入队并从 `checkpoint.json` **断点续跑**。源码默认全量分批探索（`CODE_WIKI_MAX_FILES` / `CODE_WIKI_EXPLORE_BATCH` 可调）。

实现原理与流水线说明：[`docs/CodeWiki原理与实现.md`](./CodeWiki原理与实现.md)

---

## 修订记录

| 版本 | 日期 | 说明 |
|------|------|------|
| v3.3 | 2026-07-25 | CodeWiki 拉取不再依赖本机 git；git-credentials 管理接口 |
| v3.2 | 2026-07-23 | 新增 CodeWiki API |
| v3.1 | 2026-07-11 | 新增 API Token 与开放 API Skill 文档 |
| v3.0 | 2026-07-06 | sse-iwiki；新增 `/api/wiki/page` 三路合并 API |
| v2.0 | 2026-07-05 | edit-session 行级 ops（已废弃） |
| v1.0 | 2026-07-04 | 初版 MVP |

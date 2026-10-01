import { SEED_OAUTH, U } from './seed-config.js';

export const PAGE_CONTENT = {
  mdShowcase: `# Markdown 样式展示

本页演示 iWiki 支持的 Markdown 渲染能力。

## 无序列表

- 第一项：公开文档，所有人可见
- 第二项：支持 \`行内代码\` 与 **加粗**
- 第三项：嵌套概念
  - 子项 A
  - 子项 B

## 有序列表

1. OAuth 登录 SSE Market
2. 回调换取 access_token
3. 用 \`user_id\` 映射本地用户
4. 按 visibility 过滤文档

## 任务列表

- [x] 完成 OAuth 登录集成
- [x] SQLite 持久化存储
- [ ] 全文搜索增强
- [ ] 文档版本对比

## 引用

> 权限以 SSE Market 返回的 \`user_id\` 为准，映射为内部 \`users.oauth_id\`。
> 登录后 Bearer Token 使用内部 \`users.id\`（如 \`user-oauth-${SEED_OAUTH.admin}\`）。

## 表格

| 可见性 | 空间级 | 页面级 | 典型场景 |
|--------|--------|--------|----------|
| public | 所有人 | 所有人 | 快速开始、API 文档 |
| restricted | 白名单 | 白名单 + 审批 grant | 组内设计文档 |
| private | 白名单 | 白名单 | 学院内部规范 |

## 代码块

\`\`\`typescript
// OAuth 用户 upsert：按 oauth_id 查找，不存在则创建 user-oauth-{user_id}
const oauthId = String(profile.user_id);
const existing = db.prepare('SELECT id FROM users WHERE oauth_id = ?').get(oauthId);
\`\`\`

## Mermaid 流程图

\`\`\`mermaid
flowchart LR
  A[用户] -->|点击登录| B[SSE Market 授权]
  B -->|redirect| C["/oauth/callback?code=…"]
  C --> D[iwiki-api 换 token]
  D --> E[获取 userinfo]
  E --> F["upsert users.oauth_id = user_id"]
  F --> G[返回 Bearer user-oauth-xxx]
  G --> H[按权限加载文档]
\`\`\`

## Mermaid 时序图

\`\`\`mermaid
sequenceDiagram
  participant U as 浏览器
  participant W as iwiki-web
  participant A as iwiki-api
  participant S as SSE Market
  U->>W: /login
  W->>A: GET /oauth/login-url
  A-->>W: authorizeUrl
  W->>S: 跳转授权
  S-->>W: callback?code&state
  W->>A: POST /oauth/token
  A->>S: connect/token
  S-->>A: access_token
  W->>A: POST /oauth/userinfo
  A->>S: connect/userinfo
  S-->>A: user_id, name, identity
  A-->>W: token + user
\`\`\`

---

更多权限说明见 **OAuth 权限演示** 页面。`,

  oauthPermissions: `# OAuth 权限演示指南

本文档说明 iWiki 权限模型与 SSE Market \`user_id\` 的对应关系。

## 种子管理员

| 账号 | OAuth user_id | 内部 ID | 角色 | 能力 |
|------|---------------|---------|------|------|
| 管理员 | ${SEED_OAUTH.admin} | ${U.admin} | 管理员 | 查看/编辑全部文档、审批访问申请 |

> 在 \`.env\` 中可通过 \`SEED_OAUTH_ADMIN\` 覆盖，使其与你的 SSE Market 账号一致。
> OAuth 返回 \`identity=admin\` 的用户也会自动提升为管理员。

## 其他 OAuth 用户

首次登录时自动创建为「编辑者」，**不在白名单**则：
- 可阅读 **public** 空间/页面
- 在可见空间内看到 **restricted** 页的 🔒 入口，可申请访问
- **不可见** private/restricted 空间（未授权时）

## 权限场景一览

### 1. 公开空间 + 公开页面
- 空间：**2024 软工实训**（public）
- 页面：本页、Markdown 样式展示、系统架构
- **任意登录用户**可见

### 2. 受限空间（restricted）
- 空间：**A 组 · 用户服务**（restricted）
- 白名单：仅管理员
- 其他 OAuth 用户**看不到**该空间

### 3. 公开空间 + 受限页面 + 访问申请
- 页面：**机密接口设计**（restricted，白名单：管理员）
- 非白名单用户可点击「申请访问」，由页面编辑者或管理员审批

### 4. 私密空间 + 私密页面
- 空间：**学院规范**（private，仅管理员）
- 页面：**内部管理规范**（private）
- 其他用户不可见

## Mermaid：权限判定

\`\`\`mermaid
flowchart TD
  Start([请求页面]) --> Space{空间可见?}
  Space -->|否| Deny[403 不可见]
  Space -->|是| PageVis{页面 visibility}
  PageVis -->|public| Allow[允许阅读]
  PageVis -->|private| WL{在白名单?}
  PageVis -->|restricted| WL2{白名单或 grant?}
  WL -->|是| Allow
  WL -->|否| Deny
  WL2 -->|是| Allow
  WL2 -->|否| Req[可申请访问]
\`\`\``,

  architecture: `# 系统架构设计

## 概述

SoftLab iWiki 采用**前后端分离 + SQLite 持久化**架构。

## 技术栈

| 层级 | 技术 |
|------|------|
| 前端 | Vue 3 + Pinia + @sse/ui |
| 后端 | Express + better-sqlite3 |
| 认证 | SSE Market OAuth 2.0 |

## 组件关系

\`\`\`mermaid
flowchart TB
  subgraph Client
    WEB[iwiki-web :5173]
  end
  subgraph Server
    API[iwiki-api :3001]
    DB[(SQLite iwiki.db)]
  end
  subgraph External
    SSE[SSE Market OAuth]
  end
  WEB -->|/api proxy| API
  API --> DB
  API --> SSE
\`\`\`

## 数据模型

- \`users.oauth_id\` ← SSE Market \`user_id\`
- \`spaces.visibility\` + \`space_allowed_users\`
- \`pages.visibility\` + \`page_allowed_users\` + \`access_grants\`

> 子页面：[API 说明](./api-doc)`,

  apiDoc: `# API 说明

## 认证

\`\`\`http
GET /api/auth/me
Authorization: Bearer {users.id}
\`\`\`

## Bootstrap

\`\`\`http
GET /api/bootstrap
Authorization: Bearer user-oauth-${SEED_OAUTH.admin}
\`\`\`

返回当前用户可见的空间与页面树（已做权限过滤）。

## 页面

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /api/pages?spaceId= | 列表（权限过滤） |
| GET | /api/pages/:id | 详情 |
| POST | /api/pages | 创建 |
| PUT | /api/pages/:id | 更新 |

## 权限

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | /api/permissions/:pageId/access-requests | 申请访问 |
| POST | /api/permissions/access-requests/:id/approve | 审批（编辑者/管理员） |`,

  groupADesign: `# A 组设计文档

> **restricted 空间 + restricted 页面**：仅空间白名单（管理员）可见。

## 模块职责

1. 用户注册与登录对接 OAuth
2. 权限中间件校验 Bearer token
3. 文档 CRUD 与 visibility 过滤

## 接口清单

- [x] POST /api/auth/oauth/token
- [x] POST /api/auth/oauth/userinfo
- [ ] WebSocket 实时协作

\`\`\`mermaid
flowchart LR
  Client --> Gateway
  Gateway --> Auth
  Gateway --> Wiki
  Wiki --> SQLite
\`\`\``,

  groupAApi: `# A 组 API 草案

本页在 **restricted 空间**内，visibility 为 **public**。

即使页面本身是 public，**看不到空间的用户仍然无法访问**（空间权限优先）。

## 端点

\`\`\`json
{
  "user_id": "${SEED_OAUTH.admin}",
  "scope": "read_basic"
}
\`\`\``,

  deployGuide: `# Deploy 部署指南

## 步骤

1. 在 Gitee 绑定 OAuth
2. 创建 Deploy 项目
3. 选择分支触发流水线
4. 获取预览域名

## 注意事项

- 生产环境请配置 HTTPS
- OAuth redirect_uri 需与控制台一致

\`\`\`bash
npm run dev:iwiki-api
npm run dev:iwiki
\`\`\``,

  internalPolicy: `# 内部管理规范

> **private 空间 + private 页面**：仅管理员可见（${U.admin}）。

## 保密要求

- 不得外传学院内部流程文档
- 离职时回收 iWiki 访问权限

## 审批流程

1. 提交申请
2. 空间管理员审批
3. 记录 audit log`,

  secretApi: `# 机密接口设计

> **restricted 页面**（白名单：管理员）

## 敏感接口

\`\`\`
POST /internal/v1/audit/export
\`\`\`

## 申请访问

- 非白名单 OAuth 用户登录后可点击「申请访问」
- 管理员或页面编辑者可审批

\`\`\`mermaid
stateDiagram-v2
  [*] --> pending: 用户申请
  pending --> approved: 编辑者/管理员批准
  pending --> rejected: 拒绝
  approved --> [*]: 写入 access_grants
\`\`\``,

  opsRestricted: `# 运维手册（受限版）

> **restricted 页面**（白名单：管理员）。其他用户需申请访问或通过 grant 获批。

## 巡检清单

- [x] API 健康检查 \`/api/health\`
- [x] SQLite WAL 模式
- [ ] 日志轮转

## 联系人

| 角色 | 用户 |
|------|------|
| 管理员 | oauth:${SEED_OAUTH.admin} |`,

  quickStart: `# 快速开始

欢迎使用 **SoftLab iWiki**！

## 第一步：OAuth 登录

使用 SSE Market 账号登录，系统自动将 \`user_id\` 映射为本地用户。

## 第二步：浏览空间

- **2024 软工实训** — 公开文档
- **A 组 · 用户服务** — 受限（需白名单）
- **基建平台手册** — 公开
- **学院规范** — 私密

## 推荐阅读

1. [Markdown 样式展示](./md-showcase)
2. [OAuth 权限演示指南](./oauth-permissions)
3. [系统架构设计](./architecture)`,
};

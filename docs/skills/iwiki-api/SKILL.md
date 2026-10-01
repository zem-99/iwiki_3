---
name: iwiki-api
description: 使用 iWiki 开放 API 管理 wiki 文档。当用户提供 iWiki API Token（iwk_ 开头）并要求列出空间/文档、读取文档、创建（上传）文档、更新文档、搜索文档或申请文档权限时使用本 skill。
---

# iWiki 开放 API

iWiki 是软工学院的知识库平台。用户在个人页（Profile → API Token）创建 Token 后，AI 助手或脚本可凭 Token 调用全部开放 API，权限与该用户本人一致。

## 基本信息

- **Base URL**：
  - 生产：`https://ssemarket.cn/iwiki-api`
  - 本地开发：`http://localhost:3001`
- **鉴权**：所有请求带请求头 `Authorization: Bearer <token>`，Token 形如 `iwk_<48位hex>`。
- **格式**：请求/响应均为 JSON，`Content-Type: application/json`。
- 下文示例统一用环境变量表示：`$BASE`（Base URL）、`$TOKEN`（用户提供的 Token）。**不要把 Token 写进代码或提交到仓库。**
- **本地记录**：若用户未当场粘贴 Token，可读仓库内 `iwiki/.env.local`（已被 `*.local` ignore）中的 `IWIKI_TOKEN` / `IWIKI_BASE` / `IWIKI_SPACE_ID`；用完勿在回复中回显完整 Token。

连通性自检：

```bash
curl -s "$BASE/health"
# → { "ok": true, "service": "iwiki-api" }
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/auth/me"
# → { "user": { "id": "...", "name": "...", ... } }
```

PowerShell：

```powershell
$Headers = @{ Authorization = "Bearer $env:IWIKI_TOKEN" }
Invoke-RestMethod -Uri "$Base/auth/me" -Headers $Headers
```

## 核心概念

- **空间（space）**：文档的容器，有 `id`、`name`、`visibility`（public/private）。
- **文档（page）**：属于某空间，字段含 `id`、`spaceId`、`title`、`content`（**Markdown 纯文本**）、`editorMode`（`markdown` | `rich`）、`visibility`、`parentId`（可构成树）、`latestRevNo`（协作版本号）。
- **编辑模式**：
  - `markdown`：源码双栏（Skill/API 带正文创建时默认）
  - `rich`：富文本所见即所得（网页空文档创建默认）
- **权限**：public 文档所有人可见；private 文档仅创建者、被授权用户可见。无权限时可调「申请权限」接口，由文档创建者审批。

## 正文格式注意（重要）

`content` 必须是 **真正的 Markdown 字符串**（JSON 里用 `\n` 表示换行即可，服务端会解析成真换行）：

- **不要**把整篇再包一层 ` ```markdown ... ``` `
- **不要**把字面量写成双反斜杠 `\\n`（会导致阅读页像纯文本，编辑保存一次才「恢复」）
- **不要**提交 HTML；标题用 `#`～`######`，流程图用：

````markdown
```mermaid
flowchart TD
  A[开始] --> B[结束]
```
````

服务端创建/更新时会自动规范化 BOM、字面 `\\n`、外包围栏。

## 操作指南

### 1. 列出空间与文档

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/spaces"
# → { "spaces": [ { "id": "space-xxx", "name": "...", ... } ] }

curl -s -H "Authorization: Bearer $TOKEN" "$BASE/pages"
# → { "pages": [ { "id": "page-xxx", "spaceId": "...", "title": "...", "content": "...", ... } ] }
```

`/pages` 返回当前用户可见的全部文档（含正文），如需按空间过滤可在客户端按 `spaceId` 筛。

### 2. 读取单篇文档

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/pages/page-xxx"
```

响应：`{ "page": { ... , "content": "Markdown 正文" }, "space": { ... } }`。
403 时响应含 `{ "error": "无权查看" }`，可走「申请权限」流程（见第 6 节）。

### 3. 创建文档（上传）

Skill / API 上传时 **默认 `editorMode=markdown`**（只要带了非空 `content`，或显式传 `editorMode`）。

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"spaceId":"space-xxx","title":"部署指南","content":"# 部署指南\n\n正文...","visibility":"public","editorMode":"markdown"}' \
  "$BASE/pages"
# → 201 { "page": { "id": "page-yyy", "editorMode": "markdown", ... } }
```

PowerShell（注意用 `` `n `` 真换行，不要写成字符串 `"\\n"`）：

```powershell
$Body = @{
  spaceId = "space-xxx"
  title = "部署指南"
  content = "# 部署指南`n`n正文...`n`n#### 小节`n`n```mermaid`nflowchart TD`n  A --> B`n```"
  editorMode = "markdown"
  visibility = "public"
} | ConvertTo-Json
Invoke-RestMethod -Uri "$Base/pages" -Method Post -Headers $Headers -ContentType "application/json; charset=utf-8" -Body $Body
```

可选字段：`parentId`（挂到某文档下）、`visibility`（`public`/`private`，private 时可带 `allowedUserIds`）、`editorMode`（`markdown`/`rich`）。

### 4. 更新文档（推荐：协作保存流程）

更新采用乐观并发控制，**必须先拿 baseRevNo 再保存**：

**第一步**，获取编辑信息（同时会尝试拿 5 分钟编辑锁）：

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/wiki/page/page-xxx"
# → { "code": 0, "data": { "title": "...", "baseRevNo": 15, "content": "当前正文", "lock": {...} } }
```

**第二步**，基于该 `baseRevNo` 提交新正文：

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"baseRevNo":15,"draftContent":"# 新正文...","title":"可选新标题"}' \
  "$BASE/wiki/page/page-xxx/save"
```

- 成功（200）：`{ "code": 0, "msg": "保存成功", "newRevNo": 16, "page": {...} }`
- 无冲突的并发修改会被服务端自动三路合并后保存成功。
- **冲突（HTTP 409）**：

```json
{
  "code": 409,
  "msg": "多人并发修改，请处理冲突后重新提交",
  "data": {
    "mergedDraft": "含 <<<<<<< ======= >>>>>>> 标记的合并稿",
    "conflictList": [ { "startLine": 3, "endLine": 7, "oursContent": ["..."], "theirsContent": ["..."] } ]
  }
}
```

处理 409：人工/AI 依据 `mergedDraft` 整理出**无冲突标记**的最终正文，然后调用：

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"finalContent":"整理后的纯净正文"}' \
  "$BASE/wiki/page/page-xxx/resolve-conflict"
```

PowerShell 保存示例（含 409 处理）：

```powershell
$info = Invoke-RestMethod -Uri "$Base/wiki/page/page-xxx" -Headers $Headers
$Body = @{ baseRevNo = $info.data.baseRevNo; draftContent = "# 新正文..." } | ConvertTo-Json
try {
  Invoke-RestMethod -Uri "$Base/wiki/page/page-xxx/save" -Method Post -Headers $Headers -ContentType "application/json; charset=utf-8" -Body $Body
} catch {
  if ($_.Exception.Response.StatusCode -eq 409) { <# 读取响应 data.mergedDraft，整理后调 resolve-conflict #> }
}
```

> 也存在 `PUT /pages/:id`（直接整体覆盖正式版，body `{ title?, content?, visibility?, allowedUserIds? }`），无版本冲突保护，仅建议在确认无人并发编辑时使用。

### 5. 搜索文档

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/pages/search?q=%E9%83%A8%E7%BD%B2"
# → { "pages": [ ... ] }   （标题+正文包含匹配，只搜可见文档）
```

### 6. 申请权限

读取或编辑遇 403 时，可代用户提交权限申请（type：`view` 查看 / `edit` 编辑）：

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"type":"view","message":"需要阅读此文档完成任务"}' \
  "$BASE/permissions/page-xxx/access-requests"
# → { "request": { "id": "...", "status": "pending", ... } }
```

审批由文档创建者在网页端或邮件中完成；可用 `GET /permissions/me/access-requests` 查询自己的申请状态。

### 7. 删除文档

```bash
curl -s -X DELETE -H "Authorization: Bearer $TOKEN" "$BASE/pages/page-xxx"
```

仅文档创建者可删；子文档会一并删除，**执行前需向用户确认**。

## Token 管理接口

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/tokens` | 创建，body `{ "name": "用途" }`，明文 token 只在响应中出现一次 |
| GET | `/tokens` | 我的有效 Token 列表（不含明文） |
| DELETE | `/tokens/:id` | 吊销 |

每用户最多 10 个有效 Token。

## 错误码

| HTTP | 含义 | 处理建议 |
|------|------|----------|
| 400 | 参数错误 | 检查 body 必填字段（如 spaceId/title、baseRevNo/draftContent） |
| 401 | Token 无效或已吊销 | 提示用户重新创建 Token |
| 403 | 无权限 | 走申请权限流程或换有权限的账号 |
| 404 | 资源不存在 | 核对 pageId/spaceId |
| 409 | 协作保存冲突 | 按第 4 节整理 mergedDraft 后调 resolve-conflict |

错误响应体为 `{ "error": "说明" }` 或（协作接口）`{ "code": 4xx, "msg": "说明" }`。

## 注意事项

1. **更新文档前必须先 `GET /wiki/page/:pageId` 拿最新 `baseRevNo` 和 `content`**，基于最新内容修改，避免覆盖他人改动。
2. 正文为 Markdown 纯文本；请求体 JSON 中换行写 `\n`。
3. Token 等同用户身份，仅保存在环境变量或本地配置，不要打印到日志、写进代码或提交仓库。
4. 创建文档需要目标空间的创建权限（公共空间所有人可建；他人私有空间不可）。
5. 请求体大小上限 2MB，超大文档建议拆分为多篇（可用 `parentId` 组织成树）。

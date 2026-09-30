title: 模块开放 API 接口文档

# 集市开发者平台 · 模块开放 API 接口文档

> 面向读者：**集市模块开发者**（模块后端调用本平台公共 API）。
> Base URL：`https://developer.ssemarket.cn` · 版本：2026-09-02 · 同文发布于学院 iWiki「开发者平台系统api文档」（space-HbG-j5_3 / page-4U7-CCP3）。

---

## 1. 快速开始

模块后端调用本平台 API 只需三步：

1. **注册模块**：在开发者平台（`https://developer.ssemarket.cn`）登录 → 「模块注册」登记模块。注册即自动生成 **SM2 密钥对**，**私钥只在注册成功弹窗出现一次**，请立即保存到模块服务端（平台数据库只存公钥，丢失只能重置）。
2. **申请 API 权限**：在「API 广场」对需要的 API 分组提交申请，平台管理员审批后生效（§5）。
3. **带签名调用**：每次请求携带 `x-model-Authorization` + `x-model-query-time` 两个请求头（§4），调用 `https://developer.ssemarket.cn/api/open/*`（§6）。

---

## 2. 通用约定

### 2.1 Base URL

| 环境 | Base URL |
|------|----------|
| 生产 | `https://developer.ssemarket.cn` |
| 本地联调 | `http://localhost:8080`（平台侧开发环境） |

### 2.2 响应包裹（Envelope）

所有接口统一返回：

```json
{ "code": 0, "message": "ok", "data": { ... } }
```

- `code = 0` 成功；非 0 与 HTTP 状态码一致。
- 失败时 `data` 缺省，`message` 为中文错误说明。

### 2.3 状态码

| 状态码 | 语义 |
|--------|------|
| 400 | 参数无效（如缺 `oauthId`、缺 `oaid`） |
| 401 | 模块鉴权失败：签名头缺失 / 时间戳或调用时间超差 / SM2 验签失败 / nonce 重放 / 模块不存在或已停用 |
| 403 | 模块未获该 API 授权（`message` 注明所需 scope，见 §5.3） |
| 404 | 资源不存在（如 oaid 无对应单） |
| 409 | oaid 重复提交（幂等返回已有单状态） |

### 2.4 分页约定

列表接口：请求 `page`（默认 1）、`page_size`（默认 20，最大 100）；响应 `data` 为 `{ page, pageSize, total, items }`。

---

## 3. 模块身份与密钥（私钥即焚）

- 模块在开发者平台注册后持有唯一 **slug**（全局标识，签名时使用）。
- 平台在**注册/重置密钥**时生成 SM2 密钥对：公钥（`04` + 128 位 hex，非压缩 130 字符）落库用于验签；**私钥（64 位 hex）只在响应中出现一次**，平台不保存、不可再查。
- 私钥务必保存在模块服务端环境变量/密管系统，不要写进前端代码或仓库；**丢失只能「重置密钥」**，重置后旧私钥立即失效。
- 模块状态为 `disabled` 或未启用时，所有调用返回 401。

---

## 4. 签名协议（SM2）

### 4.1 请求头

每次请求携带 2 个头：

| Header | 说明 |
|--------|------|
| `x-model-Authorization` | `base64url(slug).base64url(ts).base64url(nonce).base64url(sign)` 四段，点号分隔 |
| `x-model-query-time` | 本次调用的毫秒时间戳，**必须与签名串第 4 段一致**（±60 秒窗口） |

四段含义：

| 段 | 说明 |
|----|------|
| `slug` | 模块 slug（明文；完整性由签名保护，不可伪造/篡改） |
| `ts` | 当前毫秒时间戳（与服务端偏差 ≤ ±5 分钟） |
| `nonce` | 随机串（5 分钟窗口内不得重复，重复判定为重放） |
| `sign` | SM2 签名（hex，raw `r‖s`，128 字符），hex 文本按 UTF-8 base64url |

### 4.2 签名串

四行拼接（`\n` 为换行符）：

```
{slug}\n{ts}\n{nonce}\n{queryTime}
```

算法：**SM2withSM3**（SM2 签名，内部 SM3 摘要 + ZA 杂凑），raw 输出（非 DER）。

### 4.3 Node.js 签名示例

```js
const { sm2 } = require('sm-crypto')

function buildHeaders(slug, privateKey) {
  const ts = String(Date.now())
  const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36)
  const queryTime = String(Date.now())
  const payload = `${slug}\n${ts}\n${nonce}\n${queryTime}`
  const sign = sm2.doSignature(payload, privateKey, { hash: true, der: false })
  const b64u = (s) => Buffer.from(s, 'utf8').toString('base64url')
  return {
    'x-model-Authorization': `${b64u(slug)}.${b64u(ts)}.${b64u(nonce)}.${b64u(sign)}`,
    'x-model-query-time': queryTime,
  }
}
```

> 联调技巧：开发者平台「模块管理 → 联调测试台」可在浏览器里输入私钥实时签名并请求（私钥仅本地内存，不上传），通过即证明鉴权链路正常。

### 4.4 验签失败的处理

| 现象 | 原因 | 处理 |
|------|------|------|
| 401 `缺少 x-model-Authorization` | 没带头 | 检查头拼写 |
| 401 `缺少 x-model-query-time` | 没带调用时间头 | 每次请求实时取毫秒时间戳 |
| 401 `格式无效（应为 slug.ts.nonce.sign 四段）` | 拼接错误 | 检查 base64url 段数与点号 |
| 401 `模块不存在或已停用` | slug 错误 / 模块被停用 | 核对 slug；联系管理员确认状态 |
| 401 `时间戳超出允许偏差` | 本机时钟漂移 | 使用 NTP 校时；时间戳用毫秒 |
| 401 `调用时间偏差过大（±60 秒）` | queryTime 过期/超前 | 发请求前实时取 `Date.now()` |
| 401 `调用时间与签名时间戳不一致` | queryTime 不是签名用的那个值 | 两个头的值必须同一次生成 |
| 401 `nonce 已使用，疑似重放` | 同一 token 复用 | 每次请求重新生成（ts/nonce/queryTime 全新） |
| 401 `SM2 验签失败` | 私钥不匹配 / 签名串漏 queryTime 段 / 参数错 | 确认私钥与模块对应；签名串严格按 §4.2；`hash: true, der: false` |

---

## 5. API 分组与授权

### 5.1 分组一览

| 组 key | 名称 | 说明 | 默认授予 |
|--------|------|------|----------|
| `self` | 本模块信息 | 查询自身注册信息与授权 | ✅ 注册即有，免申请 |
| `directory` | 模块目录 | 查询集市已注册模块的公开信息 | 需申请 |
| `developers` | 开发者名录 | 查询开发者名单、判断开发者身份 | 需申请 |
| `entries` | 平台站点 | 查询开发者中心对外展示的平台站点 | 需申请 |
| `docs` | 文档 | 查询平台文档外链配置 | 需申请 |
| `oa` | OA 审批 | 提交 OA 审批单、查询审批结果 | 需申请 |
| `reqs` | 需求查询 | 按负责人查询某用户在做哪些需求 | 需申请 |

### 5.2 scope 粒度

授权粒度两种：

- **整组**：存组 key（如 `directory`），命中该组全部端点
- **单点**：存 `group.action`（如 `directory.getModule`），只命中一个端点

此外，其他模块登记的「对外 API」权限码（`模块名.动作` 风格）也在 API 广场申请/授权体系内。

### 5.3 授权流程

1. 模块 owner 在「API 广场」对目标分组提交申请（附理由）。
2. 平台管理员审批通过 → 写入授权，立即生效。
3. 未授权调用返回 403，`message` 形如 `模块未被授权调用：directory.getModule`，据此可判断需申请哪个 scope。

---

## 6. 端点明细

### 6.1 GET /api/open/me — 本模块信息

scope：`self.profile`（注册即有）。Query：无。

返回模块自身注册信息与已被授予的全部 scope（可用于运行时自检授权状态）：

```json
{
  "code": 0, "message": "ok",
  "data": {
    "id": 1,
    "slug": "my-service",
    "name": "我的服务",
    "status": "active",
    "requiredPermission": "",
    "apiGroups": [
      {
        "key": "self",
        "name": "本模块信息",
        "description": "…",
        "actions": [{ "scope": "self.profile", "method": "GET", "path": "/api/open/me", "name": "我的模块信息与权限" }]
      }
    ],
    "grants": ["self", "directory"],
    "publicKey": "04ab12…（130 位 hex）",
    "lastCallAt": "2026-09-01T12:00:00.000Z",
    "updatedAt": "2026-08-29T00:00:00.000Z"
  }
}
```

`lastCallAt` 为平台记录的该模块最近一次成功鉴权调用时间（审计用途）。

### 6.2 GET /api/open/modules — 模块目录列表

scope：`directory.listModules`。Query：`q`（按名称/slug/用途过滤，可选）、`page`、`page_size`。

返回**已发布（active）模块**的公开信息：

```json
{
  "code": 0, "message": "ok",
  "data": {
    "page": 1, "pageSize": 20, "total": 2,
    "items": [
      {
        "id": 1, "slug": "my-service", "name": "我的服务", "purpose": "用途说明",
        "expectedUrl": "https://…", "docsUrl": "", "healthUrl": "",
        "ownerOauthId": "327", "contact": "", "extra": {},
        "status": "active", "sortOrder": 10,
        "requiredPermission": "", "updatedAt": "2026-08-29T00:00:00.000Z"
      }
    ]
  }
}
```

> 字段说明：`requiredPermission` 为该模块在开发者平台上对**用户**可见性所需的权限 code（与模块间调用无关，仅供展示参考）；`extra` 为注册时的自由扩展 JSON。

### 6.3 GET /api/open/modules/:slug — 模块详情

scope：`directory.getModule`。Query：无。

data：同 §6.2 单个元素。**404**：slug 不存在或模块未发布。

### 6.4 GET /api/open/developers — 开发者名单

scope：`developers.list`。Query：`q`（按实名/花名/oauthId 过滤，可选）、`page`、`page_size`。

```json
{
  "code": 0, "message": "ok",
  "data": {
    "page": 1, "pageSize": 20, "total": 1,
    "items": [
      { "id": 1, "oauthId": "327", "name": "张三", "nickname": "", "displayName": "张三", "isAdmin": true, "isDeveloper": true }
    ]
  }
}
```

### 6.5 GET /api/open/developers/check — 开发者身份判断

scope：`developers.check`。Query：`oauthId`（**必填**，集市 user_id）。

模块最常用接口：判断某个集市用户是否为开发者。

```json
{
  "code": 0, "message": "ok",
  "data": {
    "found": true,
    "isDeveloper": true,
    "isAdmin": false,
    "userId": 1,
    "oauthId": "10086",
    "name": "李四",
    "nickname": "老李",
    "displayName": "老李"
  }
}
```

未注册用户返回 `found: false`（此时 `isDeveloper: false`、`userId/oauthId` 回传入值，name 等字段缺省）。**400**：缺 `oauthId`。

### 6.5.1 POST /api/open/developers/set — 设置开发者标记

scope：`developers.setDeveloper`（**写操作**，管理员审批模块申请时请确认用途）。

把某集市用户（按 oauthId，或平台 userId）设为开发者；传 `on: false` 取消标记。用户此前从未登录过平台时，可按 oauthId 预建占位用户（首次 OAuth 登录后资料自动补全），等价于管理台「添加开发者」。

请求体（JSON）：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| oauthId | string | 与 userId 二选一 | 集市 user_id |
| userId | number | 与 oauthId 二选一 | 平台用户 ID |
| on | boolean | 否 | 默认 `true` 设为开发者；`false` 取消标记 |
| name | string | 否 | 预建占位用户的显示名（仅用户不存在时生效） |
| email | string | 否 | 预建占位用户的邮箱（仅用户不存在时生效） |
| adminNote | string | 否 | 备注（管理端可见，建议写明调用方与用途） |

```json
{
  "code": 0, "message": "ok",
  "data": {
    "userId": 1, "oauthId": "10086", "name": "李四", "nickname": "老李", "displayName": "老李",
    "isDeveloper": true, "isAdmin": false, "subject": "已设为开发者"
  }
}
```

**400**：oauthId/userId 均未提供。**404**：用户不存在且未提供 oauthId（无法预建）。**403**：模块未被授权 `developers.setDeveloper`。

### 6.6 GET /api/open/entries — 平台站点列表

scope：`entries.list`。Query：无。

返回开发者中心对外展示的全部启用站点：

```json
{
  "code": 0, "message": "ok",
  "data": [
    {
      "id": 1, "slug": "db-admin", "title": "数据库管理", "description": "…",
      "url": "https://db.ssemarket.cn/", "internalRoute": "", "category": "基础设施",
      "icon": "🗄️", "openInNewTab": true, "sortOrder": 10,
      "requiredPermission": "", "updatedAt": "2026-08-29T00:00:00.000Z"
    }
  ]
}
```

### 6.7 GET /api/open/docs — 文档链接

scope：`docs.get`。Query：无。

```json
{
  "code": 0, "message": "ok",
  "data": { "title": "开发者文档", "url": "https://ssemarket.cn/iwiki/…", "updatedAt": "2026-08-29T00:00:00.000Z" }
}
```

### 6.8 POST /api/open/oa/submit — 提交 OA 审批单

scope：`oa.submit`。Body（JSON）：

| 字段 | 必填 | 说明 |
|------|------|------|
| `oaid` | ✅ | 模块内唯一业务键（模块 slug + oaid 联合唯一），字符串或数字，≤128 字符 |
| `title` | ✅ | 审批单标题 |
| `content` | — | 审批说明（选填） |
| `extra` | — | 任意 JSON 对象，原样保存原样返回 |

```json
{
  "oaid": "order-2026-0001",
  "title": "上线审批：订单服务 v1.2",
  "content": "变更内容与风险说明",
  "extra": { "version": "1.2" }
}
```

响应 `data`：完整审批单（`oaid`、`moduleSlug`、`status`、`currentNode`、`timeline`、`submitAt` 等）。`status` 取 `pending` / `approved` / `rejected`。

- 重复提交同一 `oaid` → **409**，`data` 带已有单当前状态（幂等，可用于查询）。
- 审批流转在平台内完成（平台管理员在侧边栏「OA 审批」处理），模块只需轮询 §6.9。

### 6.9 GET /api/open/oa/query — 查询 OA 审批结果

scope：`oa.query`。Query：`oaid`（**必填**）。

```json
{
  "code": 0, "message": "ok",
  "data": {
    "oaid": "order-2026-0001",
    "moduleSlug": "order-service",
    "moduleName": "订单服务",
    "title": "上线审批：订单服务 v1.2",
    "content": "…",
    "extra": { "version": "1.2" },
    "status": "approved",
    "currentNode": "admin",
    "timeline": [
      { "action": "submit", "viaModule": "order-service", "note": "经模块 API 提交", "at": "…" },
      { "action": "approve", "by": { "id": 1, "name": "管理员" }, "note": "同意", "at": "…" }
    ],
    "submitAt": "2026-09-01T01:00:00.000Z",
    "updatedAt": "…",
    "finishedAt": "2026-09-01T02:00:00.000Z"
  }
}
```

**404**：该模块下无此 `oaid` 的审批单。

### 6.10 GET /api/open/users/:userId/reqs — 按负责人查询用户的需求

scope：`reqs.userReqs`。`userId` 为**目标平台用户 ID**（平台内部 id，可通过 `/api/open/developers/check` 或开发者名单拿到）。

Query：

| 参数 | 必填 | 说明 |
|------|------|------|
| `userId` | ✅ | 目标平台用户 ID（路径参数，替换 `:userId`） |
| `page` | — | 页码，默认 1 |
| `page_size` | — | 每页条数，默认 20，最大 100 |
| `stage` | — | 按阶段过滤（`req_review`/`biz_modeling`/`dev_impl`/`test_verify`/`deploy_release`） |
| `completed` | — | `completed=1` 包含「已完成（deploy_release）」的需求；默认「在做哪些需求」不含已完成 |
| `archived` | — | `true`=只看已归档；`all`=包含归档；默认只看进行中（不含归档） |

返回该用户作为**负责人**的需求（含子需求），默认排除「已完成」与「已归档」：

```json
{
  "code": 0, "message": "ok",
  "data": {
    "page": 1, "pageSize": 20, "total": 1,
    "user": { "userId": 3, "oauthId": "10086", "name": "李四", "nickname": "老李", "displayName": "老李" },
    "items": [
      {
        "id": 5, "title": "优化首页加载", "description": "…", "bizId": 1, "bizName": "门户业务",
        "stage": "dev_impl", "stageLabel": "开发实现", "priority": "P1",
        "dueDate": "2026-09-15", "archived": false,
        "ownerUserId": 3, "createdBy": 2,
        "createdAt": "2026-09-01T00:00:00.000Z", "updatedAt": "2026-09-08T00:00:00.000Z"
      }
    ]
  }
}
```

> 说明：`stageLabel` 为阶段中文名；`archived` 为是否已归档。默认（不传 `stage`/`completed`/`archived`）只返回「进行中且未归档」的需求。
> **404**：`userId` 对应用户不存在。**400**：`userId` 无效。

### 6.11 任意 /api/open/invoke/:apiId — 调用其他模块的对外 API

scope：目标登记 API 的权限码（API 广场可查）。

- `apiId`：API 广场里该条对外 API 的 id。
- 方法、query string、JSON body 均原样透传给目标模块；平台代验目标授权并重签认证头。
- 目标 30s 超时返回 **504**；目标不可达返回 **502**。

### 6.12 参数说明（登记契约）与参数获取

**所有可调用的 API（系统 API + 模块登记 API）都有参数说明**，供调用前对接：

- API 广场每条 API 可展开「参数(N)」表：参数名 / 位置（query/body/header/path）/ 类型 / 必填 / 说明。
- 程序化获取：`GET /api/module-api/catalog` 返回的内置 action 带 `params` 字段；`GET /api/module-apis`
  返回的登记 API 每条带 `params` 数组。
- 平台内置系统 API 的参数定义见 §6 各端点说明；模块登记 API 以登记时填写的参数契约为准。

---

## 7. 端点与 scope 速查表

| 端点 | 方法 | 所需 scope | 说明 |
|------|------|-----------|------|
| /api/open/me | GET | `self.profile` | 本模块信息与授权（免申请） |
| /api/open/modules | GET | `directory.listModules` | 模块目录分页 |
| /api/open/modules/:slug | GET | `directory.getModule` | 模块详情 |
| /api/open/developers | GET | `developers.list` | 开发者名单分页 |
| /api/open/developers/check | GET | `developers.check` | 判断是否开发者 |
| /api/open/developers/set | POST | `developers.setDeveloper` | 设置/取消开发者标记 |
| /api/open/entries | GET | `entries.list` | 平台站点列表 |
| /api/open/docs | GET | `docs.get` | 文档外链 |
| /api/open/oa/submit | POST | `oa.submit` | 提交 OA 审批单 |
| /api/open/oa/query | GET | `oa.query` | 按 oaid 查询审批结果 |
| /api/open/users/:userId/reqs | GET | `reqs.userReqs` | 按负责人查询某用户在做哪些需求 |
| /api/open/invoke/:apiId | 任意 | 登记 API 的 scope | 平台代理调用其他模块 |

> 除 oa/submit、developers/set 外全部为 `GET`；鉴权仅靠 §4 两个签名请求头，**不使用 JWT**。

---

## 8. 错误码速查

| code | 场景 |
|------|------|
| 400 | 参数缺失/格式错误（如 `oauthId`、`oaid` 未传） |
| 401 | 签名头缺失、SM2 验签失败、时间戳超差（±5 分钟）、调用时间超差（±60 秒）、nonce 重放、模块不存在/停用 |
| 403 | 模块未被授予所需 scope（message 注明，按 §5.3 申请） |
| 404 | 资源不存在（模块 slug 未发布、oaid 无对应单） |
| 409 | oaid 重复提交（幂等） |
| 502/504 | /invoke 上游不可达/超时 |

---

## 9. FAQ

**Q：如何获得私钥？**
注册模块成功时弹窗一次性展示（重置密钥同理）。平台数据库不存私钥，**无法再查**；请立即保存到模块服务端。丢失或泄露时在「模块管理 → API 凭证」页「重置密钥」，旧私钥立即失效。

**Q：签名总是验签失败？**
按顺序排查：① 签名串是否严格 `slug\nts\nnonce\nqueryTime`（`\n` 为换行符，不是字面量）；② `x-model-query-time` 是否就是签名串第 4 段那个值；③ `hash: true, der: false`；④ 私钥是否为该模块当前有效密钥（重置后旧私钥失效）；⑤ 用「联调测试台」排除环境问题。

**Q：403 了怎么办？**
`message` 会注明所需 scope（如 `directory.getModule`），到「API 广场」对相应分组提交申请。

**Q：模块会被别人冒充吗？**
不能。slug 由 SM2 私钥签名保护，且签名串绑定调用时间（`x-model-query-time`）；时间戳 + 调用时间 + nonce 三重防重放。

**Q：权限申请要多久生效？**
管理员审批通过即时生效；`GET /api/open/me` 的 `grants` 字段可实时查询当前授权。

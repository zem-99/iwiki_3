title: 开发者平台系统api文档

> 面向已注册模块的开发者：如何调用平台提供的内部 API（`/api/open/*`），包括身份验证、API 清单、OA 审批接口，以及各语言验签/签名实现的关键细节（避免不同系统对不上）。
>
> 相关文档：《身份验证说明》（协议总纲）、《模块对外API接入规范》（你对外提供 API 时如何验调用方）。

---

## 1. 快速开始

1. 在「模块注册」页注册模块 → **弹窗里一次性保存私钥**（平台不保存，丢失只能重置）。
2. 到「API 广场」申请需要的 API 权限（`self` 组默认已有，无需申请）。
3. 审批通过后即可按第 2 节协议调用 `https://developer.ssemarket.cn/api/open/*`。
4. 联调自测：「模块管理 → 联调测试台」，浏览器内签名直测。

**Base URL**：生产 `https://developer.ssemarket.cn`；本地开发 `http://127.0.0.1:8080`。

**响应约定**：HTTP 200 时 body 为 `{ "code": 0, "message": "ok", "data": ... }`；`code != 0` 或非 200 表示失败，`message` 为中文错误说明。

## 2. 认证协议（签名细节）

每次请求带两个头：

```
x-model-Authorization: base64url(slug).base64url(ts).base64url(nonce).base64url(sign)
x-model-query-time:    1700000000000
```

签名串（**必须一字不差**，含换行）：

```
{slug}\n{ts}\n{nonce}\n{queryTime}
```

关键参数约束（各语言实现必须一致，否则验签必失败）：

| 项 | 约束 |
|----|------|
| 算法 | SM2（椭圆曲线 sm2p256v1）+ SM3 摘要，即「SM2withSM3」 |
| 签名输入 | 上面的拼接串按 **UTF-8 字节** |
| ZA（userId） | sm-crypto `hash: true` 默认用 `12345678123456781234567812345678`；**其他语言默认一致，若自定需同步平台** |
| DER | **不使用** DER（`der: false`），输出为 64 字节裸 `r‖s` → hex 为 128 字符 |
| sign 段编码 | 模块→平台：hex 文本按 UTF-8 再 base64url（不是二进制签名） |
| ts | 毫秒；平台允许 ±5 分钟 |
| queryTime | 毫秒；平台允许 ±60 秒；**必须等于签名串第 4 段** |
| nonce | 随机串；5 分钟内不可重复 |

### 2.1 Node.js 完整实现（sm-crypto）

```javascript
const sm2 = require('sm-crypto').sm2

function buildAuthHeaders(slug, privateKey) {
  const ts = String(Date.now())
  const nonce = Math.random().toString(36).slice(2, 12)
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

### 2.2 Java / Go 实现要点

- 库：Java 用 hutool `Sm`/BouncyCastle；Go 用 `tjfoc/gmsm`。
- 步骤：`payload = slug+"\n"+ts+"\n"+nonce+"\n"+queryTime` → SM3 计算 ZA+M 摘要（userId 同上）→ SM2 签名输出 **64 字节 r‖s（非 DER/ASN.1）** → `sign` 段 = `base64url(hex(r‖s))`（hex 字符串按 UTF-8 转 base64url）。
- Java 注意：BouncyCastle 默认输出 DER（`SM2Signer`），需要用底层 `ECDSASigner` 拿 r、s 两个 BigInteger 再拼 64 字节。
- Go 注意：`sm2.Sign` 返回 DER，用 `sm2.UnmarshalSign` 或手动解析；最终发送前把 r‖s 转 hex 文本再 base64url。
- 时间：ts/queryTime 都是**毫秒**（不是秒）；发送前实时取。

### 2.3 平台校验顺序（失败即 401/403）

格式 → 模块存在且启用 → ts ±5min → queryTime 存在且 ±60s → queryTime 与 ts 相差 ≤5min → SM2 验签（含第 4 段）→ nonce 防重放 → grants 授权 → 通过后记录 `last_call_at`。

## 3. API 清单（/api/open/*）

### 3.1 目录组 directory

| scope | 方法 | 路径 | 说明 |
|-------|------|------|------|
| `directory.listModules` | GET | `/api/open/modules?page=&page_size=&q=` | 已发布模块分页列表 |
| `directory.getModule` | GET | `/api/open/modules/:slug` | 单个模块详情 |

### 3.2 开发者名录 developers

| scope | 方法 | 路径 | 说明 |
|-------|------|------|------|
| `developers.list` | GET | `/api/open/developers?page=&page_size=&q=` | 开发者名单（分页） |
| `developers.check` | GET | `/api/open/developers/check?oauthId=` | 判断某 oauthId 是否开发者 |

### 3.3 平台站点 entries / 文档 docs

| scope | 方法 | 路径 | 说明 |
|-------|------|------|------|
| `entries.list` | GET | `/api/open/entries` | 平台站点列表 |
| `docs.get` | GET | `/api/open/docs` | 文档外链配置 |

### 3.4 本模块信息 self（默认授权）

| scope | 方法 | 路径 | 说明 |
|-------|------|------|------|
| `self.profile` | GET | `/api/open/me` | 我的模块信息、已授权 scope 列表、最近调用时间 |

### 3.5 OA 审批 oa

平台内完成审批流转，模块只需两个接口：提交、查询。

| scope | 方法 | 路径 | 说明 |
|-------|------|------|------|
| `oa.submit` | POST | `/api/open/oa/submit` | 提交 OA 审批单 |
| `oa.query` | GET | `/api/open/oa/query?oaid=` | 按 oaid 查询审批状态与结果 |

**提交请求体**：

```json
{
  "oaid": "order-2026-0001",
  "title": "上线审批：订单服务 v1.2",
  "content": "变更内容/风险说明（选填）",
  "extra": { "version": "1.2", "attachments": ["https://..."] }
}
```

- `oaid`：**模块内唯一**的业务键（模块 slug + oaid 联合唯一），字符串或数字均可（内部按字符串处理，长度 ≤128）。重复提交同一 oaid 返回 **409**，`data` 里带已有单的当前状态（幂等）。
- `extra`：任意 JSON 对象，原样保存原样返回。

**提交响应**（`data`）：

```json
{
  "oaid": "order-2026-0001",
  "moduleSlug": "order-service",
  "moduleName": "订单服务",
  "title": "上线审批：订单服务 v1.2",
  "content": "...",
  "extra": { "version": "1.2" },
  "status": "pending",
  "currentNode": "admin",
  "timeline": [{ "action": "submit", "viaModule": "order-service", "note": "经模块 API 提交", "at": "..." }],
  "submitAt": "2026-09-02T01:00:00.000Z",
  "updatedAt": "...",
  "finishedAt": null
}
```

**查询**：`GET /api/open/oa/query?oaid=order-2026-0001`，返回同上。`status` 取值：

| 值 | 含义 |
|----|------|
| `pending` | 审批中（当前节点：平台管理员） |
| `approved` | 已通过 |
| `rejected` | 已驳回 |

`timeline` 为完整流转轨迹：`submit / approve / reject / revoke / comment`。

### 3.6 对外 API 代理 invoke

| scope | 方法 | 路径 | 说明 |
|-------|------|------|------|
| （登记 API 的 scope） | 任意 | `/api/open/invoke/:apiId` | 平台代理转发到目标模块接口；query/body 原样透传；转发时平台用私钥重签认证头 |

## 4. 平台内 OA（Web 端）

侧边栏「OA 审批」页，三个子栏：

- **我的申请**：页面内提交的审批单；pending 可撤回。
- **我的审批**：平台管理员处理当前待办（通过/驳回，可附备注）。
- **历史申请与审批**：全量流转记录（含模块经 API 提交的单，标注来源模块）。

模块 API 提交的单**不归属个人**，只出现在「历史」与模块查询里；页面提交的单 `submit_by` 为本人。

## 5. 错误码

| HTTP | 场景 |
|------|------|
| 400 | 参数缺失/格式错误（如缺 oaid、extra 非对象） |
| 401 | 认证失败（缺头/格式/超时/验签/重放），`message` 会指明具体环节 |
| 403 | 已认证但未授权该 scope |
| 404 | 资源不存在（如 oaid 无对应单、模块不存在） |
| 409 | oaid 重复提交（幂等：`data` 带已有单状态） |
| 502/504 | `/invoke` 上游不可达或超时（30s） |

## 6. 自查清单（联调失败先看这里）

1. 两个头都带了吗？`x-model-query-time` 是否每次实时生成？
2. 签名串是否 4 段、`\n` 分隔、UTF-8？queryTime 是否等于第 4 段？
3. 签名参数是否 `hash: true, der: false`（非 DER、SM3 摘要、ZA 默认 userId）？
4. ts 是毫秒吗？服务器时钟准吗？
5. 私钥是不是这个模块的（重置后旧私钥立即失效）？
6. scope 授权了吗（`/api/open/me` 的 `grants` 可自查）？

title: 模块对外 API 接入规范

> 适用对象：**所有要在集市开发者平台登记「对外提供 API」的应用/模块**（含平台级接收端，如集市工作台）。
>
> 本规范是**验收标准**：不符合的接口不予登记/不予转发。配套阅读《[身份验证说明](./身份验证说明.md)》（签名算法细节）。
>
> 版本：v1.1（2026-09-02：新增 `x-model-query-time` 调用时间绑定；v1.0 2026-09-01，依据平台↔工作台首次真实联调对齐结果制定）。

---

## 1. 总体架构与信任模型

```
调用方模块 A ── ① A私钥签 x-model-Authorization ──→ 开发者平台（校验 A 身份+授权）
                                                        │
                                                        ┖ ② 平台私钥重签（slug=__platform__）──→ 提供方模块 B（平台公钥验签）
                                                                                                └ ③ 可信 x-invoker-module = A 的 slug
```

三条铁律：

1. **调用方永远不直连提供方**。所有模块间调用经平台代理 `/api/open/invoke/:apiId` 中转。
2. **提供方只认平台签发的 token**。验证 `x-model-authorization`（slug=`__platform__`）通过后，才可信任 `x-invoker-module` 头；验证不通过时**绝不能**采信该头的任何值。
3. **认证与授权分离**。「请求来自谁」靠签名，「能调什么」靠平台的 scope 授权（grants），两者缺一不可。

---

## 2. 提供方必须实现的验签逻辑

### 2.1 Token 格式

```
x-model-authorization: base64url(slug).base64url(ts).base64url(nonce).base64url(sign)
x-model-query-time:    1700000000000        ← 平台签发时间（毫秒），与签名串第 4 段一致
```

注意请求头名在 **HTTP 传输中大小写不敏感**，平台转发时统一为小写 `x-model-authorization` 与 `x-model-query-time`；解析时不要用大小写敏感匹配。

### 2.2 校验清单（按序执行，任一失败立即 401）

| # | 校验项 | 要求 | 失败原因示例 |
|---|--------|------|-------------|
| 1 | 头存在且为四段 base64url | `split('.')` 长度 = 4，各段可解码 | `格式无效（应为 slug.ts.nonce.sign 四段）` |
| 2 | slug 恒等于 `__platform__` | **恒时比较**（防时序攻击，Go 用 `subtle.ConstantTimeCompare`），不接受任何其他 slug | `slug 不是 __platform__` |
| 3 | ts 毫秒时间戳在 ±5 分钟窗口内 | `abs(now - ts) ≤ 300_000` | `时间戳超出 ±5 分钟窗口` |
| 4 | **x-model-query-time 存在且在 ±60 秒窗口内** | `abs(now - queryTime) ≤ 60_000`；缺失即拒绝 | `缺少调用时间头 / 调用时间偏差过大` |
| 5 | queryTime 与 ts 相差 ≤ 5 分钟 | 防止拿旧签名配新时间头（挪用 token） | `调用时间与签名时间戳不一致` |
| 6 | nonce 非空 | 平台每次转发重新签发保证唯一；提供方如需严格防重放可自行缓存 5 分钟 | `nonce 为空` |
| 7 | **sign 段解码后恰为 64 字节** | 这是本次联调的核心对齐点，见 2.3 | `签名长度错误（期望 64 字节 r||s，实际 128 字节，可能为 DER 编码）` |
| 8 | SM2 验签通过（**payload 含 queryTime 第 4 段**） | 双路径兼容，见 2.4 | `SM2 验签失败` |

### 2.3 sign 段编码（最重要的对齐点）

**平台签发的是 64 字节裸 r||s 二进制的 base64url，不是 hex 文本。**

平台侧（Node sm-crypto）签发流程：

```javascript
const sign = sm2.doSignature(payload, PLATFORM_PRIVATE_KEY, { hash: true, der: false })
//                                             ^^^^^^^^^^ 输出 128 个 hex 字符
// 关键：hex 字符串必须先解码为 64 字节二进制，再 base64url —— 不能把 hex 文本当 UTF-8 编码！
const signSeg = Buffer.from(sign, 'hex').toString('base64url')
const token = [b64u('__platform__'), b64u(ts), b64u(nonce), signSeg].join('.')
```

提供方侧解码后校验长度：

```javascript
// Node
const signBytes = Buffer.from(parts[3], 'base64url')   // 必须 64 字节
const signHex = signBytes.toString('hex')              // 转回 128 hex 供 sm-crypto 验签
```

```go
// Go（tjfoc/gmsm）
signBytes, _ := unb64uBytes(parts[3])
if len(signBytes) != 64 {
    return false, "签名长度错误（期望 64 字节 r||s，实际 " + strconv.Itoa(len(signBytes)) + " 字节）"
}
r := new(big.Int).SetBytes(signBytes[:32])
s := new(big.Int).SetBytes(signBytes[32:])
```

> **历史教训**：平台曾把 128 个 hex 字符按 UTF-8 文本 base64url，解码出 128 字节，被工作台以「签名长度错误」拒绝。签名内容完全正确，纯粹是编码层踩坑。任何新的提供方实现都应把「64 字节长度检查」放在验签**之前**，错误信息明确指出实际字节数，联调时能一眼定位。

### 2.4 签名与验签（双路径兼容）

- 签名串（payload）：`"{slug}\n{ts}\n{nonce}\n{queryTime}"`，换行符 `\n` 拼接，**无前后缀**；`queryTime` 取 `x-model-query-time` 请求头的值（毫秒字符串）。
- 签名参数：SM2，`hash: true`（sm-crypto 语义），非 DER。
- 平台签发时**不传 publicKey** → 实际是「先 SM3(payload) 再对摘要签名」，**不含 ZA 用户哈希预处理**。
- 因此提供方验签必须**两条路径都尝试**（Go 侧参考实现）：

```go
// 路径一：纯摘要验签（对应平台不传 publicKey 的签名）
if sm2.Verify(pub, sm3.Sm3Sum([]byte(payload)), r, s) { return true, "" }
// 路径二：标准 SM2 验签（含 ZA(uid) 预处理，uid 用 sm-crypto 默认 "1234567812345678"）
if sm2.Sm2Verify(pub, []byte(payload), []byte(defaultSM2UID), r, s) { return true, "" }
```

Node（sm-crypto）侧等价实现：

```javascript
const signHex = Buffer.from(signSeg, 'base64url').toString('hex')
const okPath1 = sm2.doVerifySignature(sm3(payload), signHex, PUB, { hash: false, der: false })
const okPath2 = sm2.doVerifySignature(payload, signHex, PUB, { hash: true, der: false })
```
### 2.5 平台公钥

- 非压缩格式 `04||X||Y` 共 65 字节 hex；Go 侧曲线必须用 `sm2.P256Sm2()`（SM2 自有曲线，不是 NIST P256）。
- 公钥通过 `PLATFORM_SM2_PUBLIC_KEY` 环境变量配置；**解析失败必须 fail-closed**（拒绝所有请求），不允许降级放行。
- 当前平台公钥见《身份验证说明》§5.1。平台轮换密钥会同步更新文档并另行通知。

### 2.6 提供方自测义务

登记对外 API 前，提供方应完成端到端自测（参考集市工作台 `_testtools/platform_auth_verify`）：

- [ ] 平台私钥正常签名 → 验签通过
- [ ] 篡改 payload 任一段（含 queryTime）→ 验签失败
- [ ] 缺失/过期 `x-model-query-time` → 在窗口检查处拒绝
- [ ] 伪造 slug（非 `__platform__`）→ 拒绝
- [ ] 超出 ±5 分钟的时间戳 → 拒绝
- [ ] sign 段为 hex 文本（128 字节）→ 在长度检查处拒绝并给出明确错误

---

## 3. 平台代理转发时的请求形态

提供方收到的请求（验签通过后）包含：

| 请求头 | 含义 | 信任级别 |
|--------|------|---------|
| `x-model-authorization` | 平台私钥签发的 token（§2） | 用于验证平台身份 |
| `x-model-query-time` | 平台签发时间（毫秒），与签名串第 4 段一致，**验签必须包含** | 用于验证平台身份 + 防挪用 |
| `x-invoker-module` | 真实调用方模块 slug | **仅在验签通过后才可信**；提供方可据此做业务级区分/日志/限流 |
| `content-type` / `accept` | 由平台透传 | 常规 |
| 原始 query string | 平台透传（GET/DELETE 参数不丢） | 常规 |
| 请求体 | 平台透传 JSON | 常规 |

要求：

- 提供方接口**必须实现幂等与超时**：平台代理超时 30s（超时返回 504），提供方应在 30s 内响应。
- 响应体透传给调用方；建议提供方返回 `{ code, msg, data }` 风格 JSON，HTTP 状态码准确（2xx 成功 / 4xx 调用方错误 / 5xx 自身错误）。
- **不要**在提供方接口里再校验调用方的原始签名（调用方 token 不会透传，平台已代为校验并授权）。

---

## 4. 登记为「对外提供 API」的流程

1. 提供方在开发者平台注册模块（获得 slug 与 SM2 密钥对；私钥注册时一次性下发，平台不保存）。
2. 提供方实现接收端点 + §2 验签逻辑 + 自测通过。
3. 提供方 owner/管理员在平台登记对外 API：名称、方法、目标地址（提供方自己接收端点的 URL）、scope（权限码，建议 `模块名.动作` 命名）。
   - 平台级端点（如工作台 `https://ssemarket.cn/api/open/workbench/apps`）由平台管理员登记，scope 全局唯一（如 `workbench.apps`）。
4. 调用方模块在 **API 广场** 申请该 scope → 提供方负责人或平台管理员审批 → 授权生效。
5. 调用方经 `/api/open/invoke/:apiId` 调用（模块私钥签名，无需关心重签细节）。

登记信息要求：

- **目标地址必须是公网可达的 https**（平台代理会校验，内网/localhost 地址不允许登记）。
- scope 命名：组 key 用小写字母数字（如 `workbench`），单点用 `group.action`（如 `workbench.apps`）；不要与已有 scope 重名。

---

## 5. 特殊场景：平台主动推送（不经 /invoke）

平台有时需**主动**调提供方端点（如站点发布推送工作台），此时：

- 平台直接用平台私钥签发 token（同样 §2.3 的 64 字节编码 + `x-model-query-time` 头）附 `x-model-authorization`。
- 同时附 `x-invoker-module` 头（值为发起推送的模块 slug，或 `unknown`）。**直连场景下此头必填**，提供方落库 `invoker_slug` 备查。
- 提供方验签逻辑与 §2 完全一致，无需区分「代理转发」与「平台直推」。

### 5.1 请求体字段规范（以工作台站点为例）

提供方应在接口文档中明确列出**每个字段的必填性与格式**，并在校验失败时返回**具体到字段**的错误信息（如 `icon 不能为空（Iconify 名称，如 tabler:search）`），禁止笼统的「参数错误」：

- 必填字段必须在文档标注 `*`，并说明格式约束（如 icon 是 Iconify 名称、target 必须合法 URL）。
- 提供方变更字段契约时须同步更新文档并通知平台。

---

## 6. 错误响应规范

提供方验签/校验失败时统一返回 401/400 + JSON：

```json
{ "code": 401, "data": null, "msg": "平台验签失败: 签名长度错误（期望 64 字节 r||s，实际 128 字节）" }
```

| HTTP | 场景 | msg 要求 |
|------|------|---------|
| 401 | 缺头 / 格式错 / slug 错 / 超时 / 验签失败 | 指明具体卡在哪一步（§2.2 的 6 项之一） |
| 400 | 业务字段校验失败 | **指明字段名**与期望格式 |
| 403 | 平台验签过但业务不允许 | 指明业务原因 |
| 409 | 资源冲突（如站点重名） | 指明冲突资源 |

> 禁止在 msg 中泄露敏感信息（签名内容、公钥、内部路径）。可记录完整原因到服务端日志，响应只给摘要。

---

## 7. 安全红线（违反任一不予接入）

1. **私钥零流转**：平台私钥只存在平台环境变量；提供方只持有公钥；调用方只持有自己的模块私钥（且平台不落库，注册/重置时一次性下发）。任何一方不得把私钥写进代码、仓库、日志。
2. **验签 fail-closed**：公钥缺失/解析失败/任何校验异常 → 全部拒绝，不允许「验签失败也放行」的降级逻辑。
3. **x-invoker-module 不可先信**：验签通过前，该头的值只能当日志参考，不能用于任何授权判断。
4. **时间同步**：提供方服务器需 NTP 校时，时钟漂移 >5 分钟会导致全部请求被平台侧/提供方侧拒绝；`x-model-query-time` 窗口更紧（±60 秒）。
5. **重放防护**：平台侧 nonce 每次唯一、queryTime 与签名绑定保证 token 一次性；提供方如处理资金/不可逆操作，应自行实现 nonce 缓存或业务幂等键。
6. **最小授权**：提供方自定义 scope 时按「能不合并就不合并」原则拆分，避免一个大 scope 通吃。

---

## 8. 联调排障速查

| 现象 | 根因 | 处理 |
|------|------|------|
| `签名长度错误（期望 64 字节，实际 128 字节）` | sign 段把 hex 文本当文本编码了 | 按 §2.3：hex → Buffer → base64url |
| `缺少调用时间头` / `调用时间偏差过大` | 未转发 `x-model-query-time` / 时钟漂移 | 保留平台透传的该头；提供方校时（NTP） |
| `SM2 验签失败`（长度对） | 公私钥不配对 / payload 拼接不一致（漏 queryTime 第 4 段）/ 单路径验签漏了 ZA 差异 | 核对公钥来源；payload 严格 `slug\nts\nnonce\nqueryTime`；实现双路径（§2.4） |
| `slug 不是 __platform__` | 提供方误用自己的模块私钥签名 | 只有平台私钥签的 token 才合法；调用方走 `/invoke` 由平台重签 |
| `时间戳超出 ±5 分钟` | 服务器时钟漂移 | NTP 校时 |
| `缺少 x-model-authorization 请求头` | 平台未登记该 API 为转发型 / 头名拼错 | 找管理员确认登记；检查头名拼写 |
| 403 `模块未被授权调用` | 调用方 grants 缺 scope | 调用方去 API 广场申请或管理员授权 |
| 业务字段 400 | 字段名/格式与提供方文档不一致 | 按 msg 指明的字段修正；提供方文档应给出字段表 |

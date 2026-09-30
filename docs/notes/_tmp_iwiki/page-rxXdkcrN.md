title: 模块身份验证说明（x-model-Authorization + x-model-query-time）

> 适用范围：集市开发者平台 `/api/open/*` 全部模块公共 API，以及经 `/api/open/invoke/:apiId` 的平台代理调用。
>
> 设计目标：**只允许「已注册模块」发出的请求访问**，其他任何来源（浏览器直连、脚本裸调、未注册服务）一律 401/403。认证用单头 `x-model-Authorization`，另附一个调用时间头 `x-model-query-time` 与签名绑定，确保**每个 token 只对一次调用有效**。

---

## 1. 总体机制

```
┌──────────┐  ① 本模块用 SM2 私钥签发 token+queryTime  ┌────────────────┐
│ 模块服务  │ ────────────────────────────────────────→ │ 开发者平台      │
│ (持有私钥) │  ② x-model-Authorization + x-model-query-time │ (只存模块公钥) │
└──────────┘   GET /api/open/...                        └────────────────┘
                                                        ③ 用该模块公钥验签
                                                        ④ 校验时间窗 + queryTime + nonce 防重放
                                                        ⑤ 校验 grants 授权
                                                        ⑥ 记录模块 last_call_at
```

- **非对称签名**：模块注册时平台为每个模块生成一对 SM2 密钥；**私钥只在注册/重置响应里出现一次**，由模块方保存，平台数据库只存公钥。伪造请求无法通过验签。
- **调用时间绑定**：`x-model-query-time`（毫秒时间戳）参与签名串。截获的 token 无法挪到其他时间使用， token 与「这一次调用」绑定。
- **授权分离**：认证（是谁）与授权（能调什么）分开。认证通过后，平台按 `module_api_grants` 校验该模块是否被授予目标 API 的权限码（scope）。

## 2. 请求头格式

```
x-model-Authorization: base64url(slug).base64url(ts).base64url(nonce).base64url(sign)
x-model-query-time:    1700000000000        ← 与签名串第 4 段一致的毫秒时间戳
```

| 段 | 含义 | 说明 |
|----|------|------|
| `slug` | 模块标识 | 注册模块时的 slug（如 `my-service`） |
| `ts` | 毫秒时间戳 | 与服务器偏差需 ≤ **5 分钟** |
| `nonce` | 随机串 | 一次性，5 分钟窗口内不可重复（防重放） |
| `sign` | SM2 签名（hex 文本） | 对拼接串 `"{slug}\n{ts}\n{nonce}\n{queryTime}"` 签名，`hash: true`，非 DER；hex 字符串**按文本** base64url 编码 |
| `x-model-query-time` | 调用时间 | 与服务器偏差 ≤ **60 秒**；与 `ts` 偏差 ≤ 5 分钟；**必须与签名第 4 段完全一致** |

> **两种 `sign` 编码并存**（重要）：
> - **模块 → 平台**：sign 段是 sm-crypto 输出的 128 个 hex 字符按 UTF-8 文本编码（上表与下方示例）。平台验签按 hex 字符串解回。
> - **平台 → 模块/工作台**（`slug` 为 `__platform__`）：sign 段是 **64 字节裸 r||s 二进制**直接 base64url（hex 先 `Buffer.from(sign,'hex')` 再编码，解码后恰 64 字节）。Go 侧 `tjfoc/gmsm` 按字节解析，期望 64 字节；收到 128 字节（hex 文本）会报「签名长度错误（可能为 DER 编码）」。
> 平台代理转发 `/api/open/invoke/:apiId` 与推送站点到工作台都用后者，且**同样附带 `x-model-query-time` 头**、签名串第 4 段为该值。

### 2.1 生成 token（Node.js 示例）

```javascript
const sm2 = require('sm-crypto').sm2

const SLUG = 'my-service'        // 你的模块 slug
const PRIVATE_KEY = '<你的模块私钥>' // 注册/重置时一次性保存到服务端，平台不再可见

function buildAuthHeaders() {
  const ts = String(Date.now())
  const nonce = Math.random().toString(36).slice(2, 12)
  const queryTime = String(Date.now())
  const payload = `${SLUG}\n${ts}\n${nonce}\n${queryTime}`
  const sign = sm2.doSignature(payload, PRIVATE_KEY, { hash: true, der: false })
  const b64u = (s) => Buffer.from(s, 'utf8').toString('base64url')
  return {
    'x-model-Authorization': `${b64u(SLUG)}.${b64u(ts)}.${b64u(nonce)}.${b64u(sign)}`,
    'x-model-query-time': queryTime,
  }
}

// 每次请求都重新生成（nonce 不可复用，queryTime 每次取当前时间）
fetch('https://developer.ssemarket.cn/api/open/me', {
  headers: buildAuthHeaders(),
})
```

### 2.2 调用示例

```bash
HEADERS=$(node -e '...上面的 buildAuthHeaders()，JSON.stringify 输出...')

# 本模块信息（self 组默认授权，注册即可用）
curl -H "x-model-Authorization: $(echo $HEADERS | jq -r .['x-model-Authorization'])" \
     -H "x-model-query-time: $(echo $HEADERS | jq -r .['x-model-query-time'])" \
  https://developer.ssemarket.cn/api/open/me

# 调用已授权的对外 API（经平台代理，apiId 见 API 广场）
curl -X POST \
  -H "x-model-Authorization: $TOKEN" \
  -H "x-model-query-time: $QUERY_TIME" \
  -H "content-type: application/json" \
  -d '{"orderId":"123"}' \
  https://developer.ssemarket.cn/api/open/invoke/42
```

### 2.3 网页联调测试（不用写代码）

「模块管理 → 联调测试台」可直接在浏览器里完成签名并请求：

1. 打开 `开发者中心 → 模块详情 → 管理 → 联调测试台`；
2. 粘贴你的模块私钥（仅本地内存参与签名，**不会提交给平台**）；
3. 填地址：平台开放 API 填相对路径（如 `/api/open/me`），本模块对外 API 填完整 URL；
4. 点「发起测试」→ 查看 HTTP 状态与响应。

测试台按上文协议实时生成 `x-model-Authorization` 与 `x-model-query-time`，通过即证明「本模块可以过身份鉴权访问对应接口」。

## 3. 密钥管理（私钥即焚）

- **获取（一次性）**：注册模块成功时响应/弹窗展示私钥，**仅此一次**；平台不落库、不可再查。请立即保存到模块服务端环境变量。
- **存放**：私钥只放模块服务端（环境变量/密管系统），**不要**放进前端代码或仓库。
- **重置**：凭证页「重置密钥」立即生成新密钥对——公钥落库、旧私钥马上失效，新私钥同样只在响应里出现一次。
- **丢失**：只能重置。平台侧无法找回（这正是设计目标：平台被攻破也不泄露模块私钥）。
- **离线生成**：`node server/scripts/gen-module-key.cjs` 可离线生成密钥对（自管私钥场景参考，平台暂不提供公钥录入界面，密钥统一由平台注册/重置时生成下发）。

## 4. 平台校验流程（服务端行为）

收到带认证头的请求后，平台按顺序校验：

| 顺序 | 校验 | 失败返回 |
|------|------|---------|
| 1 | 头存在且为四段 base64url | 401 格式无效 |
| 2 | slug 对应模块存在、已启用 | 401 模块不存在或已停用 |
| 3 | `ts` 与服务器偏差 ≤ 5 分钟 | 401 时间戳超出允许偏差 |
| 4 | `x-model-query-time` 存在且偏差 ≤ 60 秒 | 401 缺少调用时间头 / 调用时间偏差过大 |
| 5 | queryTime 与 `ts` 偏差 ≤ 5 分钟 | 401 调用时间与签名时间戳不一致（疑似挪用 token） |
| 6 | SM2 公钥验签通过（含 queryTime 第 4 段） | 401 SM2 验签失败 |
| 7 | nonce 5 分钟内未出现过 | 401 nonce 已使用，疑似重放 |
| 8 | grants 含目标 API 的 scope | 403 模块未被授权调用 |
| 9 | 全部通过 → 记录 `last_call_at` | —（模块级调用时间留存） |

**鉴权通过 ≠ 全部放行**：认证只证明「请求来自该模块」，能不能调某个 API 还要看第 8 步的授权（grants）。

## 5. 模块对外提供 API 时如何验证调用方

你的模块把接口登记到平台（模块管理 → 对外 API）后，其他模块经平台代理 `/api/open/invoke/:apiId` 调用你。平台在转发时**用平台私钥重新签发**并附带：

| 请求头 | 含义 |
|--------|------|
| `x-model-authorization` | **平台签发的认证 token**（slug 段固定为 `__platform__`，证明请求来自本平台中转） |
| `x-model-query-time` | 平台签发时间（毫秒），与平台签名串第 4 段一致，**验签必须包含** |
| `x-invoker-module` | 实际调用方模块 slug（明文，便于日志与业务区分） |

### 5.1 平台公钥（验证平台身份用）

```
04f01e80d1f5218eb28dc223577f74725552ea30f38dc4d2e7bb03ecbabea509d33f9815ac63a5c930fc5cbd575684ea44067c249b85d51e4afe3df2af5fc09cf0
```

> 平台侧密钥通过环境变量注入（`PLATFORM_SM2_PRIVATE_KEY` / `PLATFORM_SM2_PUBLIC_KEY`，部署平台配置）。若平台侧轮换了密钥，会同步更新本文档。

### 5.2 模块侧验证代码（Node.js）

只要这段验证通过，即可确认请求**必然来自平台代理**（直连、伪造一律拒绝）：

```javascript
const sm2 = require('sm-crypto').sm2

const PLATFORM_PUBLIC_KEY = '04f01e80...cf0' // 上面的平台公钥
const PLATFORM_SIGNER = '__platform__'

function unb64u(s) {
  return Buffer.from(s, 'base64url').toString('utf8')
}

/**
 * 校验平台转发头：
 * 返回 true 表示请求由平台签发转发（可信任 x-invoker-module 为真实调用方）
 */
function verifyPlatformAuth(headers) {
  const parts = String(headers['x-model-authorization'] || '').split('.')
  if (parts.length !== 4) return false
  const [slug, ts, nonce, signB64] = parts.map(unb64u)
  if (slug !== PLATFORM_SIGNER) return false
  // 时间窗 ±5 分钟；调用时间 ±60 秒
  if (Math.abs(Date.now() - Number(ts)) > 5 * 60 * 1000) return false
  const queryTime = String(headers['x-model-query-time'] || '').trim()
  if (!queryTime || Math.abs(Date.now() - Number(queryTime)) > 60 * 1000) return false
  // 平台 token 的 sign 段是 64 字节裸 r||s 二进制 → Node 侧转回 hex 再验
  const signHex = Buffer.from(signB64, 'base64url').toString('hex')
  const payload = `${slug}\n${ts}\n${nonce}\n${queryTime}`
  return sm2.doVerifySignature(payload, signHex, PLATFORM_PUBLIC_KEY, { hash: true, der: false })
}

// Express 用法示例
app.use('/your-api', (req, res, next) => {
  if (!verifyPlatformAuth(req.headers)) {
    return res.status(401).json({ message: '仅接受平台中转请求' })
  }
  req.invokerModule = req.headers['x-invoker-module'] // 已可信的调用方标识
  next()
})
```

> **Go 侧（tjfoc/gmsm）**：sign 段 base64url 解码后恰为 64 字节 `r||s`，直接拆半验签；签名串同样为 `__platform__\n{ts}\n{nonce}\n{queryTime}`，queryTime 取 `x-model-query-time` 头。详见《模块对外API接入规范.md》。

> nonce 防重放由平台每次转发重新签发保证（时间戳+随机数+调用时间），模块侧如需严格防重放可自行缓存 nonce 5 分钟。

## 6. 常见错误对照

| 现象 | 原因 | 处理 |
|------|------|------|
| 401 `缺少 x-model-Authorization 请求头` | 没带头 | 检查请求头拼写 |
| 401 `缺少 x-model-query-time 请求头` | 没带调用时间头 | 每次请求附带当前毫秒时间戳 |
| 401 `格式无效（应为 slug.ts.nonce.sign 四段）` | 拼接方式错误 | 检查 base64url 段数与点号 |
| 401 `模块不存在或已停用` | slug 错 / 模块被停用 | 核对 slug、模块状态 |
| 401 `时间戳超出允许偏差（±5 分钟）` | 服务器时钟漂移 | 校时（NTP） |
| 401 `调用时间偏差过大（±60 秒）` | queryTime 过期/超前 | 发请求前实时取 `Date.now()` |
| 401 `调用时间与签名时间戳不一致` | queryTime 不是签名用的那个值 | 两个头的值必须同源同次生成 |
| 401 `SM2 验签失败` | 私钥不对 / 签名串漏 queryTime / 参数错 | 确认私钥与模块匹配；签名串为 `slug\nts\nnonce\nqueryTime`；`hash: true, der: false` |
| 401 `nonce 已使用，疑似重放` | 同一 token 复用 | 每次请求重新生成（ts/nonce/queryTime 全新） |
| 403 `模块未被授权调用：xxx` | grants 缺少 scope | 在 API 广场申请，或找管理员授权 |
| 重置后全部 401 验签失败 | 模块仍在用旧私钥 | 更新模块服务端私钥为重置时保存的新值 |

## 7. 安全要点

1. **私钥即焚**：私钥只在注册/重置响应出现一次，平台数据库只存公钥——平台数据泄露不会泄露模块私钥。
2. **token 一次性绑定**：签名串包含调用时间，截获的 token 无法换时间挪用；同 token 第二次请求即被拒（nonce）。
3. **重放窗口极小**：ts 窗口 ±5 分钟 + queryTime 窗口 ±60 秒 + nonce 防重放，三重收紧。
4. **失败即拒**：以上任一环节失败都不放行，且不泄露模块存在性之外的信息。
5. **最小授权**：模块默认只有 `self`（查自身信息）权限；其他 API（含 `oa` 组）必须在 API 广场申请、审批后才能调用。

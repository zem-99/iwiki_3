# API 文档模版（CodeWiki）

> Agent / `renderApiMarkdown` 必须按本结构输出。参考样例：人工整理的 `sse/api.md`。

```markdown
# API 文档

> 依据路由与 controller/handler 源码整理（CodeWiki 自动生成）。  
> 项目类型：{projectType}

## 总览

| 项 | 说明 |
|----|------|
| 项目类型 | … |
| Base Path | `/api` 或源码未统一体现 |
| 鉴权 | 见各接口；常见 `Authorization: Bearer <JWT>` |
| 接口数量 | **N** |
| 探索状态 | 已完成 / 未完成 |

### 目录

- [健康检查](#健康检查)（k）
- [用户认证](#用户认证)（k）
- …

---

## 用户认证

### POST /api/auth/login

一句话说明。

- **鉴权**: none / optional / JWT / …
- **证据**: `controller/xxx.go` → `Login`
- **入参**:

```json
{"email":"string","password":"string"}
```

- **出参成功**:

```json
{"code":200,"data":{"token":"...","refresh_token":"..."},"msg":"登录成功"}
```

- **错误**: `422` …；`400` …

---

### POST /api/auth/register

…

---

## 探索备注

- 简短条目（勿把批次流水账堆在文首）
```

## 硬性约定

1. 一级标题固定 `# API 文档`；业务章节用 `##`；单接口用 `### METHOD /path`（不要把 path 整段包在反引号里当标题）。
2. 接口字段顺序：摘要 → 鉴权 → 证据 → 入参 → 出参成功 → 错误。
3. Body / 成功响应**优先 JSON 代码块**；不确定写「源码未体现」，禁止编造字段。
4. 用路径启发式或路由分组做 `##` 分块；文首给目录。
5. 长探索 notes 只放文末「探索备注」，且压缩为条目。

# sse-iwiki RAG 方案

AI 问答使用 **检索增强生成（RAG）**：先从用户有权限的文档中召回相关片段，再交给 DeepSeek 生成回答。

## 检索链路

```
用户提问（过短时拼接最近用户提问补全指代）
  → 权限过滤（仅可访问文档）
  → [已配置 SiliconFlow] 混合召回：
      向量召回 Top 24（cosine） + 关键词召回 Top 24（BM25）
      → RRF 融合去重，取前 24
  → Rerank 精排（输入带「文档标题 > 章节路径」上下文）
      → 相关性 ≥ 0.3 的片段保留（最多 8 个），全部低于阈值则告知未找到
  → 同文档相邻块合并 → 编号为【来源 n】拼入 system prompt
  → LLM 流式回答（要求只依据片段作答并标注 [n]）+ 引用来源
  ↓ 未配置 / API 失败
  → 关键词检索降级：页面粗筛 → 结构分块 → BM25 片段打分
```

### 分块策略（`rag-chunk.ts`，版本号 `RAG_CHUNK_VERSION`）

- 按 Markdown 标题层级切分章节，每块记录章节路径（如「部署 > Windows」）
- embedding 输入 = `【文档标题 > 章节路径】` 前缀 + 片段原文
- 块大小上限约 800 字符（200~500 token 级），超长段落按句子边界再切并带 overlap；同章节相邻文本块间有约 100 字符 overlap
- 代码块 / 表格作为原子块不拦腰截断，超长时按行切分且代码围栏补全

### 引用来源

- 引用结构在原有 `pageId / spaceId / title / excerpt` 基础上新增：
  `heading`（命中章节路径）、`score`（rerank 或关键词归一化分数）、`sourceIndex`（与回答中 [n] 对应的来源编号）
- 检索无相关片段时 prompt 明确要求 LLM 告知「未找到」而非硬答

## 外部 API（SiliconFlow）

| 能力 | 端点 | 默认模型 |
|------|------|----------|
| Embedding | `POST /v1/embeddings` | `BAAI/bge-m3` |
| Rerank | `POST /v1/rerank` | `BAAI/bge-reranker-v2-m3` |

- 文档：[Embedding](https://api-docs.siliconflow.cn/docs/api/embeddings-post)
- 文档：[Rerank](https://api-docs.siliconflow.cn/docs/api/rerank-post)
- Base URL：`https://api.siliconflow.cn/v1`

### 配置方式

| 项 | 配置位置 |
|----|----------|
| API Key | 平台管理 → RAG 配置（**不再走环境变量**） |
| Embedding 模型 | 同上（也可用 `RAG_EMBEDDING_MODEL` 改默认值） |
| Rerank 模型 | 同上（也可用 `RAG_RERANK_MODEL` 改默认值） |

密钥统一在「平台管理 → RAG 配置」保存：前端 SM2 加密传输，后端 SM4 密文入库（与 DeepSeek 一致）。

## 索引

- 表：`page_rag_chunks`（文档片段 + embedding JSON + `heading` 章节路径 + `chunk_version` 分块版本）
- **发布文档**或 **PUT 更新正文** 后异步重建该页索引
- 删除文档时级联删除片段
- 首次启用 RAG 后，请在管理后台点击 **「重建全部索引」**
- 分块策略升级（`RAG_CHUNK_VERSION` +1）后老索引失效：启动时打印警告，
  `GET /api/admin/settings/rag` 返回 `staleChunks` / `needsReindex`，需重新执行「重建全部索引」

## 代码位置

| 模块 | 路径 |
|------|------|
| 检索入口 | `apps/iwiki-api/src/services/ai-rag.ts` |
| SiliconFlow 调用 | `apps/iwiki-api/src/services/siliconflow.ts` |
| 索引 | `apps/iwiki-api/src/services/rag-index.ts` |
| 分块 | `apps/iwiki-api/src/services/rag-chunk.ts` |
| 配置 | `apps/iwiki-api/src/services/rag-settings.ts` |
| AI 路由 | `apps/iwiki-api/src/routes/ai.ts` |
| 管理 API | `GET/PUT/DELETE /api/admin/settings/rag`、`POST /api/admin/rag/reindex` |

## 本地开发示例

```powershell
# apps/iwiki-api/.env
RAG_EMBEDDING_MODEL=BAAI/bge-m3
RAG_RERANK_MODEL=BAAI/bge-reranker-v2-m3
```

API Key 不写进 `.env`：启动后在「平台管理 → RAG 配置」填写（密文入库），再执行一次「重建全部索引」。

# iWiki MCP Server

把 sse-iwiki 知识库通过 [Model Context Protocol](https://modelcontextprotocol.io) 暴露给 AI 客户端（Claude Desktop、Cursor、Cline 等）。与网页端「Wiki Agent」共用同一套工具服务层（`apps/iwiki-api/src/services/agent/tools.ts`），**权限模型完全一致**：MCP 用谁的令牌，就只能读写谁有权的内容。

## 工具清单

| 工具 | 说明 |
|---|---|
| `list_spaces` | 当前用户可见的空间列表 |
| `list_docs` | 列出某空间/父页面下的文档 |
| `read_current_doc` | 读取「当前文档」（仅网页端上下文有；MCP 下返回说明） |
| `read_doc` | 按 `doc_id` 或 `doc_path`（空间/标题）读取全文（超 2 万字截断） |
| `search_kb` | 权限过滤的混合检索（向量 + BM25 + 重排），支持 scope |
| `search_web` | 全网搜索（需管理员在平台管理配置搜索 API） |
| `get_doc_outline` | 文档标题层级大纲（H1–H3） |
| `list_recent_docs` | 当前用户最近阅读的文档 |
| `write_note` | **仅用于 AI 自行总结**：创建带 AI 头部的 note（默认个人空间「我的文档」，仅创建者可见） |
| `create_markdown_doc` | **写正式 Markdown 文档**：指定 space_id / space_name 创建，正文按 Markdown 保存，写入即发布 |
| `create_doc` | **写正式富文本文档**：指定空间创建 doc（块编辑器），content 用 Markdown 编写 |
| `upsert_markdown_doc` | 按「空间 + 标题」写入正式 Markdown 文档：不存在则建、已存在则整篇更新（三路合并，冲突如实报错） |
| `append_to_doc` | 追加内容到指定文档末尾（走三路合并，保留修订） |
| `edit_doc` | 整体替换富文档 / Markdown 正文（可选改标题）；全量覆盖写，需编辑权限，走三路合并、可回滚 |
| `get_page_config` | 读取简历 / PPT / 表格 / 画布 / 流程图的完整配置 JSON（edit_page_config 前必调） |
| `edit_page_config` | 整体替换上述结构化文档的配置（改简历内容、增删 PPT 页面、改表格数据等）；按类型规范化、走版本链 |
| `list_doc_tree` | 一次性返回当前用户可读的整棵文档树（按空间分组、含层级）；节点多时截断 |
| `remember_user` | 把用户的长期特性写入独有记忆（静默、跨会话生效；同内容更新不重复） |
| `recall_user` | 检索用户独有记忆（关键词模糊匹配，不传返回最近列表）；相关记忆已自动注入上下文 |
| `ask_clarify` | 信息不足时向用户反问 |
| `publish_note` | 发布笔记到知识库（space_id 或 space_name 二选一；frontmatter 支持 Obsidian tags 列表，往返保形；返回 page_id 与链接；冲突如实报告不覆盖） |
| `upload_attachment` | 上传附件（≤50MB），返回可直接嵌入的绝对 URL |
| `export_doc` | 导出单篇 FM 格式（doc_id 或 doc_path「空间名/标题」） |
| `export_space` | 一键拉取整个空间：全部文档 FM 格式一次返回（Obsidian pull 主通道） |
| `lookup_glossary` | 查询学院公共词库（术语标准定义与别名） |
| `ai_ask` | 检索增强一次性问答（无多步过程） |

资源：`iwiki://spaces`、`iwiki://space/{id}/docs`、`iwiki://space/{id}/toc`、`iwiki://doc/{id}`。
提示词模板：`summarize_doc`、`find_relevant_docs`、`weekly_report`。

## 两种接入方式

### 方式 A：HTTP（推荐，连接测试站/生产）

无需本地代码，直接指向服务端：

```jsonc
// claude_desktop_config.json → mcpServers
{
  "mcpServers": {
    "iwiki": {
      "url": "https://test.iwiki.ssemarket.cn/api/mcp",
      "headers": {
        "Authorization": "Bearer iwk_xxxxxxxxxxxxxxxx"
      }
    }
  }
}
```

- 本地开发可用 `http://localhost:3011/api/mcp`。
- 令牌在 iWiki 网页端「个人设置 → API Token」创建（`iwk_` 前缀）。

### 方式 B：stdio（本机直连数据库，与后端同机部署时用）

```jsonc
// claude_desktop_config.json → mcpServers
{
  "mcpServers": {
    "iwiki": {
      "command": "node",
      "args": ["/绝对路径/iwiki/apps/iwiki-mcp/bin/iwiki-mcp"],
      "env": {
        "IWIKI_DATA_DIR": "/绝对路径/iwiki/data",
        "IWIKI_ENV_FILE": "/绝对路径/iwiki/.env",
        "IWIKI_API_TOKEN": "iwk_xxxxxxxxxxxxxxxx"
      }
    }
  }
}
```

说明：

- `IWIKI_DATA_DIR` 必须与 iwiki-api 的数据目录一致（直接读同一个 SQLite 库）。
- `IWIKI_ENV_FILE` 指向后端使用的 .env（提供 IWIKI_SECRET_SM4_KEY 等），可省略。
- `IWIKI_API_TOKEN` 决定权限边界；请勿把管理员令牌交给不受信任的客户端。

## 权限与写语义

- 所有读工具按令牌所属用户的三级权限（平台/空间/页面）过滤，无权内容不会出现在结果里。
- **写文档优先用 `create_markdown_doc` / `create_doc` / `upsert_markdown_doc`**：它们创建的是正式文档，权限与网页端新建文档一致（默认继承空间/父文档；公开空间新建默认仅自己可见，可在网页端调整），写入即发布并保留修订记录。
- `write_note` **只用于 AI 自己的阶段性总结/速记**（默认个人空间、仅创建者可见、带 AI 生成头部），不要用它代替正式文档。
- `append_to_doc` / `edit_doc` / `edit_page_config` 与网页端写操作同语义：保留修订记录，可被三路合并与审计追溯。

## 自测

```bash
# 工具列表
IWIKI_DATA_DIR=../data IWIKI_API_TOKEN=iwk_xxx npx tsx src/index.ts   # 手动 stdio 冒烟
npx @modelcontextprotocol/inspector --cli node bin/iwiki-mcp --method tools/list
# HTTP 端点
curl -X POST http://localhost:3011/api/mcp \
  -H "Authorization: Bearer iwk_xxx" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

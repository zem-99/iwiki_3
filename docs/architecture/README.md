# iWiki 架构与设计图集

用标准语法（**Mermaid** / **Graphviz DOT**）描述，再由脚本渲染成清晰的 PNG + SVG。
源码在图集里可改、可 diff；图片用于文档、汇报与评审。

## 怎么用

```bash
# 渲染全部图（输出到 out/*.png 与 out/*.svg）
node docs/architecture/render.mjs

# 只渲染某一张
node docs/architecture/render.mjs 01-overview

# 调整清晰度（PNG 倍率，默认 3）
node docs/architecture/render.mjs --scale 4

# 渲染时顺带检查文字重叠（31 张全过一遍）
node docs/architecture/render.mjs --check
```

- 图源：`src/*.mmd`（Mermaid，时序 / 状态机 / ER）与 `src/*.dot`（Graphviz，分层架构图，排版可控）
- 产物：`out/*.png`（3 倍缩放，直接可用）、`out/*.svg`（矢量，可再编辑）
- 排版约定：分层 / 拓扑 / 数据模型图用 Graphviz（`rank=same` 把一层压成一条带，每条依赖线单独画，箭头指向被依赖的下层）；时序图与状态机用 Mermaid
- 每张图顶部都有统一的**标题栏**：左侧图名、右侧图类型标签（分层架构图 / 时序图 / 状态机图 / ER 图 …），图名与类型在 `captions.json` 里维护
- 连线统一加深加粗、箭头放大，画面比例保持在 1.2–2.3 : 1 之间（不过度拉长，连线不虚长）；`render.mjs --scale` 可再加密
- 依赖：仓库内 `node_modules/mermaid`、系统 `dot`（graphviz）、无头 Chromium（playwright-core）；中文字体使用 `TencentSans W7`（已随工程引入）

## 图集目录

### 一、总体与分层

| 图 | 类型 | 说明 |
|----|------|------|
| [01-overview](out/01-overview.png) | 分层架构 | **总入口**：两条依赖链 —— 内容与协作链（②→③→④）、权限与平台链（⑤→⑥→⑦），都从①用户与外部入口进入；每条线都是真实的调用关系 |
| [02-frontend](out/02-frontend.png) | 分层架构 | 前端五条功能纵切：视图 → 组合式函数 → Pinia → 服务/传输 |
| [27-editors](out/27-editors.png) | 分层架构 | 六种页面类型（富文档 / Markdown / PPT / 白板 / 流程图 / 表格 · 简历）与共用底座 |
| [11-models](out/11-models.png) | 分层架构 | 模型接入层：谁在调模型 → 服务端治理 → 端点（自部署网关为主力）→ 配置真源 |

### 二、请求与权限

| 图 | 类型 | 说明 |
|----|------|------|
| [03-request-chain](out/03-request-chain.png) | 时序图 | 一个 HTTP 请求穿过 Nginx → 并发闸门 → 审计 → 鉴权 → 路由 → 服务 → SQLite 的全过程 |
| [04-permission-decision](out/04-permission-decision.png) | 判定流图 | 文档可见性判定的唯一实现（canViewPageCore）：删除态 → 草稿态 → 个人空间 → 管理员 → 空间可见性 → 逐条授权 |
| [17-access-states](out/17-access-states.png) | 状态机 | 访问申请、用户组加入（三种入组方式）、空间/文档可见性三类状态机 |
| [18-spaces](out/18-spaces.png) | 分层架构 | 空间体系（多根知识库 / 个人 / CodeWiki / 作业收集）与三种授权方式 |

### 三、文档生命周期与协作

| 图 | 类型 | 说明 |
|----|------|------|
| [05-doc-state](out/05-doc-state.png) | 状态机 | 文档状态机：本地草稿 / 云草稿 → 发布 → 编辑锁 → 冲突 → 回收站 |
| [06-collab-merge](out/06-collab-merge.png) | 时序图 | 离线三路合并保存：编辑锁、baseRevNo、409 冲突草稿、冲突页解决 |
| [07-collab-yjs](out/07-collab-yjs.png) | 时序图 | Yjs 实时协同：房间与权限、awareness 只读降级、2 秒防抖落盘、与版本链对账 |

### 四、AI 能力（自部署模型）

| 图 | 类型 | 说明 |
|----|------|------|
| [08-ai-rag](out/08-ai-rag.png) | 时序图 | RAG 问答：权限过滤 → 向量 + BM25 → RRF → Rerank → 出口二次鉴权 → 流式作答 |
| [09-agent-loop](out/09-agent-loop.png) | 流程图 | Agent 循环：上下文装配、工具执行、写操作走三路合并、轮次与成文收口 |
| [10-agent-tools](out/10-agent-tools.png) | 分类图 | 19 个工具按「只读 / 联网 / 写操作 / 记忆」分类，以及 MCP 服务面共用同一实现 |
| [29-agent-resume](out/29-agent-resume.png) | 时序图 | 运行态与恢复：票据幂等、Last-Event-ID 续传、取消墓碑、资源上限 |
| [25-multimodal](out/25-multimodal.png) | 时序图 | 图片多模态（150KB 红线与去图降级）与 token 用量状态栏 |
| [12-rag-index](out/12-rag-index.png) | 流程图 | RAG 索引：触发点 → 分块 → 嵌入 → sqlite-vec → 每日对账与全量重建 |

### 五、CodeWiki

| 图 | 类型 | 说明 |
|----|------|------|
| [13-codewiki-pipeline](out/13-codewiki-pipeline.png) | 流水线 | 五阶段：拉取 → 探索 → 评审补探索 → 成文 → 发布 |
| [14-codewiki-job](out/14-codewiki-job.png) | 状态机 | 任务队列：租约、心跳、重排、重试、取消与级联删除 |

### 六、平台与运维

| 图 | 类型 | 说明 |
|----|------|------|
| [15-mcp](out/15-mcp.png) | 分层架构 | MCP 双入口（HTTP 多用户 / stdio 单用户）与共用底座 |
| [16-notify](out/16-notify.png) | 时序图 | 通知投递：落库 → WebSocket 实时 → 邮件，以及三类变更广播 |
| [19-comments](out/19-comments.png) | 流程图 | 评论与行内批注：可见性规则、楼中楼、`@` 提及、上限与防刷 |
| [20-upload](out/20-upload.png) | 时序图 | 上传与文件：压缩、校验、落盘、Office 转换、导出与 PDF 路径 |
| [21-secrets](out/21-secrets.png) | 时序图 | 密钥体系：前端 SM2 加密 → 后端 SM4 入库 → 用时解密；审计留痕 |
| [22-deploy](out/22-deploy.png) | 部署拓扑 | 双域名 → nginx_proxy → 正式/测试容器 → 数据与 release 产物 |
| [23-release](out/23-release.png) | 流程图 | 发布流水线 iwiki.py：pull → test → 验收 → prod → 回滚 |
| [26-assignments](out/26-assignments.png) | 时序图 | 作业收集：建集合 → 学生提交 → 动态查看权 → 定时提醒 → 批改 |

### 七、数据模型

| 图 | 类型 | 说明 |
|----|------|------|
| [24-er-content](out/24-er-content.png) | ER 图 | 内容域：用户 / 空间 / 文档 / 版本链 / 编辑锁 / 冲突草稿 / Yjs 快照 / 云草稿 / RAG 分块 |
| [24-er-permission](out/24-er-permission.png) | ER 图 | 权限域：用户组 / 成员 / 邀请码 / 入组申请 / 三级授权 / 访问申请与邮件审批 |
| [24-er-ai](out/24-er-ai.png) | ER 图 | 用户侧：Agent 长期记忆 / 通知 / 审计 / 令牌 / 收藏与阅读 / 评论与批注 |
| [24-er-codewiki](out/24-er-codewiki.png) | ER 图 | CodeWiki 与作业收集：仓库 / 任务租约 / 文件 hash 映射 / 配额 / 作业提交与提醒 |

## 约定

- 图中括号里的英文是代码里的模块名（`services/agent/loop.ts` 等），便于对照源码
- 颜色：蓝=前端与调用方，绿=后端服务，橙=判定与治理，紫=存储与配置，灰虚线=外部依赖
- 渲染脚本会给图加白底与留白，直接插入文档即可

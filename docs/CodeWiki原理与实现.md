# CodeWiki（代码仓库 Wiki）原理与实现说明

> **产品**：sse-iwiki  
> **读者**：开发 / 架构  
> **状态**：已落地（探索流水线 + Reviewer/tool 续轮 + Markdown 高级渲染）  
> **深化方案**：[CodeWiki深化与Reviewer方案.md](./CodeWiki深化与Reviewer方案.md)（已执行）  
> **相关 API**：[API 参考 §12](./API参考.md#12-codewiki代码仓库-wiki)

用户粘贴任意 Git 地址后，系统异步克隆仓库、过滤资源文件，用 LLM Agent **自行判断项目类型**，依次探索 **业务功能 / 技术架构 / HTTP API（入参出参）**，再规划多层级 Markdown 文档树并写入全局空间「代码仓库 Wiki」。进度页可查看每一步是否完成；个人主页可管理配额、手动更新与删除（级联删文档树）。

---

## 1. 要解决什么问题

手工维护代码文档成本高、易过时。CodeWiki 的目标是：

1. **低门槛**：粘贴 Git URL 即可，无需本地 IDE 插件  
2. **可解释进度**：不只显示百分比，还要说明「功能探索是否完毕」「架构是否探索完毕」「API 是否已抽出」  
3. **专业产出**：功能清单、技术架构、API 入参/出参，语气与结构接近工程文档，而非空泛摘要  
4. **权限清晰**：文档落在**全局共享空间**，全员可看；`editorId` = 生成者，生成者可改；删除登记时删掉整棵文档树  
5. **可控成本**：进程内队列并发 1、过滤二进制/依赖、限制纳入文件数；默认使用较快的 `deepseek-v4-flash`，并允许用户改选模型  

---

## 2. 产品决策（已拍板）

| 决策 | 选择 | 原因 |
|------|------|------|
| 空间模型 | 固定空间 `space-code-wiki`（「代码仓库 Wiki」） | 避免每仓一个空间；全员可浏览 |
| 编辑归属 | `pages.editor_id` = 登记用户 | 生成者可编辑；他人默认只读（视空间/页权限配置） |
| Git 范围 | 公开仓免登录拉取；可选平台 Gitee 账号鉴权重试 | Docker 无本机 `git`；Gitee 网页 ZIP 有验证码 |
| 删除语义 | 删登记 = 递归删 Wiki 树 + 清工作目录 | 避免孤儿文档 |
| 更新策略 | 手动触发；当前为**删旧树后全量重生成** | 实现简单、结果一致；真正按 file hash 增量尚未做 |
| 默认模型 | `deepseek-v4-flash`（DeepSeek 已配置时） | 速度与费用；用户可在弹窗改选 |

---

## 3. 总体架构

```
┌─────────────┐     POST /api/code-wiki      ┌──────────────────┐
│  iwiki-web  │ ───────────────────────────► │   iwiki-api      │
│ 登记弹窗    │     GET  /api/code-wiki/:id  │  routes/code-wiki│
│ 进度页轮询  │ ◄─────────────────────────── │                  │
│ Profile 列表│                              │  code-wiki.ts    │
└─────────────┘                              │  (登记/配额/删)  │
                                             │        │         │
                                             │        ▼         │
                                             │  code-wiki-queue │
                                             │  (并发=1)        │
                                             │        │         │
                                             │        ▼         │
                                             │  code-wiki-      │
                                             │  pipeline        │
                                             │   ├ fetch (zip/git)│
                                             │   ├ filter       │
                                             │   ├ explore*     │
                                             │   ├ plan/write   │
                                             │   └ publish+RAG  │
                                             └────────┬─────────┘
                                                      │
                      ┌───────────────────────────────┼──────────────┐
                      ▼                               ▼              ▼
               SQLite code_wikis              pages @ space-     工作目录
               + progress_detail              code-wiki          (临时源码树)
```

**平台解耦**：仅依赖 iWiki 自身的 pages / RAG / AI Chat；不硬耦合 TQPD、Deploy 等其它平台。

---

## 4. 端到端流水线（如何做到的）

流水线入口：`runCodeWikiPipeline(id, mode)`（`generate` | `update`）。

### 4.1 阶段总览

| 步骤 id | 做什么 | 关键实现 |
|---------|--------|----------|
| `clone` | 拉取公开源码到工作目录（不依赖本机 `git` 二进制） | `code-wiki-fetch.ts` |
| `scan` | 递归扫仓库，忽略资源/依赖，读入源码（默认尽量全量） | `code-wiki-filter.ts` |
| `classify` | LLM tool agent + 启发式判断项目类型、是否含 HTTP API | `classifyProject` |
| `features` | 全量分批；每批 tool agent 自主 `read_file`/`grep` | `exploreFeatures` |
| `architecture` | 全量分批；每批 tool agent 追读入口/中间件 | `exploreArchitecture` |
| `api` | 有 API 则 tool agent 发现路由 + 分批追读 handler；否则 `skipped` | `exploreApis` |
| `impl`（实现深潜） | 对内核/关键模块 tool agent 追读中段实现 | `exploreImplementations` |
| `plan` | 按探索记忆规划多层级目录（强制含功能/架构/API） | `planWiki` |
| `write` | 核心页由探索 JSON 按固定模版渲染（功能/API，见 `docs/templates/`）；其它页 Writer+Verifier | `writePageDoc` + `render*Markdown` |
| `publish` | 插入 pages 树、写索引页、异步 RAG 索引、删 clone | `insertPage` + `indexPageAsync` |

每一步都会更新 `code_wikis.progress_detail`（JSON 清单）与 `stage_message` / `progress`，前端约 2s 轮询一次。

### 4.1.1 源码如何拉取（`code-wiki-fetch.ts`）

生产/Docker 往往没有 `git` 命令，且 **Gitee 网页「下载 ZIP」会返回验证码 HTML**（HTTP 200 但不是 zip），不能当压缩包解压。

当前策略：

| 平台 | 优先方式 | 说明 |
|------|----------|------|
| GitHub | `codeload` / `archive` ZIP | 校验文件头为 `PK`；拒绝 `text/html` |
| GitLab | `/-/archive/...zip` | 同上 |
| Gitee | **不走网页 ZIP** | 用 `isomorphic-git` 经 HTTPS Smart HTTP 浅克隆（`depth: 1`） |
| 通用 | 匿名失败后鉴权重试 | 若管理员配置了平台 Gitee 账号/私人令牌 |

管理员配置入口：**平台管理 → CodeWiki 源码拉取账号**（或环境变量 `CODE_WIKI_GITEE_USERNAME` / `CODE_WIKI_GITEE_TOKEN`）。公开仓一般无需配置；私有仓或匿名限流时再用。

克隆成功后删除工作树内 `.git`，后续扫描只读文件树。

### 4.2 源码过滤（为何能控住成本与幻觉面）

`collectRepoFiles` 会：

- 忽略目录：`node_modules`、`.git`、`dist`、`.venv` 等  
- 忽略扩展名：图片、字体、音视频、压缩包、`.min.js` 等  
- 默认最多约 20000 个源码文件、单文件约 500KB（可用 `CODE_WIKI_MAX_FILES` / `CODE_WIKI_MAX_FILE_BYTES` 调整；`MAX_FILES=0` 表示不限制数量）  

这样 LLM 看到的是「可分析的证据集合」，而不是整仓噪音；探索阶段再按批把证据喂给各 Agent。

### 4.3 内容探索链路（核心）

用户提交任务后，**前端只轮询进度**；内容探索全部在后端按固定链路串行完成。链路目标：把仓库里「有什么功能、怎么分层、有哪些 API」挖清楚，再写成 Wiki——**先证据、后结构、再成文**。

#### 4.3.1 总览：从文件到文档

```mermaid
flowchart TD
  A[scan 列出过滤后文件 不调用LLM] --> S[survey 文档优先初探]
  S -->|有README| S1[先读 README+docs]
  S -->|无README有文档| S2[搜索项目内文档初探]
  S -->|几乎无文档| S3[bootstrap 配置与入口]
  S1 --> B[Classify]
  S2 --> B
  S3 --> B
  B --> C[Features 分批深探源码]
  C --> D[Architecture 分批]
  D --> D2[Impl 内核实现深潜]
  D2 --> E{hasHttpApi?}
  E -->|是| F[API 分批]
  E -->|否| G[跳过 API]
  F --> H[RepoMemory]
  G --> H
  H --> I[Planner → 成文 → publish]
```

对应进度：`scan` → **`survey`** → `classify` → `features` → `architecture` → `impl` → `api` → `plan` → `write` → `publish`。

#### 4.3.0 文件如何喂给模型？（不是一股脑全塞）

**不会**把整仓文件一次性塞进同一次 LLM 调用。

| 阶段 | 喂什么 | 规模 |
|------|--------|------|
| scan | 本地扫描过滤，**不调用 LLM** | 文件列表入库（默认可达约 2 万） |
| **survey 初探** | **文档优先**：README → docs/md/adr…；没有则 bootstrap | 约十几～二十几份，**一轮** |
| classify | 目录树 + 少量配置 + **初探结论** | 约十几份 |
| features / architecture / api | 全仓**分批**（默认每批 28 个片段） | 多轮直到扫完 |
| impl | 按模块召回相关文件 | 每模块约十几份 |

排序上 README / 文档路径优先（`collectRepoFiles`、`selectProjectDocFiles`）。

#### 4.3.0b 没有 README 怎么办？

`surveyFromDocs`：

1. **有 README** → 连同其它文档初探（`readme` / `mixed`）  
2. **无 README、有项目文档** → 搜 `docs/`、`documentation/`、`wiki/`、`adr/`、`.md/.rst`、CHANGELOG、CONTRIBUTING、architecture/design/guide 等（`project_docs`）  
3. **几乎无文档** → 用 package.json / pyproject / go.mod / Dockerfile / main|index 等做 bootstrap 初探，并记下待源码核实的问题  

初探结论（暗示功能、暗示架构、入口提示、openQuestions）会注入后续深探提示词，形成「先粗后细」。

#### 4.3.2 每一步「在仓库里探什么、喂什么、产出什么」

| 阶段 | Agent | 优先看哪些路径 | 提示词注入 | 产出 |
|------|--------|----------------|------------|------|
| 初探 | Survey | README / docs / md；否则配置+入口 | 目录树 + 文档材料 | `DocSurvey` |
| 类型 | Classify | 配置与 README 样例 | **初探结论** + 目录树 | `ProjectProfile` |
| 功能 | Features | 全仓分批（文档路径靠前） | projectType + **初探** + 已累积功能 | features + howItWorks |
| 架构 | Architecture | 全仓分批 | stack + **初探** + 已有分层/模块 | layers、keyModules(isCore) |
| 实现 | Impl | 按模块 path 召回 | 模块职责 + 相关源码 | mechanism / callFlow 等 |
| 接口 | API | routes/api 优先分批 | projectType + 已发现接口 | endpoints[] |
| 记忆→成文 | Planner/渲染 | RepoMemory | 探索 JSON | Wiki 页 |

#### 4.3.2a 功能是怎么「提取」出来的？

不是只列「有登录功能」，而是两层：

1. **是什么（description）**：用户可感知能力与边界  
2. **怎么做的（howItWorks）**：入口文件/函数、主流程、关键数据结构或配置  

做法：

```
全量源码按优先级排序 → 每批约 28 个文件喂给 Features Agent
  → 要求输出 features[].howItWorks（实现要点）
  → 按功能名合并多批结果（保留更长的 description / howItWorks）
  → 全部批次结束后写入「项目功能」Wiki 页
```

证据不足时 howItWorks 写「源码未体现」，禁止编造。

#### 4.3.2b 架构「内核」是怎么挖实现的？

两段式：

```
① Architecture 分批扫仓
     → 产出 keyModules[]，并标记 isCore=true
       （调度器 / 运行时 / 主循环 / 框架底座 / 消息总线等）

② Impl 深潜（exploreImplementations）
     → 内核模块优先，最多深潜约 16 个
     → 用模块 path / 名称 token 从全仓召回相关源码（最多约 18 个文件）
     → 问模型：「这个模块/内核是怎么实现的？」
     → 产出 mechanism（机制）、entryPoints、keySymbols、callFlow
     → 写入「技术架构」页的「内核与关键模块如何实现」章节
```

这样文档里既能看到「有哪些层/模块」，也能看到「内核怎么跑起来的」。

提示词原文见 [§4.6](#46-各-agent-提示词与代码同步)。

#### 4.3.3 分批探索如何「把项目内容挖完」

大仓无法一次塞进上下文，因此 Features / Architecture / API 采用同一套批处理模式（`CODE_WIKI_EXPLORE_BATCH`，默认 28）：

```
全部源码文件
  → 按「优先路径」排序（相关文件先看）
  → chunk 成 batch_1 … batch_N
  → for 每一批:
        拼提示词（含「已累积结论」+ 本批源码片段）
        → LLM 只输出 JSON
        → 与历史结果按主键合并（功能名 / 模块名 / METHOD+path）
        → 更新进度：「功能探索批次 i/N …」
  → 全部批次结束后 complete=true，再进入下一阶段
```

合并规则（程序侧，不靠模型「记住全仓库」）：

- **功能**：同名（忽略大小写）合并，保留更长 description，合并 `evidencePaths`
- **模块**：同名合并 responsibility / path
- **接口**：键为 `METHOD path`，补全更完整的 summary / 入参 / 出参

探索批次默认走 **tool agent**（`list_dir` / `grep` / `read_file`）：提示词只给文件清单与短头，由模型自主打开关键行；失败时才回退「截断片段 + 单轮补全」。API 另有路由发现 + handler 分批深挖。

#### 4.3.4 提示词如何串成「链路」

内容探索不是孤立问答，而是**上游产出进入下游提示词**：

```
Classify.projectType  ──► Features / Architecture / Impl / API 提示词
Classify.stack        ──► Architecture / Impl
Classify.hasHttpApi   ──► 是否跑 API Agent
Features 累积 + howItWorks ──► 下一批 Features；最终进 RepoMemory 与「项目功能」页
Architecture.isCore   ──► Impl 深潜排序（内核优先）
Architecture 模块 path──► Impl 召回相关源码文件
Impl.mechanism 等     ──► RepoMemory +「技术架构」页实现章节
API 累积接口列表      ──► 下一批 API
全部探索 JSON         ──► Planner / Writer
```

因此改某一环提示词时，要考虑：

1. **输出 schema** 是否仍被下游消费（如去掉 `hasHttpApi` 会断 API 分支）  
2. **批间上下文**是否仍传入（否则大仓后半批容易重复或遗忘）  
3. **核心页**是否仍由 JSON 渲染（改 Features schema 需同步改 `renderFeaturesMarkdown`）

#### 4.3.5 探索完毕与写文档的边界

- **探索完毕** = 该阶段所有批次跑完 + 合并完成（进度文案如「功能探索完毕（12 项，已覆盖 800 文件）」）  
- **不确定** = 字段写「源码未体现」，不编造  
- **写文档** = 探索全部结束后才 `plan` → `write`；中断可用 checkpoint 从当前 phase 续跑，不必重挖已完成阶段  

**Verifier**：仅对 `general` 专题页；功能/架构/API 页信任探索 JSON，避免二次改写引入漂移。

---

### 4.4 多层级文档树

Planner 输出带 `parentSlug` 的页面列表（最多约两层）。发布时按深度排序，用 `slug → pageId` 映射挂 `parent_id`。索引页目录对子页缩进列表。

`update` 模式：若已有 `root_page_id`，先 `deletePageRecursive`，再重建，保证树与登记一一对应。

### 4.5 进度如何「详细显示」

表字段 `progress_detail`（JSON）：

```json
{
  "modelId": "deepseek-v4-flash",
  "projectType": "Node/Express REST API + Vue3 SPA",
  "hasApi": true,
  "steps": [
    { "id": "clone", "label": "克隆仓库", "status": "done", "detail": "main @ abc1234" },
    { "id": "features", "label": "探索业务功能是否完整", "status": "done", "detail": "功能探索完毕（6 项）" },
    { "id": "write:api", "label": "撰写：API 文档", "status": "running" }
  ]
}
```

- `status`：`pending | running | done | skipped | failed`  
- 撰写阶段动态插入 `write:<slug>` 子步骤  
- 百分比由已完成主步骤 + 撰写子步骤加权估算（见 `progressPercentFromDetail`）

### 4.6 各 Agent 提示词（与代码同步）

> 源码：`code-wiki-explore.ts`、`code-wiki-pipeline.ts`、`code-wiki-filter.ts`（`selectProjectDocFiles`）。  
> 本节是链路各节点提示词原文；`${…}` 为运行时注入。

#### 4.6.0 Survey（文档优先初探）— `surveyFromDocs`

**在链路中的位置**：scan 之后、深探之前；建立全局图景。

**System**

```text
你是仓库侦察 Agent。只输出 JSON。任务是「初步探索」：先根据 README/项目文档（或入口配置）建立全局图景，列出后续应深挖的问题。禁止臆造文档未提及的细节；不确定写「文档未体现」。
```

**User**

```text
仓库：${repoName}
初探材料来源：readme|project_docs|bootstrap|mixed（含/不含 README）

目录摘要（全仓）：
${tree}

初探材料（文档优先 / 或 bootstrap）：
${sample}

输出 JSON：
{
  "preliminarySummary": "2～5 句：项目是做什么的、给谁用、大致怎么组织",
  "hintedFeatures": ["文档/配置暗示的功能点"],
  "hintedArchitecture": "文档暗示的架构/模块划分（没有则写文档未体现）",
  "entryHints": ["建议深挖的入口路径或模块名"],
  "openQuestions": ["深度探索时应重点核实的问题"],
  "notes": "初探备注（例如缺 README、仅有 package.json 等）"
}
```

---

#### 4.6.1 Classify（项目类型）— `classifyProject`

**在链路中的位置**：扫描之后、功能探索之前；决定后续「像不像有 API」以及下游怎么描述项目。

**目的**：判断项目类型、技术栈、是否含 HTTP API。

**System**

```text
你是资深软件架构师。只输出合法 JSON。根据证据判断项目类型，禁止臆造未出现的技术。
```

**User**

```text
仓库：${repoName}

目录摘要：
${tree}

关键文件：
${sample}

输出 JSON：
{
  "projectType": "一句话专业描述，如「Node/Express REST API + Vue3 SPA」",
  "category": "web_api|fullstack|library|cli|mobile|desktop|monorepo|docs|other",
  "hasHttpApi": true/false,
  "stack": ["主要技术栈…"],
  "summary": "2～4 句项目定位说明"
}
```

补充：解析失败时用路径/内容启发式推断 `hasHttpApi`。

---

#### 4.6.2 Features（业务功能）— `exploreFeatures`（每批一次）

**在链路中的位置**：内容探索主路径第 1 环；挖「项目有哪些能力」以及「怎么实现的」。

**目的**：抽取功能清单；每个功能尽量带 `howItWorks`（入口/流程/数据结构）。

**System**

```text
你是产品与工程双重视角的分析 Agent。只输出 JSON。功能必须可被本批源码路径佐证；禁止臆造。每个功能除「是什么」外，尽量写清「怎么实现的」（入口/流程/关键结构）。
```

**User**

```text
仓库：${repoName}
项目类型：${profile.projectType}
这是第 ${i+1}/${batches.length} 批源码（全量分批，必须尽量抽全本批功能）。
已识别功能名（勿重复，可补充细节与实现机制）：${已有功能名列表 或 「（无）」}

源码：
${sample}

输出：
{
  "features": [
    {
      "name": "功能名",
      "description": "用户可感知的能力与边界",
      "howItWorks": "实现要点：入口文件/函数、主流程、关键数据结构或配置（证据不足写「源码未体现」）",
      "evidencePaths": ["path"]
    }
  ],
  "notes": "本批备注"
}
```

---

#### 4.6.3 Architecture（技术架构）— `exploreArchitecture`（每批一次）

**在链路中的位置**：内容探索主路径第 2 环；挖分层，并标出内核/核心模块。

**目的**：归纳分层与模块；`isCore=true` 标记调度器/运行时/主循环/框架底座等。

**System**

```text
你是系统架构师。只输出 JSON。描述分层与模块；禁止幻觉组件名。可在已有结论上补充。务必标出内核/核心引擎类模块（isCore=true），例如调度器、运行时、主循环、框架底座、消息总线等。
```

**User**

```text
仓库：${repoName}
类型：${profile.projectType}
技术栈：${profile.stack 或 「未知」}
批次 ${i+1}/${batches.length}（全量分批）。

已有总览：${overview 或 「（空）」}
已有分层：${layers 或 「（空）」}
已有模块：${模块名列表 或 「（空）」}

源码：
${sample}

输出：
{
  "overview": "架构总览（可 refinement）",
  "layers": ["…"],
  "keyModules": [{ "name": "", "responsibility": "", "path": "入口或目录", "isCore": false }],
  "dataFlow": "请求/数据如何流转",
  "notes": "本批备注；指出疑似内核模块"
}
```

---

#### 4.6.3b Impl（内核/模块实现深潜）— `exploreImplementations`（每个模块一次）

**在链路中的位置**：Architecture 之后；专门回答「内核/模块是怎么实现的」。

**目的**：对 isCore 优先的模块（最多约 16 个），结合相关源码写出实现机制、入口、关键符号、调用流。

**System**

```text
你是资深实现分析 Agent。只输出 JSON。必须根据源码说明「这个模块/内核是怎么实现的」：入口、关键符号、状态/算法、调用关系。禁止编造不存在的类/函数；不确定写「源码未体现」。
```

**User**

```text
仓库：${repoName}
项目类型：${profile.projectType}
技术栈：${profile.stack 或 「未知」}

待深潜模块：
- 名称：${mod.name}
- 是否内核/核心：是/否
- 职责（架构阶段）：${mod.responsibility}
- 路径提示：${mod.path 或 「无」}

相关源码：
${sample}

请回答「它是怎么做的」，输出：
{
  "name": "模块名",
  "isCore": true/false,
  "role": "一句话角色",
  "entryPoints": ["入口文件或函数"],
  "mechanism": "实现机制（初始化、主流程、关键状态/算法、错误处理；分点写清）",
  "keySymbols": ["关键类/函数/类型名（必须出现在证据中）"],
  "callFlow": "典型调用/数据流（A→B→C）",
  "evidencePaths": ["path"]
}
```

---

#### 4.6.4 API（接口入参/出参）— `exploreApis`（tool agent；无 HTTP API 则跳过）

**在链路中的位置**：内容探索主路径第 3 环（条件执行）；挖「对外接口契约」。

**目的**：抽取 HTTP 接口，写清 method、path、鉴权、入参、出参与证据路径。  
**实现**：不再只靠「每文件截前 N 字」的单轮补全；改为两阶段 tool agent（`list_dir` / `grep` / `read_file`）：

1. **路由发现**：启发式扫路由注册 + agent `grep`/`read_file` 补全 method/path/鉴权分组  
2. **Handler 追读**：按批（默认 5，`CODE_WIKI_API_ENRICH_BATCH`）对每个接口强制追读 **controller/handler** 附近行与绑定结构体；禁止只凭 `service/interfaces` 填入参出参  
3. 失败时回退旧「片段分批」路径  

合并时优先保留非「源码未体现」字段，且 `evidencePath` 优先 controller/handler 而非 interfaces。

**深挖 System（摘要）**

```text
你是 API 文档工程师（tool agent）。对每个接口必须：
1) grep path 或 handler；2) read_file 打开 HTTP handler 附近行；
3) 继续读取 Bind/DTO/struct 与 json tag；4) 根据路由组写鉴权。
禁止只根据 service/interfaces 填入参出参。最终只输出 JSON。
```

---

#### 4.6.5 Planner（文档目录）— `planWiki`

**在链路中的位置**：内容探索结束之后；把「挖到的东西」编成 Wiki 目录，而不是再挖内容。

**目的**：基于 RepoMemory 规划多层级目录；强制包含功能 / 架构 /（有 API 时）API 页。

**System**

```text
只输出合法 JSON。规划必须服从探索结论。
```

**User**（主体）

```text
你是资深技术文档架构师。基于已完成的仓库探索结果，规划「专业、多层级」中文 Wiki。

仓库名：${repoName}
${tree}

【探索记忆】
${memory}

部分源码：
${sample}

要求：
1. 只输出 JSON：
{
  "rootTitle": "… CodeWiki",
  "pages": [
    { "title": "项目功能", "slug": "features", "parentSlug": null, "kind": "features", "focusPaths": [], "outline": "…" },
    { "title": "技术架构", "slug": "architecture", "parentSlug": null, "kind": "architecture", "focusPaths": [], "outline": "…" },
    { "title": "API 文档", "slug": "api", "parentSlug": null, "kind": "api", "focusPaths": [], "outline": "…" },
    { "title": "其它专题", "slug": "…", "parentSlug": null, "kind": "general", "focusPaths": ["真实路径"], "outline": "…" }
  ]
}
2. 必须包含 features、architecture；若探索显示有 HTTP API 则必须包含 api
3. 可再增加 2～6 个 general 页（模块深潜、部署、数据模型等），parentSlug 最多 2 层
4. focusPaths 必须来自真实路径；kind=features/architecture/api 时可为空
5. 禁止臆造模块
```

失败时回退固定模板，再经 `ensureCorePages` 强制补齐核心页。

---

#### 4.6.6 Writer（专题撰写）— `writePageDoc`（仅 `kind=general`）

**在链路中的位置**：成文阶段；补充探索未覆盖的专题深潜页。

**目的**：为非核心专题页撰写可发布中文 Markdown。`features` / `architecture` / `api` **不走 LLM**，由探索结果模板渲染。

**System**

```text
你是资深技术写作者。输出可直接发布的中文 Markdown。语气专业、结构清晰；证据不足写「源码未体现」，禁止幻觉。
```

**User**

```text
仓库「${repoName}」专题文档

标题：${page.title}
大纲：${page.outline 或 「按源码说明」}
项目类型：${exploration.profile.projectType}

【RepoMemory】
${memorySummary}

【证据】
${evidence}

要求：二级/三级标题；关键论断标注路径；可选简短 Mermaid；不要 JSON、不要整篇 markdown 代码围栏。
```

---

#### 4.6.7 Verifier（校验修订）— `verifyAndRefine`

**在链路中的位置**：Writer 之后；防止 general 页幻觉。

**目的**：检查草稿是否编造不存在的 API/类/文件；合格输出 `OK`，否则输出修订全文。

**System**

```text
你是文档校验 Agent。合格只输出 OK；否则输出修订后的完整 Markdown（无解释、无 JSON）。
```

**User**

```text
标题：${title}

【证据】
${evidence 截断至约 12000 字}

【草稿】
${draft 截断至约 12000 字}

检查是否编造不存在的 API/类/文件；论断是否可追溯。
```

---

## 5. 数据与权限

### 5.1 表

**`code_wikis`**（每人每规范化 URL 一条）：

| 字段 | 含义 |
|------|------|
| `repo_url` / `repo_url_norm` | 原始地址 / 去重键（host+path 小写） |
| `status` | `pending|cloning|analyzing|writing|indexing|ready|failed|updating` |
| `progress` / `stage_message` | 百分比与当前一句说明 |
| `progress_detail` | 细粒度清单 JSON |
| `model_id` | 本次任务使用的模型 |
| `root_page_id` | 索引页 id，打开 Wiki 用 |
| `space_id` | 固定为 `space-code-wiki` |

**`code_wiki_files`**：路径与内容 hash（为后续增量更新预留；当前更新仍全量重建）。

### 5.2 空间与删除

- 启动时 `ensureCodeWikiSpace()` 保证空间存在且为 public  
- 删 CodeWiki：`deletePageRecursive(root)` + `DELETE code_wikis` + `rm` 工作目录  
- 流水线内插页用 SQL 直写（与「系统生成」一致），`editor_id` 设为用户；发布后走现有 RAG `indexPageAsync`

### 5.3 配额

- 全局默认：`platform_settings.code_wiki_quota_default`（默认 10），管理后台可改。
- **平台管理员不受数目限制**（`quota: null`，`unlimited: true`）。
- 管理员可为单个用户设置专属上限：`platform_settings.code_wiki_quota_user:{userId}`；清除后恢复默认。
- 普通用户可在个人主页发起 **配额提高申请**：勾选管理员发邮件（流程同编辑权限申请），管理员邮件一键审批或站内「待我审批」处理；通过后写入该用户专属配额。
- 登记时按「该用户有效配额」校验（专属覆盖 > 全局默认；管理员跳过）。

---

## 6. 模型选择如何工作

1. 登记 / 更新 / 重试可传 `modelId`  
2. `resolveCodeWikiModelId`：校验是否在 `AI_MODELS` 且对应 Provider 已配置 Key  
3. 未传时：`pickCodeWikiDefaultModel()` **优先 `deepseek-v4-flash`**，否则回退到平台通用默认列表  
4. `completeChat` 复用现有 `streamChatCompletion`，把流式 delta 拼成全文（文档生成不需要 SSE 给前端）

前端登记弹窗调用 `GET /api/ai/models`，默认选中 Flash（可用时），并标注「推荐」。

---

## 7. 队列与工作目录

- **持久化队列**：表 `code_wiki_jobs`（`queued|running|done|failed`），登记/更新时写入，worker 轮询认领  
- **启动恢复**：进程启动时把 `running` 放回 `queued`，并为卡在中间态的 wiki 补 job；**不标失败**  
- **断点续跑**：工作目录 `checkpoint.json` 记录 phase / exploration / 已写页面；中断后从断点继续，clone 目录保留至成功  
- **心跳续租**：运行中每分钟刷新 `locked_at`；超时无心跳视为僵死可重新认领  
- **并发**：默认全局 1；多 API 进程时靠 DB 认领互斥（仍建议单 worker 进程跑长任务）  
- **全量探索**：默认最多纳入约 20000 个源码文件，按批（默认 28）调用 LLM，扫完才写文档；可用 `CODE_WIKI_MAX_FILES` / `CODE_WIKI_EXPLORE_BATCH` 调整  

---

## 8. 前端交互

| 界面 | 行为 |
|------|------|
| Profile「我的 CodeWiki」→ 新建 | `CodeWikiRegisterModal`：URL + 模型 → 入队 → 进度页 |
| `CodeWikiProgressView` | 轮询详情；渲染 `progressDetail.steps`；完成可打开 Wiki；失败可重试 |
| Profile 列表 | 配额、申请提高配额（邮件审批）、更新、删除、打开 |
| 管理后台 | CodeWiki 默认配额 + 按用户调整配额；**可选**配置 Gitee 拉取账号 |

同 URL 已存在且为 `failed` 时再次登记会自动按更新逻辑重新入队。

---

## 9. 关键代码地图

| 路径 | 职责 |
|------|------|
| `apps/iwiki-api/src/routes/code-wiki.ts` | HTTP API |
| `apps/iwiki-api/src/services/code-wiki.ts` | 登记、去重、配额、进度落库、删除 |
| `apps/iwiki-api/src/services/code-wiki-quota-request.ts` | 配额提高申请、邮件提醒、审批落库 |
| `apps/iwiki-api/src/services/code-wiki-queue.ts` | **持久化**任务队列 worker |
| `apps/iwiki-api/src/services/code-wiki-checkpoint.ts` | 断点续跑 checkpoint |
| `apps/iwiki-api/src/services/code-wiki-pipeline.ts` | 端到端流水线 |
| `apps/iwiki-api/src/services/code-wiki-fetch.ts` | 公开仓 ZIP / isomorphic-git 浅克隆；可选 Gitee 鉴权 |
| `apps/iwiki-api/src/services/code-wiki-git-credentials.ts` | 平台 Gitee 拉取账号存取 |
| `apps/iwiki-api/src/services/code-wiki-explore.ts` | 类型/功能/架构/API 探索与 Markdown 渲染 |
| `apps/iwiki-api/src/services/code-wiki-progress.ts` | 进度清单结构与百分比 |
| `apps/iwiki-api/src/services/code-wiki-filter.ts` | 仓库扫描与过滤 |
| `apps/iwiki-api/src/services/code-wiki-llm.ts` | 默认模型与 completeChat |
| `apps/iwiki-api/src/services/code-wiki-space.ts` | 全局空间 ensure |
| `apps/iwiki-web/src/views/CodeWikiProgressView.vue` | 详细进度 UI |
| `apps/iwiki-web/src/components/CodeWikiRegisterModal.vue` | 登记 + 选模型 |

---

## 10. 如何验证

1. 配置 DeepSeek API Key（平台管理 → AI 问答）；本机安装 `git`  
2. `npm run dev:api` + `npm run dev:web`  
3. 个人主页 → 新建 → 粘贴公开 HTTPS 仓 → 观察进度清单逐步变为 done，并出现项目类型与「功能/架构/API」结论  
4. 完成后打开 Wiki：应有「项目功能」「技术架构」，有 API 时另有「API 文档」含入参出参  
5. 删除登记后，侧栏对应文档树应消失  

部署：改 API/Web 代码需 **rebuild** 后 `up -d`；仅改配额配置可 restart。

---

## 11. 已知局限与后续方向

| 项 | 现状 | 可能演进 |
|----|------|----------|
| 增量更新 | 全量删树重建（`code_wiki_files` hash 已落库但未驱动增量） | **后续**：用 git 做增量（见 §11.1） |
| 指定分支 | 仅 `git clone --depth 1` 默认远端 HEAD（多为 main/master），无分支选择 | **后续**：登记时指定分支（见 §11.2） |
| 多实例 | DB 任务表 + 认领 | 可再加独立 worker 进程 |
| 私有仓 | 依赖本机 git 凭据 | 显式 Token / Deploy Key 配置 |
| 探索完备性 | 全量分批 + checkpoint 续跑 | 可再加 Reader 工具调用式深挖 |
| 并发 | 全局 1 | 按用户限流 + 全局上限 |
| Pro 模型用量 | 普通用户 CodeWiki 使用 `deepseek-v4-pro` 累计 ≤3 次（新建+更新合计）；管理员不限；取消排队未开跑可退还 | 可按日/按月或按租户扩展 |

### 11.1 增量更新（后续方案，未实现）

目标：手动「更新」时不再整棵删文档树，只重写变更相关章节。

建议用 **git 差分** 驱动（比单靠文件 hash 更贴近「仓库更新了什么」）：

1. 工作目录保留上次成功的 `head_commit`（已有 `code_wikis.head_commit`）  
2. `git fetch` + `git diff --name-only <old>..<new>` 得到变更路径集  
3. 与 `code_wiki_files` / 文档 `focusPaths` 求交，标记受影响的 Wiki 页  
4. 仅对这些页重跑 explore 子集（或 Writer）并更新正文；根介绍页刷新 commit/目录  
5. 无变更则短路径结束（进度提示「无源码变更」）

注意：首次生成、模型切换、结构大改（目录规划变化）仍可回退全量。实现时保持平台解耦、最小改动。

### 11.2 指定 Git 分支分析（后续方案，未实现）

**现状**：流水线固定 `git clone --depth 1 <url>`，分析的是远端默认分支；登记弹窗无分支字段；根页展示的「分支」仅为 clone 后读到的 `HEAD` 名。

**后续可做**：

1. 登记 / 更新 API 增加可选 `branch`（或 `ref`）字段；`code_wikis` 增加 `requested_branch`（与生成后 `default_branch` 区分）  
2. 前端弹窗：可选「默认分支」或填写分支名（如 `develop`、`release/1.0`）  
3. Clone：`git clone --depth 1 -b <branch> <url>`；失败时明确提示「分支不存在或不可访问」  
4. 同一仓库不同分支：去重键需纳入分支（否则会互相覆盖），或产品上约定「一仓一登记仅默认分支」  
5. 增量更新（§11.1）若落地，差分应在同一 `requested_branch` 上 fetch/diff  

优先级低于 Pro 限额与稳定性；需要时再开。

---

## 修订记录

| 版本 | 日期 | 说明 |
|------|------|------|
| v1.8 | 2026-07-25 | 源码拉取改为 ZIP + isomorphic-git；Gitee 验证码说明；平台账号配置 |
| v1.7 | 2026-07-25 | 记录「指定分支分析」后续方案（§11.2） |
| v1.6 | 2026-07-25 | 记录 git 增量后续方案；Pro 模型 3 次限额说明 |
| v1.5 | 2026-07-23 | 文档优先初探 survey；说明非一股脑喂文件、无 README 策略 |
| v1.4 | 2026-07-23 | 功能 howItWorks + 内核/模块实现深潜；文档 §4.3.2a/b |
| v1.3 | 2026-07-23 | 补充内容探索链路：分批挖仓、上下游提示词串联（§4.3） |
| v1.2 | 2026-07-23 | 补充各探索/撰写 Agent 提示词（§4.6） |
| v1.1 | 2026-07-23 | 持久化任务队列 + checkpoint 续跑；全量分批探索 |
| v1.0 | 2026-07-23 | 初版：原理、流水线、进度、模型、代码地图 |

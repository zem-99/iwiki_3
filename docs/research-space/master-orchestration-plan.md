# iwiki「科研与项目空间」Codex 自动并行实施总控文档

> 用途：把本文件整体交给 Codex。Codex 应把自己当成**总控/项目经理**，先读取现有勘察结果，再按依赖图自动拆任务、并行执行、监控进度、验收每个阶段，并在满足 Gate 后才进入下一阶段。
>
> 固定前提：**PRD 中除 iwiki 已有“万能文档”功能外，其余科研与项目空间功能均未实现，全部从 0 开发。**
>
> 已完成前置勘察：`docs/research-space/existing-iwiki-contract.md`。该文件是后续所有任务的事实基线。

---

## 0. 总目标

在现有 iwiki 主仓库中，从 0 完成「科研与项目空间」V1：

1. 导师库
2. 研究方向
3. 组会橱窗
4. 项目与竞赛

并满足以下产品约束：

- 四个模块入口统一进入科研空间的左侧导航；不再做顶部重复四按钮。
- 不开发导师详情页。
- 点击导师卡片或导师姓名，直接进入该导师绑定的现有万能文档。
- 一位导师只绑定一篇万能文档。
- 万能文档沿用现有页面、编辑器、版本、权限体系。
- 普通学生可查看导师文档。
- 导师本人可编辑自己的导师文档。
- 科研空间管理员可编辑和维护。
- 其他导师不可编辑该导师文档。
- 系统可以自动把项目/课题/竞赛招募信息同步到导师万能文档中的“系统维护区块”。
- 自动同步必须幂等，修改/撤回/结束时更新原条目，不能不断 append 重复文本。
- 课程名、技术名词、研究方向等未来可跳专门知识文档；V1 只预留统一 KnowledgeRef/KnowledgeLink 接口，目标文档不存在时安全降级，不能 404。
- PC 和移动端都能使用。
- 不重写万能文档，不引入新的 ORM，不绕开现有权限系统直接写 `pages`。

---

# 1. 已确认的仓库事实：所有对话必须遵守

总控开始时必须先阅读：

`docs/research-space/existing-iwiki-contract.md`

已确认事实包括：

- 前端：`apps/iwiki-web`，Vue 3 + TypeScript + Vite + Vue Router + Pinia。
- 后端：`apps/iwiki-api`，Node.js + TypeScript + Express。
- 数据库：SQLite + `better-sqlite3`，无 ORM。
- 数据升级：沿用 `initSchema()` + `ensure*()` + `CREATE TABLE IF NOT EXISTS` 的幂等模式。
- 主 Router：`apps/iwiki-web/src/router/index.ts`
- 主 Layout：`apps/iwiki-web/src/layouts/WikiLayout.vue`
- 桌面主导航：`apps/iwiki-web/src/components/AppRail.vue`
- 移动导航：`apps/iwiki-web/src/components/MobileTabBar.vue`
- 万能文档是 `Page` 的 `pageType='universal'`，不是独立业务详情页。
- 文档访问入口：`/space/:spaceId/page/:pageId`
- 万能文档已支持指定编辑者：`page_editors` / `editorUserIds`。
- 后端已有真实 ACL；不能只靠前端隐藏按钮。
- 可复用版本保存：`savePageWithMerge()`。
- 现有通用建页逻辑主要还在 `routes/pages.ts`，尚未形成稳定 create service。
- 现有程序化更新不等于“系统受管区块 patch”；没有 system principal。
- 仓库内目前没有导师、研究方向、组会、竞赛、项目、招募真实业务数据。

任何 worker 如果发现与上述事实冲突：
1. 不得自行忽略；
2. 必须在 handoff 中记录证据；
3. 报告总控；
4. 总控决定是否修订 Contract。

---

# 2. 总控工作方式

## 2.1 总控会话职责

总控会话编号：`M0`

M0 不承担大块业务实现。M0 负责：

- 维护依赖图；
- 创建/分配 worker；
- 建立 Git worktree/branch；
- 检查每个 worker 的输出；
- 合并完成的分支；
- 更新统一状态板；
- 运行 Gate 验收；
- 决定是否允许下一阶段启动；
- 处理跨模块冲突；
- 最终集成。

若当前 Codex 环境支持子代理/并行任务：
- 直接按本文创建并行 worker。

若当前环境不支持自动创建多个独立会话：
- 不要假装已经并行执行；
- 自动创建 worktree 和每个 worker 的 prompt 文件；
- 输出“需要用户打开的 worker 列表”；
- 用户只需要分别在对应 worktree 启动 Codex 并粘贴对应 prompt；
- M0 继续作为总控监控各分支状态。

## 2.2 Git 并行规则

### 最高优先级：仅限本地 Git

整个科研与项目空间开发、测试、集成、验收过程中，所有 Git 操作默认仅限本地。

允许的本地操作：

- `git status`
- `git diff`
- `git add`
- `git commit`
- `git branch`
- `git switch` / `git checkout`
- `git worktree`
- 本地 merge / rebase

未经用户明确、单独授权，绝对禁止任何远程写操作，包括但不限于：

- `git push`、`git push origin ...`
- `git push --force`、`git push --force-with-lease`
- 创建远程 branch
- 推送 tag
- 创建 Pull Request / Merge Request
- 调用 Gitee/GitHub API 修改远程仓库
- 上传 release
- 修改远程仓库设置

即使 C01～C17 全部完成并通过验收，也只能停留在本地 Git 仓库。最终是否推送到 Gitee、推送哪个分支、推送哪些 commit，必须等待用户后续明确授权。

任何 worker 如果发现必须远程写入才能继续，必须停止相关操作，在 handoff 与状态板中标记 `BLOCKED`，写明所需远程动作并等待用户确认，不得自行执行或用其他工具绕过。

主仓库：

`C:\Users\huang\iwiki`

主仓库尽量只给 M0 使用。

推荐创建：

`C:\Users\huang\iwiki-worktrees\`

每个 worker 使用独立 branch + worktree，格式：

```text
branch: codex/research-cXX-<short-name>
worktree: C:\Users\huang\iwiki-worktrees\cXX-<short-name>
```

禁止多个并行 worker 同时在同一个工作目录直接改代码。

每个 worker 完成后必须：

1. 运行自己职责范围内的验证；
2. 创建 handoff；
3. `git status` 确认无意外文件；
4. 提交 commit；
5. 把 commit hash 写入 handoff；
6. 状态标记为 `REVIEW_READY`。

M0 检查后才 merge。

## 2.3 模型调度与可核验性

目标模型分配：

- M0：GPT-5.6 Sol Medium。
- C04、C05、C06、C08、C09、C10、C11、C12、C13、C15：GPT-5.6 Terra Medium。
- C07、C14、C16：GPT-5.6 Sol High；最终 review 和 merge 前检查也必须由 Sol High 完成。
- C17：GPT-5.6 Luna；不可用时使用 Terra Medium。

执行规则：

1. 独立 Codex conversation/session 必须在该 conversation 中选择目标模型。
2. multi-agent subagent 只有在创建调用明确支持相应 model/effort override 时，才可声称应用了该配置。
3. 若运行时不提供 model/effort 查询，状态输出必须写 `UNKNOWN`，并可另列 spawn 时请求的配置；不得把计划值或 spawn 请求值冒充为运行时实测值。
4. 当前调度环境未暴露的模型不可伪装为已切换；保留现有 branch/worktree/代码进度，待可用的正确模型从下一 turn 继续。
5. Terra Medium 对同一问题连续失败两轮后升级 Terra High；仍失败再升级 Sol High。
6. 普通 CRUD/UI 不无故升级到 Sol High。
7. 每次创建 worker 后输出：`CXX | actual model | actual reasoning | branch | worktree`。无法核验 actual 值时写 `UNKNOWN`。
8. 模型切换不得导致重做已经完成的代码。

---

# 3. 统一状态板

M0 第一件事创建：

`docs/research-space/execution-status.md`

模板：

```markdown
# Research Space Execution Status

| ID | Task | Depends On | Can Parallel | Branch | Status | Last Check | Blocking | Commit |
|---|---|---|---|---|---|---|---|---|
| C00 | Existing iWiki reconnaissance | - | no | master | DONE | ... | - | ... |
| C01 | Toolchain baseline | C00 | yes | ... | READY | | | |
| C02 | Domain contract | C00 | yes | ... | READY | | | |
...
```

状态只能使用：

- `WAITING`
- `READY`
- `IN_PROGRESS`
- `BLOCKED`
- `REVIEW_READY`
- `PASSED`
- `MERGED`
- `FAILED`

M0 每轮检查至少更新：

- Status
- Last Check
- Blocking
- Commit

---

# 4. Worker 统一 handoff 规范

每个 worker 必须创建：

`docs/research-space/handoffs/CXX.md`

统一格式：

```markdown
# CXX Handoff

## Status
REVIEW_READY

## Goal
本任务目标。

## Completed
- ...

## Files Changed
- ...

## API / Schema Changes
- ...

## Tests / Verification
- command:
- result:

## Contract Deviations
- none / ...

## Known Risks
- ...

## Blocking Issues
- none / ...

## Ready For
- 后续哪些任务可以启动

## Commit
<hash>
```

没有 handoff 的任务一律不能视为完成。

---

# 5. 依赖总图

```text
C00 已完成：现有 iwiki / 万能文档勘察
                    │
          ┌─────────┴─────────┐
          ▼                   ▼
C01 工具链/基线          C02 Domain Contract
          │                   │
          └─────────┬─────────┘
                    ▼
              ===== GATE A =====
                    │
                    ▼
C03 Schema/共享后端骨架
                    │
              ===== GATE B =====
                    │
      ┌─────────────┼─────────────┬─────────────┬─────────────┐
      ▼             ▼             ▼             ▼             ▼
C04 导师+方向后端 C05 组会后端 C06 项目竞赛后端 C07 文档Adapter C08 KnowledgeRef
      │             │             │             │             │
      └─────────────┴──────┬──────┴─────────────┴─────────────┘
                           │
         C09 前端壳/API Client（可与 C04~C08 并行）
                           │
              ===== GATE C =====
                           │
            ┌──────────────┼──────────────┬──────────────┐
            ▼              ▼              ▼              ▼
      C10 导师前端    C11 方向前端    C12 组会前端   C13 项目竞赛前端
            │              │              │              │
            └──────────────┴───────┬──────┴──────────────┘
                                   │
                         C14 导师文档自动同步
                                   │
                         C15 Seed/Import/管理补齐
                                   │
                         ===== GATE D =====
                                   │
                         C16 总集成/E2E/修复
                                   │
                         ===== GATE E =====
                                   │
                         C17 上线准备/验收说明
```

最快路径：

- C01 与 C02 同时做。
- C04、C05、C06、C07、C08、C09 六个任务可同时做。
- C10、C11、C12、C13 四个前端可同时做。
- C14 只等 C06 + C07。
- C15 可以在 C10~C14 后半段开始准备，但最终验收前必须完成。

---

# 6. Gate 规则

## GATE A：基础可开发

只有同时满足才通过：

- C01 = PASSED/MERGED
- C02 = PASSED/MERGED
- `existing-iwiki-contract.md` 存在
- `domain-contract.md` 存在
- Node 18.20.2 环境确认
- 依赖安装成功
- 至少能得到真实 build 基线
- 数据模型/API contract 已冻结为 V1

通过后才能启动 C03。

## GATE B：共享骨架冻结

必须满足：

- C03 已 MERGED
- research-space schema 初始化成功
- 共享 TypeScript 类型存在
- 通用 API response/error/pagination 约定可用
- 数据库启动时可幂等建表
- 空库启动不报错
- 不破坏现有 pages/spaces

通过后启动 C04~C09。

## GATE C：模块契约可联调

必须满足：

- C04~C08 至少全部 REVIEW_READY，关键 API 无未决 breaking change
- C09 MERGED
- 四个模块 API 路径、DTO、状态枚举稳定
- UniversalDocumentAdapter 的外部接口稳定
- KnowledgeRef resolver 稳定

通过后启动 C10~C13。

## GATE D：功能闭环

必须满足：

- C10~C15 均 MERGED
- 产品修订任务 C13R 已从包含 C14/C15 的最新 master 开发、review 并 MERGED
- 四个模块页面都能加载
- 导师卡片能进万能文档
- 权限链路可验证
- 招募发布后能触发导师文档受管区块同步
- 重复同步不会产生重复记录
- 无目标文档的 KnowledgeRef 不 404

通过后进入 C16。

## GATE E：交付

必须满足：

- C16 E2E 全部通过或有明确已接受例外
- PC/移动端关键路径通过
- build 通过
- 数据 schema 幂等
- 旧 iwiki 文档/空间核心功能 smoke test 通过
- 最终验收文档完成

---

# 7. C00：现有 iwiki / 万能文档勘察【已完成】

状态：`DONE`

产物：

`docs/research-space/existing-iwiki-contract.md`

M0 只需确认文件存在且内容没有明显过期。

不要重复做 C00，除非 master 已发生影响万能文档的重大更新。

---

# 8. C01：工具链安装与真实基线

## 依赖
C00

## 可并行
可与 C02 同时。

## 目标
让后续所有 worker 在同一真实可运行环境上工作，避免“因为没装依赖导致误判代码坏了”。

## 步骤

1. 阅读 `.nvmrc`，确认 Node `18.20.2`。
2. 检查当前 Node。
3. 切到 Node 18.20.2。
4. 在根目录按 lockfile 安装依赖。
5. 不随意升级 package。
6. 运行：
   - `npm run build`
   - 如有现有测试，按当前仓库可行方式运行
7. 记录无统一 lint/test script 的事实，不要擅自大规模引入工具。
8. 检查 `git status`，依赖安装不应产生无关代码变更。
9. 创建：
   `docs/research-space/toolchain-baseline.md`

## 不做
- 不开发科研功能。
- 不升级 Vue/Express。
- 不引入 ORM。
- 不重写 package scripts，除非只补一个非常小的测试入口且 M0 批准。

## 验收
- Node 版本正确。
- 依赖完整。
- build 的结果是“真实代码基线”，不是“缺依赖”。
- 所有失败都有日志和原因。

---

# 9. C02：Domain Contract【最关键的设计任务】

## 依赖
C00

## 可并行
与 C01 同时。

## 目标
冻结后续所有并行 worker 的业务边界、数据库结构、API、DTO、状态枚举。

## 必须设计

### 实体
- Professor
- ResearchDirection
- ProfessorDirection
- ResearchGroup/Lab
- MeetingSchedule
- Competition
- Activity/Event
- Project
- Recruitment
- TeamPost
- ProfessorDocumentBinding
- ResearchSpaceAdmin
- KnowledgeRef
- ManagedSection / SyncLog

### 关键规则
- professorId 是稳定业务主键，姓名不是。
- `Professor.userId -> users.id` 可空。
- Professor 与 ResearchDirection 多对多。
- Professor 与 Page 一对一绑定。
- `documentId -> pages.id`。
- 不把 professorId 写进 pages 核心表。
- 文档 URL 不持久化，动态按 page.spaceId + page.id 生成。
- 导师文档放非个人共享 Space。
- V1 万能文档默认优先 `pageType=universal + editorMode=block + collabMode=normal`。
- 自动同步以业务表为权威数据源，文档系统区块只是投影。
- 招募状态至少：`draft / published / ended / withdrawn`
- KnowledgeRef 目标为空时必须安全降级。

## 输出
`docs/research-space/domain-contract.md`

## 验收
文档必须包含：

1. ER 图/关系
2. SQLite 表结构草案
3. 主键/唯一约束/外键/索引
4. REST API
5. DTO
6. 通用分页
7. 搜索/筛选规范
8. 错误码
9. 权限矩阵
10. 状态机
11. ManagedSection Contract
12. Sync Contract
13. Seed/import Contract
14. 哪些 Contract 已冻结

完成后 C02 不直接写生产业务代码。

---

# 10. C03：Schema + 共享后端骨架

## 依赖
GATE A

## 目标
把 C02 的数据库与共享后端 Contract 真正落成“所有业务 worker 可以依赖的骨架”。

## 步骤

1. 创建：`apps/iwiki-api/src/db/research-space-schema.ts`
2. 按仓库现有风格实现幂等建表/ensure。
3. 接到现有数据库初始化链路。
4. 创建后端公共目录：`apps/iwiki-api/src/services/research-space/`
5. 创建共享：
   - `types.ts`
   - status enums
   - pagination helpers
   - error helpers（若现有全局已有则复用）
6. 建必要表和索引。
7. 不写各模块完整 CRUD。
8. 写 schema 测试：
   - 空 DB 初始化
   - 重复初始化
   - unique/foreign key 约束
9. 启动 API smoke test。

## 重要冲突控制
C03 是本阶段唯一允许主要修改 DB init 中央接线的 worker。

C04~C08 不要同时去改 `init.ts`。

## 验收
- 幂等。
- 空库启动正常。
- 重复启动正常。
- 旧表不受影响。

---

# 11. C04：导师库 + 研究方向后端

## 依赖
GATE B

## 可并行
与 C05/C06/C07/C08/C09 同时。

## 负责文件范围
优先：

`apps/iwiki-api/src/services/research-space/professors*.ts`
`apps/iwiki-api/src/services/research-space/directions*.ts`
`apps/iwiki-api/src/routes/research-space/professors*.ts`
`apps/iwiki-api/src/routes/research-space/directions*.ts`

## 目标
实现导师/研究方向的完整业务后端，不开发导师详情页。

## 步骤

1. Professor CRUD/service。
2. ResearchDirection CRUD/service。
3. ProfessorDirection 多对多维护。
4. 导师列表：分页、姓名搜索、方向筛选、仅看有当前课题/招募。
5. 导师卡片 DTO。
6. 返回导师的 document binding 摘要，但不返回完整万能文档正文。
7. 方向列表：featured、sort、enabled/disabled。
8. 方向 -> 导师。
9. 导师 -> 方向。
10. professor.userId 绑定接口/管理能力。
11. 输入校验、403/404。
12. 单元/route 测试。

## 不做
- 不实现文档创建。
- 不改万能文档权限核心。
- 不开发前端。

## 验收
API 与 C02 Contract 一致。

---

# 12. C05：组会橱窗后端

## 依赖
GATE B

## 可并行
与 C04/C06/C07/C08/C09 同时。

## 目标
实现 ResearchGroup/Lab + MeetingSchedule。

## 步骤

1. 课题组/实验室 service。
2. 组会 schedule service。
3. 公共列表接口：仅返回可公开且有效的 schedule。
4. 支持导师筛选、课题组筛选、状态筛选（管理端）。
5. 字段覆盖 group/subgroup/topic/weekday/start/end/meeting type/code/join note/public flag。
6. 管理员创建/更新/停用。
7. 不编造真实会议号。
8. 测试空状态、有效状态、停用状态。

---

# 13. C06：项目 / 竞赛 / 活动 / 招募 / 组队后端

## 依赖
GATE B

## 可并行
与 C04/C05/C07/C08/C09 同时。

## 目标
完成“项目与竞赛”整个业务数据层，尤其是 Recruitment。

## 步骤

1. Competition。
2. Activity/Event。
3. Project。
4. Recruitment。
5. TeamPost。
6. 列表、详情、管理写接口。
7. Recruitment 状态机：draft / published / ended / withdrawn。
8. Project/Recruitment 支持关联 professorId。
9. 生成稳定详情 URL 所需 route 参数。
10. 发布/修改/结束/撤回时产生内部领域事件调用点，但本 worker 不直接改导师文档。
11. 事件至少表达 type/sourceId/professorId/operation/timestamp。
12. 写 route/service 测试。
13. 验证重复发布请求的幂等或冲突行为。

## 验收
C14 能仅依赖这里暴露的事件/服务，不需要侵入 route。

---

# 14. C07：UniversalDocumentAdapter + 导师文档绑定 + ACL 衔接

## 依赖
GATE B

## 可并行
与 C04/C05/C06/C08/C09 同时。

## 这是高风险任务，必须小心

## 目标
建立科研业务与现有万能文档之间唯一、窄的 Adapter。

## 关键产物
`apps/iwiki-api/src/services/research-space/universal-document-adapter.ts`

## 步骤

1. 阅读现有 `routes/pages.ts`、`permission.ts`、`collab/collab-service.ts`、Page 类型、page create 逻辑。
2. 如必要，把“通用建页”从 route 中最小化提取为可复用 service；现有 route 也调用该 service，行为不能变。
3. Adapter 暴露窄接口，例如：
   - `createProfessorDocument`
   - `getProfessorDocument`
   - `resolveProfessorDocumentUrl`
   - `grantProfessorEditor`
   - `revokeProfessorEditor`
   - `updateTitle`
   - `replaceManagedSection`
4. ProfessorDocumentBinding：professorId unique，documentId unique。
5. getOrCreate 并发幂等。
6. 默认在配置的共享科研 Space 中创建导师万能文档。
7. 不硬编码 spaceId。
8. 创建文档：universal + block + normal（除非真实代码证明不可行）。
9. 指定导师 users.id 为 editor。
10. 科研管理员授权复用现有 ACL。
11. 普通学生只读策略。
12. 不给其他导师 editor。
13. 系统同步 actor 也走现有权限，不直接 UPDATE pages。
14. 处理软删除 binding 状态。
15. 测试：admin / own professor / other professor / student / sync actor。

## 关键限制
不要为“方便”直接复制一大段 pages SQL。

---

# 15. C08：KnowledgeRef / KnowledgeLink 后端 Contract

## 依赖
GATE B

## 可并行
与 C04~C07/C09 同时。

## 目标
让课程、研究方向、技术名词、实验室未来可统一跳知识文档。

## 步骤

1. 实现 KnowledgeRef resolver。
2. 支持 course / research_direction / technology / lab / other。
3. 有 documentId：检查目标存在/可访问，返回可点击 target。
4. 无目标：`clickable=false`，不生成假 URL。
5. 能复用现有 glossary 的简单“术语 -> 文档”场景就复用。
6. typed business deep link 不强塞进 glossary。
7. 提供后端 API 或清晰前端 resolver Contract。
8. 测试 404 防护。

---

# 16. C09：科研空间前端壳 + 导航 + API Client

## 依赖
GATE B

## 可并行
与 C04~C08 同时。

## 目标
先搭稳定前端框架，让 C10~C13 不争抢中央文件。

## 这是本阶段唯一主要负责中央 Router/Nav 的 worker。

## 步骤

1. 新增科研空间 route group。
2. 在 `WikiLayout` children 下挂载。
3. 左侧四个模块：导师库 / 研究方向 / 组会橱窗 / 项目与竞赛。
4. 不做顶部重复四按钮。
5. 桌面导航接 `AppRail.vue`。
6. 移动导航接 `MobileTabBar.vue`。
7. 处理 `WikiLayout.vue` 的 route-name/沉浸页判断。
8. 创建四个页面空壳。
9. 创建 `apps/iwiki-web/src/services/research-space-api.ts`。
10. 创建 `apps/iwiki-web/src/types/research-space.ts`。
11. API client 按 C02 Contract。
12. 统一 loading/error/empty state 基础组件（仅科研空间）。
13. PC/移动响应式基础。
14. build/typecheck。

## 验收
四个 route 可切换，刷新不丢，前进后退正常。

---

# 17. C10：导师库前端

## 依赖
GATE C

## 可并行
与 C11/C12/C13 同时。

## 步骤

1. 导师搜索。
2. 研究方向筛选。
3. “仅看有课题/招新”。
4. PC 三列自适应卡片。
5. 移动单列。
6. 卡片信息：头像、姓名、职称、方向 tags、课题/招募摘要、联系方式摘要。
7. 点击整卡：resolve document URL -> 进入万能文档。
8. 点击导师姓名：同一个万能文档。
9. 不开发详情页。
10. 卡片内独立链接/复制按钮 `stopPropagation`。
11. 无 document binding：安全 fallback；管理员可见处理入口；普通用户不白屏。
12. UI 测试。

---

# 18. C11：研究方向前端

## 依赖
GATE C

## 可并行
与 C10/C12/C13 同时。

## 步骤

1. Featured 方向卡片。
2. 其他/更多方向。
3. 方向不是写死 8 个。
4. 显示白话简介、前置知识。
5. 点击方向查看对应导师。
6. 导师项直接跳导师万能文档。
7. 方向/课程/术语使用 KnowledgeLink。
8. 未绑定知识文档时普通文本显示。
9. 移动适配。
10. UI 测试。

---

# 19. C12：组会橱窗前端

## 依赖
GATE C

## 可并行
与 C10/C11/C13 同时。

## 步骤

1. 组会卡片。
2. 展示导师/课题组、小组、主题、固定时间、会议方式、会议号。
3. 复制会议号。
4. 筛选导师/组。
5. 空数据 EmptyState。
6. 失效 schedule 不展示。
7. 移动适配。
8. 不硬编码真实会议号。
9. UI 测试。

---

# 20. C13：项目与竞赛前端

## 依赖
GATE C

## 可并行
与 C10/C11/C12 同时。

## 步骤

1. 固定竞赛看板。
2. 近期竞赛。
3. 活动/讲座。
4. 教师项目/课题招募。
5. 学生组队。
6. 详情 route。
7. 状态清楚展示：草稿（管理端）/招募中/已结束/已撤回。
8. 权限允许时创建/编辑。
9. 教师招募详情必须有稳定 URL。
10. 前端不负责写导师文档。
11. 移动适配。
12. UI 测试。

---

# 21. C14：导师万能文档模板 + 自动同步闭环

## 依赖
C06 + C07；最好在 GATE C 后执行。

## 目标
实现最关键的“业务数据 -> 导师万能文档”自动维护。

## 文档逻辑结构

至少：基本信息 / 研究方向 / 在研课题与本科生招募 / 项目与竞赛动态 / 代表成果 / 联系方式。

系统只维护明确受管区块，例如 `recruitments`、`projects`。人工内容不可被覆盖。

## 步骤

1. 确定受管区块的结构化表示。
2. 必须兼容现有 SlBlockEditor/Tiptap schema。
3. 不要把不完整 JSON 塞进 `pageConfig.doc`。
4. 接 C06 的领域事件。
5. 根据 professorId 找 binding。
6. 无文档时通过 C07 getOrCreate。
7. 根据当前业务数据库重新生成对应 ManagedSection。
8. 使用 sourceId 稳定定位 recruitmentId/projectId。
9. 更新不是 append。
10. 重复事件必须幂等。
11. 发布：出现。
12. 修改：原地更新。
13. ended/withdrawn：按 Contract 标状态或移除。
14. 每条动态附真实业务详情链接。
15. 记录 SyncLog：actor/sourceType/sourceId/result/timestamp。
16. 使用 syncActorUserId + 现有权限链路。
17. 不直接 update pages。
18. 测试人工内容保护。
19. 测试冲突/失败重试。
20. 测试同事件重复消费。

## 验收场景
发布一条招募 -> 导师文档出现一次；再消费同一事件 -> 仍只有一次；修改 -> 原条目变化；撤回 -> 状态同步；导师人工写的“代表成果”完全不变。

---

# 22. C15：Seed / Import / 管理补齐

## 依赖
C03~C08 基本稳定。

## 可适度并行
可在前端阶段后半程启动。

## 目标
因为仓库当前没有科研业务真实数据，先提供可靠导入能力，不编造数据。

## 步骤

1. 定义标准 import JSON/CSV 结构。
2. 导师导入。
3. 研究方向导入。
4. professor-direction 关联导入。
5. 组会排期导入。
6. 竞赛/项目/招募导入。
7. 幂等策略：stable external key + upsert。
8. dry-run。
9. 错误报告。
10. 重复执行不产生重复行。
11. 不内置虚假真实数据。
12. 如产品方提供真实文件，再用相同 importer 导入。
13. 补必要的管理员维护 API/UI 缺口。

---

# 22R. C13R：Projects Hub Revision

## 依赖

C14、C15 已进入最新 master；正式 UI reference 与竞赛 Excel 已进入仓库。

## 目标

按最终产品修订重构项目与竞赛模块，不把新增业务开发转移给 C16：

1. 首页只保留四个入口卡片：竞赛列表、竞赛 / 活动、组队广场、导师项目；PC 2×2，Mobile 单列。
2. 竞赛列表从 `docs/research-space/data/学生竞赛列表_2025_补充上一届举办时间.xlsx` 完整导入并显示科技类、非科技类两张分组表格；不伪造数据。
3. 竞赛 / 活动独立页面使用卡片流，`pageId` 必填，卡片直接进入万能文档，不新增 ActivityDetail。
4. 组队广场复用 team-post，稳定保存 `targetType + targetId`，区分 `CATALOG_COMPETITION` 与 `ACTIVITY_POST`，卡片内完整展示信息且不新增自定义详情页。
5. 导师项目独立页面复用相同卡片与发布体验，`pageId` 可选；无文档时不输出死链接。
6. 采用最终权限模型：`research_admin` 可管理全部；`content_publisher` 只能创建并维护自己发布的竞赛 / 活动和导师项目；`meeting_publisher` 只能创建并维护自己的组会；`professor_manager` 维护导师结构化信息；普通用户只维护自己的组队帖；`professor_editor` 继续通过 user-professor binding + UniversalDocumentAdapter ACL 限定到本人文档。
7. 继续保留业务 DB -> outbox -> C14 managed section sync -> 导师万能文档链路，不放宽 ACL，不覆盖人工正文。
8. 前端以 `frontend-design-spec.md` 和 `docs/research-space/ui-reference/projects-competitions.png` 为最终规范，不做大规模架构重构。
9. 后端提供统一 capabilities、research-admin-only 的用户搜索和角色授予/撤销 API，以及稳定的首位 research_admin bootstrap/assignment 机制；不得依赖前端特判、永久手改数据库或每次修改代码/.env。
10. 所有发布型记录保存创建者/发布者身份。后端按 `research_admin OR (对应 publisher AND createdByUserId=currentUser.id)` 强制校验更新、撤销；普通用户伪造写请求返回 403。

## 验收

focused tests、API build、web build 通过；写出 `docs/research-space/handoffs/C13R.md`，经 M0 review 后本地 merge。C13R merge 前不得启动 C16。

---

# 23. C16：总集成 + E2E + 回归修复

## 依赖
GATE D

## 目标
不再新增大功能，只做集成、修复和回归。

## 必测链路

### 导航
- 进入科研空间
- 左侧四模块
- PC
- 移动
- 刷新
- 前进后退

### 导师库
- 搜索
- 方向筛选
- 仅招募
- 卡片 -> 万能文档
- 姓名 -> 同一文档

### 权限
- 学生可看不可改
- 对应导师可改
- 其他导师不可改
- 科研管理员可改
- 平台管理员原能力不破坏
- `meeting_publisher A` 可创建/修改/撤销自己的组会，修改或撤销 B 的组会返回 403
- `content_publisher A` 可创建/修改/撤销自己的活动和导师项目，修改或撤销 B 的内容返回 403
- `research_admin` 可管理 A/B 的全部上述内容与科研空间权限
- 普通用户创建组会/活动/导师项目返回 403；可创建/修改自己的组队帖，修改他人组队帖返回 403
- 前端管理入口与后端 capability/逐条 ownership 一致，直接调用 API 仍由后端拒绝越权
- 权限管理 UI 可搜索已有 iWiki 用户并授予/撤销 research_admin、content_publisher、meeting_publisher、professor_manager

### 研究方向
- 方向 -> 导师
- 导师 -> 万能文档
- KnowledgeRef 未绑定不 404

### 组会
- 有数据
- 空数据
- 停用不显示
- 复制会议号

### 项目竞赛
- 列表
- 详情
- 招募发布
- 修改
- 结束
- 撤回

### 自动同步
- 发布 -> 文档
- 修改 -> 文档
- 撤回 -> 文档
- 重复事件 -> 不重复
- 人工内容不丢

### 回归
- 旧 `/spaces`
- 普通 Page
- 万能文档
- 编辑权限
- 协作相关关键 smoke
- 回收站/软删除不被破坏

## 输出
`docs/research-space/e2e-report.md`

所有修复 commit 必须可追踪。

---

# 24. C17：上线准备 / 最终验收说明

## 依赖
GATE E

## 目标
形成别人可以按文档上线和验收的最终包。

## 输出

1. `docs/research-space/README.md`
2. 数据库新增表清单
3. 配置项：researchProfessorSpaceId / syncActorUserId / 其他科研配置
4. seed/import 使用方法
5. 本地启动
6. build
7. 测试
8. 部署注意
9. 权限初始化
10. 手工验收 checklist
11. 已知限制
12. V1.1 backlog

---

# 25. M0 的持续监控循环

M0 必须重复执行以下循环，直到 C17 完成：

```text
1. 读取 execution-status.md
2. 查看所有 IN_PROGRESS / REVIEW_READY worker
3. 对每个 worker：
   - 查看 branch 最新 commit
   - 读取 handoff
   - 检查 git diff
   - 运行该任务的必要验证
4. 若通过：
   - 标 PASSED
   - merge 到总控集成分支
   - 标 MERGED
5. 若失败：
   - 标 BLOCKED/FAILED
   - 写明精确问题
   - 让原 worker 修，不随意开另一个 worker 重做同一块
6. 重新计算依赖图
7. 把所有新 READY 任务立即启动
8. 若达到 Gate：
   - 运行 Gate 验收
   - 通过才进入下一阶段
9. 每轮更新 Last Check
10. 输出简短项目状态：DONE / RUNNING / BLOCKED / NEXT
```

---

# 26. 冲突规则

出现以下情况，worker 必须停下并报告 M0：

- 需要修改 `domain-contract.md` 的冻结字段。
- 需要改变 API 路径。
- 需要改变数据库主键/外键。
- 需要改现有万能文档权限语义。
- 需要改 pages 核心表才能继续。
- 需要绕开 `canEditPage()`。
- 需要引入 ORM。
- 需要将多个业务实体重新合并成一个 JSON blob。
- 需要在前端硬编码真实导师/spaceId/userId。
- 发现其他 worker 已经修改同一中央文件。

M0 统一裁决，避免并行 worker 各自修一套。

---

# 27. 文件所有权建议

| 文件/区域 | 主要 owner |
|---|---|
| `docs/research-space/domain-contract.md` | C02 |
| `db/research-space-schema.ts` | C03 |
| DB init 中央接线 | C03 |
| professors/directions backend | C04 |
| meetings backend | C05 |
| projects/competitions backend | C06 |
| universal document adapter | C07 |
| KnowledgeRef backend | C08 |
| Router/AppRail/MobileTabBar/WikiLayout 科研入口 | C09 |
| Professor UI | C10 |
| Direction UI | C11 |
| Meeting UI | C12 |
| Project/Competition UI | C13 |
| sync service / managed section | C14 |
| import/seed | C15 |
| cross-module fixes | C16/M0 |

Worker 不应为了“顺手”改别人的 owner 文件。

---

# 28. 最终验收标准

只有全部满足才算 V1 完成：

- [ ] PRD 四个模块均从 0 建成。
- [ ] 左侧四入口完成，顶部无重复导航。
- [ ] 导师库有搜索/筛选/卡片。
- [ ] 不存在自研导师详情页。
- [ ] 导师卡片和姓名直达万能文档。
- [ ] 每位导师最多绑定一篇文档。
- [ ] 普通学生只读。
- [ ] 导师本人可编辑。
- [ ] 科研管理员可编辑。
- [ ] 其他导师不可编辑。
- [ ] 文档 ACL 后端生效。
- [ ] 研究方向与导师双向关联。
- [ ] 组会橱窗工作。
- [ ] 项目/竞赛/活动/招募/组队工作。
- [ ] 招募发布自动同步导师文档。
- [ ] 修改/撤回/结束同步。
- [ ] 同一事件重复执行不重复。
- [ ] 系统同步不覆盖人工区块。
- [ ] KnowledgeRef 未绑定时不 404。
- [ ] PC 可用。
- [ ] 移动端可用。
- [ ] SQLite schema 幂等。
- [ ] build 通过。
- [ ] 核心测试通过。
- [ ] 旧 iwiki 文档能力未被破坏。
- [ ] 最终 README / E2E / 上线说明齐全。

---

# 29. 交给 Codex 总控的启动命令式指令

```text
你现在是 iwiki「科研与项目空间」开发总控，不是单一编码 worker。

第一步：
阅读：
- docs/research-space/existing-iwiki-contract.md
- 本总控文档

第二步：
检查 git status、当前 branch、Node 环境。

第三步：
创建 docs/research-space/execution-status.md 和 docs/research-space/handoffs/。

第四步：
根据本文依赖图建立 C01~C17 状态。

第五步：
立即并行启动 C01 与 C02。
如果当前环境支持子代理/并行 agent，直接创建。
如果不支持，创建对应 git worktree、worker prompt 文件，并明确告诉用户需要打开哪两个 worker；不要假装已经自动执行。

第六步：
持续执行 M0 监控循环。
任何任务完成后必须先验收，再解锁后继任务。
所有可并行任务一旦 READY，应立即并行，不要串行浪费时间。

第七步：
除非本文 Gate 允许，不要提前开始后续阶段。

最终目标不是“写一些页面”，而是完整完成、集成、测试并交付科研与项目空间 V1。
```

---

# 30. 总控每次向用户汇报的固定格式

```text
【总进度】
已合并：Cxx, Cxx
进行中：Cxx, Cxx
待验收：Cxx
阻塞：Cxx - 原因
当前 Gate：A/B/C/D/E

【刚完成】
- ...

【正在并行】
- Cxx：...
- Cxx：...

【下一步自动解锁条件】
- ...

【需要用户决定】
无
```

原则：如果不需要用户做产品决策，不要频繁打断用户。能根据 Contract 自动继续就自动继续。只有出现冻结 Contract 冲突、真实数据缺失且必须提供、权限主体无法确定等硬阻塞时才询问。

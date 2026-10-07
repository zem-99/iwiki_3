# C16 Gate E E2E Report

日期：2026-10-06
分支：`feature/research-and-projects`
基线：`42d6d45` + 当前 C16 dirty integration diff

## 结论

**GATE E FAIL（待移动端浏览器终验）**

核心业务、权限、schema、旧 iWiki 回归、C14 同步、内容投影和类型/构建校验已通过。新增的科研空间移动端防关闭返回控件已完成代码与类型校验；但当前 Computer Use 未暴露任何浏览器 tab，尚不能把 375×812 / 320×568 的真实点击验收标为 PASS。用户明确要求本会话不执行 `build:web`。

## 自动化结果

| 检查 | 结果 | 证据 |
|---|---|---|
| API build | PASS | `npm.cmd run build:api`；TypeScript 0 error |
| Web typecheck | PASS | `vue-tsc -p apps/iwiki-web/tsconfig.json --noEmit`；0 error |
| API 全量测试 | PASS | Node 18.20.2，23 files / 144 tests passed |
| 科研前端逻辑测试 | PASS | 5 files / 27 tests passed；projects view-model 用 `tsc` 临时转译规避沙箱 esbuild `spawn EPERM` |
| diff whitespace | PASS | `git diff --check` |
| schema 幂等 | PASS | 24 张科研表；重复 `initSchema()` 保留既有 Page/Space；schema suite 6/6 |
| API/Web live probe | PASS | 外部用户进程：Web route HTTP 200；未携带登录态的 API 正确返回 401 |

## Gate E 场景矩阵

| 场景 | 结果 | 证据 |
|---|---|---|
| 四模块导航、刷新 | PASS | 真实浏览器报告与截图 `.tmp/c16-verify/`；四入口均加载 |
| PC 关键布局 | PASS | `professors-hub.png`、`directions-home.png`、`meetings.png`、`projects-hub.png` |
| Mobile responsive | PENDING | 新增返回控件后需在 375×812、320×568 重新执行真实浏览器验收 |
| Mobile back-route control | PENDING | 代码已实现：顶栏 sticky、仅移动端显示、44×44px 热区、科研内部 history 优先、按 professor/direction/paper/project/competition/activity 回对应模块；待真实浏览器逐路由点击确认后方可 PASS |
| 导师搜索/方向/仅招募 | PASS | frontend source tests 6/6；真实导师页 10 张卡 |
| 导师卡 → Universal Document | PASS | 浏览器 `professor-wu.png`；后端 binding/ACL/E2E |
| 学生/导师/其他导师/科研管理员权限 | PASS | adapter、permission、route suites；越权 401/403、last-admin guard |
| publisher ownership | PASS | meeting/activity/project route tests；A 不能修改 B，admin 可管理 |
| Direction 双向关系 | PASS | professor/direction service tests + Direction 浏览器页面 |
| Direction 无已有内容占位 | PASS | 10 个空正文 canonical key 均有真实 supplement；placeholder regression 2/2 |
| Paper 双标题/关系跳转 | PASS | VK/enriched title audit；浏览器 `paper-denseflow.png`；compact relation component |
| 组会 | PASS（代码/类型/编译） | 2 张真实卡、会议号 `117255003` 与 `992 762 574`、复制与进入会议；组会发布者可编辑/撤销自己的记录，科研管理员可管理全部，撤销后退出公开橱窗。真实浏览器终验随 Mobile 项一并待补。 |
| 项目招聘 | PASS | 智能病床卡与现有 Project Universal Document；状态 `active` |
| 项目招聘发布后编辑/撤销 | PASS（代码/类型/编译） | 招聘发布者、负责导师或科研管理员按后端 `canEdit` 显示操作；卡片可编辑并撤销；撤销最后一条公开招聘会同步取消关联 Project 并触发 C14 投影刷新。真实浏览器终验随 Mobile 项一并待补。 |
| Professor open-project projection | PASS | 黄翰导师文档显示“开放项目”；智能病床链接进入现有 Project Universal Document；重复同步不重复；招聘结束或项目关闭后链接及可见栏目消失 |
| 竞赛/活动分区 | PASS | UI 只生成“竞赛”“活动”两段；lecture 映射到活动；活动 DTO/类型检查通过 |
| source-pending 隐藏 | PASS | 服务回归覆盖；正式 feed 排除图灵 placeholder，后台记录保留 |
| 招募发布/修改/结束/撤回 | PASS | lifecycle + managed sync suites；发布者仅操作自己发布的项目/活动/组会，科研管理员可操作全部。 |
| C14 managed sync/重复事件幂等 | PASS | `managed-section-sync` 3/3；replay 不重复 revision/log |
| 人工正文不丢 | PASS | manual-body 4/4 + golden sample E2E |
| KnowledgeRef 不 404 | PASS | route/service 5/5；无目标返回 fallback DTO |
| 旧 `/spaces` / 普通 Page / Universal Document | PASS | central router、generic Page、adapter 与 permission suites |
| 编辑权限/协作 smoke | PASS | Page ACL、revision save、manual-body merge 与既有 agent/collab regressions |
| 软删除/回收站 | PASS | deleted Page 不可见、soft-deleted binding fail-closed |

## 真实内容核验

- 两场组会均为 `active/public`；吴嘉婧大组会会议号为 `992 762 574`。
- 智能病床 Project 为 `active`，关联黄翰，页面 `page-BIm46I4e`；触发“开放项目”，点击复用该 Project Universal Document。
- C14 `projects` managed section 只投影开放项目名称链接，不复制岗位、周期、标签、简介或状态；招聘发布/结束/撤回会同步刷新该投影。
- 银发经济、Virtual Embryo、AIC、荣耀均绑定现有 public Universal Page。
- 图灵 source-pending 仍在数据库，但被正式 feed 过滤。
- 竞赛时间轴显示动态银发与 Virtual 节点，不拆成重复赛事。

## Mobile back-route control 验收矩阵

| 页面 | 无科研内部历史时的安全上级 |
|---|---|
| 导师文档 | 导师库 `/research/professors` |
| Direction 文档 | 研究方向 `/research/directions` |
| Paper 文档 | 研究方向 `/research/directions` |
| 项目 / 招募详情 | 项目招聘 `/research/projects/professor-projects` |
| 竞赛详情 / Universal Document | 竞赛列表 `/research/projects/catalog` |
| 活动详情 / Universal Document | 活动 `/research/projects/activities` |
| 组会橱窗 | 科研空间安全入口 `/research/professors` |

静态证据：返回控件位于 sticky `WikiHeader`，仅 `max-width: 900px` 显示，点击热区 `min-width/min-height: 44px`；实现中无 `window.close()`，详情页旧的 `history.length` 分支也已统一替换为科研路由历史判定。真实浏览器的两档尺寸与逐项点击证据尚缺，因此本项保持 PENDING，Gate E 明确为 FAIL。

## 浏览器证据

GLM 中断前在当前外部 Windows API/Web 上生成了 17 组真实截图与 DOM 报告：

- `.tmp/c16-verify/report.json`
- `.tmp/c16-verify/activity-pages.json`
- `.tmp/c16-verify/directions-home.png`
- `.tmp/c16-verify/paper-denseflow.png`
- `.tmp/c16-verify/meetings.png`
- `.tmp/c16-verify/professor-projects.png`
- `.tmp/c16-verify/silver-economy.png`
- `.tmp/c16-verify/virtual-embryo.png`

当前 CUA 浏览器提供器未暴露 Chrome/IAB，因此没有重复启动浏览器。活动页截图生成时仍是旧混排标题；本轮代码已改为两个 section，需用户刷新 `/research/projects/activities` 做最终肉眼确认。

## 已接受例外与待补素材

1. 按用户明确指令，本轮未执行 `build:web`；`vue-tsc` 通过，API build 通过。
2. 银发赛程图/二维码与 Virtual Embryo 三张原图本地缺失，无法创建真实 asset。文档图片槽位和渲染位置已实现；禁止用无关蓝色渐变图替代。
3. 图灵来源正文缺失，正式前端隐藏而非猜测。
4. 本机默认 Node 22 与仓库 Node 18 `better-sqlite3` 二进制 ABI 不一致；本轮新增 API 用例已编译通过，但在当前会话中无法直接执行。既有 Node 18 全量结果仍为 144/144；新增用例需在 Node 18 环境复跑。

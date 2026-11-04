# iWiki 多 Agent 协作工作台 Demo

## 演示入口

- 免登录体验（仅测试域名）：https://test.iwiki.ssemarket.cn/login?demo=agents
- 登录后：首页搜索区域下方的「开启 AI 协作」横条。
- 使用原页面上的大型弹窗，不建立新的业务路由。原 AI 浮窗、AI 专页和辅导员均保留。

## 演示流程

1. 默认「多 Agent 协作」，点击「从零开始，走进 AI 科研」。观察主调度拆解、课程/科研/成长三个 Agent 并行执行、连线粒子、结果回传、汇总与流式报告。学生组织 Agent 保持未调用。
2. 清空后点击「反诈情景剧比赛什么时候举办？」。科研 Agent 先返回未找到，成长 Agent 接力查找通知。所有活动日期与资料均为虚构。
3. 点击「找到数据结构的历年真题」，只调度课程 Agent。
4. 切换「单 Agent 模式」，先选一个领域。问题超出范围时提示切换协作模式，不调用其他 Agent。
5. 任务执行时点击停止。展开输入框下的「演示选项」，可让下次课程 Agent（专属模式为当前 Agent）失败，点击回答下的「重试任务」恢复。
6. 点击资料「查看详情」打开模拟预览，点击来源标签或星图节点打开领域能力与执行详情。支持继续追问。
7. Esc 优先关闭资料预览，再关闭工作台。工作台关闭后重新打开：模式回到多 Agent，消息、任务、时间线、输入草稿与状态均清空。

## 实现与约束

- Vue 3、TypeScript；零新增依赖。
- 沿用 iWiki 的字体、主题与图标实现方式，Markdown 复用 `@sse/ui` 的 `SlMarkdownView`。
- 交互设计：浅色知识工作台、深蓝 SVG 放射星图、三个独立滚动区域、状态驱动的连线与粒子。
- 900px 以下可切换右侧面板，640px 以下使用横向领域导航和单栏聊天。尊重 `prefers-reduced-motion`。
- 组件按模态框、导航、星图、详情、时间线、资料卡、输入框、图标划分。
- `catalog.ts` 集中四个领域的名称、能力、颜色、问题与模拟资料；Super Agent 是调度角色，不是第五个业务 Agent。
- `agent-demo-runner.ts` 为可取消、确定顺序的 Mock 事件源；`useAgentDemo.ts` 只维护弹窗内存状态。
- 没有 fetch、WebSocket、SSE、后端调用、会话存储或真实资料跳转。关闭与卸载均清理所有定时器。
- 实际站点原有登录服务保持原行为。免登录演示仅挂载在测试站既有 `/login` 页面，未改动鉴权规则或授权真实数据访问。

## 文件索引

现有文件只修改 `apps/iwiki-web/src/views/HomeView.vue`（首页入口）与 `apps/iwiki-web/src/App.vue`（测试站分享入口）。

新增 `apps/iwiki-web/src/components/agent-workspace/`：

- `AgentWorkspaceEntry.vue`、`AgentDemoPreview.vue`：入口。
- `AgentWorkspaceModal.vue`：模态框、模式切换、欢迎页、对话和结果编排。
- `AgentSidebar.vue`、`AgentGraph.vue`、`AgentIcon.vue`：领域导航、协作星图与几何图标。
- `AgentDetailPanel.vue`、`AgentTaskTimeline.vue`：执行详情与时间线。
- `AgentComposer.vue`、`AgentResultCard.vue`：输入和资料卡片。
- `types.ts`、`catalog.ts`、`agent-demo-runner.ts`、`useAgentDemo.ts`：类型、配置、模拟事件与会话状态。
- `agent-workspace.css`：隔离样式、响应式与动效。

## 验证

在仓库根目录运行：

```sh
node scripts/test-agent-demo.mjs
npm run build:web
node scripts/verify-agent-demo-browser.mjs
```

- 7 项自动化测试涵盖：AI 三领域、真题单领域、反诈跨域顺序、单 Agent 越界、四个专属 Agent、取消清理、失败/重试。
- `build:web` 包含 `vue-tsc -b` 与 Vite 生产构建。
- 浏览器测试使用服务器现有 Playwright 与 Chrome，覆盖桌面、平板、390px 窄屏、模拟失败、取消、重试、关闭清空、资料预览、模式切换、减少动效和零 API 请求。
- 截图与报告：`/tmp/iwiki-agent-demo-e2e/`。

## 发布与回退

源码工作目录：`/root/SSE_Market/worktrees/iwiki-agent-workspace-20261104`。

开发分支：`feat/agent-workspace-demo-20261104`。

`scripts/deploy-agent-demo-test.py` 仅发布前端到 `/root/SSE_Market/iWiki-test/web`：先完整备份测试站旧前端、归档新构建、复制资源，最后原子替换 HTML 入口。保留旧 hash 资源供已有标签页使用，不重启容器，不覆盖 API、数据库、配置或正式站文件。

发布记录：测试目录的 `.agent-demo-web-release`；快照与 manifest 位于 `/root/SSE_Market/iWiki/releases/<release>/`；备份位于 `/root/SSE_Market/iWiki-test/backups/<release>/`。原有完整前后端发布标记 `.deployed-release` 保持原值。

如需回退，使用相应备份的 `index.html` 替换测试站 `web/index.html` 即可恢复上版入口，旧资源仍保留。此脚本只允许固定测试路径，并校验正式站 HTML 哈希未变。

## 将来接入真实 Agent

未来可将 Mock runner 替换为同类型的 SSE 事件适配器，同时接入资料 ID、权限与来源校验、真实资料路由及可靠的取消/重试语义。目前所有任务拆解、执行事件、检索数目、通知、资料和回答均为前端模拟。

## 思考轮播（2026-11-04）

聊天区的静态任务计划替换为 `AgentThinkingCarousel.vue`。每次提问均依次展示课程、科研、成长、组织四个图标与“Agent 思考中…”文案，750ms 切换一次；圆形轨道跟随轮播旋转，图标保持正向。动画只负责展示，不产生调度事件，单 Agent 模式也不额外调用其他 Agent。实际调用名单与原任务说明在轮播下方的折叠详情内，右侧星图与时间线继续反映真实执行。完成和停止后冻结动画；卸载清理轮播定时器；减少动效设置禁用旋转与过渡。

专项浏览器检查：`node scripts/verify-agent-thinking-carousel.mjs`，覆盖真题只调用课程 Agent 但四领域完整轮播、问候无业务调用但仍轮播、单 Agent 模式、停止冻结、窄屏、关闭清空、减少动效与零 API 请求。

## 导航名称（2026-11-04）

左侧体系入口改为“iwiki Multi-agent体系”。四个领域导航使用完整、加粗加深的“课程资料agent / 科研与项目agent / 学生成长经验agent / 学生组织agent”标题，取消独立的小号 Agent 副标题；长标题在窄屏自动换行。此变更仅影响导航展示。

## 多 Agent 架构冷启动（2026-11-04）

欢迎主视觉更新为“iWiki Multi-agent，让多智能体协同推演”，由独立的 `AgentArchitectureIntro.vue` 展示主从编排架构与技术链路：Super Agent（意图解析/任务拆解）→ 4 Domain Agents（领域路由/按需调度）→ Parallel Retrieval（并行检索/跨域接力）→ Synthesis（结果融合/流式输出）。补充事件驱动编排、过程可视化和 INTERACTIVE DEMO 标识。技术流程按聊天栏宽度自动排成一行或两行。首页入口同步强调“1 个调度中枢 × 4 个领域 Agent”。单 Agent 欢迎、Mock 调度与后端保持原实现。

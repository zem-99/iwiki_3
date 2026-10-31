# 黑客松优秀作品模块实施计划

> **For agentic workers:** Execute inline in this session. Review the completed change with requesting-code-review before publication.

**Goal:** 用黑客松作品横幅替换首页军理横幅，提供展厅与可分享的详情页。

**Architecture（初版记录）:** 首次测试版为前端空目录。用户随后明确要求后端与管理员维护，当前实施以 [后端与资料接入计划](./2026-10-30-hackathon-backend.md) 为准；不再使用静态 JSON 作为运行时作品来源。

**Tech Stack:** Vue 3、TypeScript、Vue Router、现有 node:test/happy-dom/esbuild。

**Spec:** 本次对话已确认的「首页精选横幅 → 黑客松作品展厅 → 作品详情」设计。

## Global Constraints

- 不引入依赖；API 与数据库按后续后端计划新增独立作品模块，沿用现有登录和组织授权。
- 作品内容仅收录用户本次提供的真实资料；不虚构团队、奖项、数量和演示地址。
- 使用现有 640px / 900px 断点、蓝白色与字体 Token。
- 作品数据缺失时展示明确空状态；截图加载失败有占位；无演示/源码链接则隐藏对应操作。
- 先测试站验收同一完整发布包，再按仓库 PR 流程进入主干和正式站；保留回滚版本。

## Task 1: 数据和展厅闭环

**Files:** apps/iwiki-web/src/features/hackathon/{catalog.ts,projects.json,HackathonBanner.vue,HackathonGalleryView.vue,HackathonProjectView.vue,HackathonCover.vue,hackathon.css,catalog.test.ts,hackathon.test.ts}

**Interfaces:** HackathonProject 包含 slug/name/summary/team/edition/category/award?/cover?/screenshots?/demoUrl?/sourceUrl?/documentUrl?/sections；filterProjects(projects,{q,edition,category})；safeLink(value)。页面接收 projects prop，默认真实 catalog，测试使用内存 fixture，不打包示例作品。

- [x] 写行为测试：搜索团队/技术、筛选组合、拒绝危险 URL、无匹配/空目录、详情缺失、无链接隐藏操作、详情路由切换。
- [x] 运行 node --import tsx --test apps/iwiki-web/src/features/hackathon/*.test.ts，确认功能缺失导致失败。
- [x] 实现 catalog、空 JSON、横幅、卡片展厅、独立详情、缺图占位与响应式样式。
- [x] 运行相同测试，确认通过。

## Task 2: 首页和路由接入

**Files:** apps/iwiki-web/src/views/HomeView.vue、HomeView.test.ts、router/index.ts、components/WikiHeader.vue。

**Interfaces:** /hackathon (hackathon)、/hackathon/:slug (hackathon-project)，沿用登录保护；首页仅替换军理横幅，军理其他入口保留。

- [x] 将首页旧横幅测试改为检查黑客松真实入口，运行确认失败。
- [x] 接入横幅、路由与页头标题；测试编译器保留真实横幅组件。
- [x] 运行首页、布局与新模块行为测试；构建前端并检查 desktop / mobile。

## Task 3: 资料、审查和发布

**Files:** docs/黑客松作品收录.md、docs/黑客松模块验收-20261030.md、用户提供的作品静态资源。

- [ ] 收录真实作品资料，核对署名、截图、演示/源码链接；若资料尚未到达继续完成独立测试。
- [x] 保存 PR99 结论和上线前两站差异记录；记录构建与行为验证证据。
- [x] 独立代码审查并修复有证据的问题，推送功能分支并创建 PR。
- [x] 构建封存 release，先部署测试站，验收首页→展厅→失效详情、窄屏和深链；真实作品详情与筛选在本地fixture验收，待真实资料到位后补线上检查。
- [ ] 通过仓库合并流程后将相同 release 发布正式站，核对文件哈希、健康与版本；记录恢复版本。

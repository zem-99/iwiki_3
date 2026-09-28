# sse-iwiki 项目长期笔记

## 仓库定位
SSE Market 软工学院知识库：多知识库空间、Markdown 所见即所得、CodeWiki、三路合并协同、权限、AI/RAG 问答。

## 结构
- `apps/iwiki-web` — Vue 3 + Vite + Pinia + vue-router；入口 `src/router/index.ts`，壳 `src/layouts/WikiLayout.vue`
- `apps/iwiki-api` — Express + TS(ESM)；`src/index.ts` 挂载 `/api/*` 路由；`src/db/init.ts` 建表与迁移
- `apps/iwiki-mcp` — stdio MCP Server（`@modelcontextprotocol/sdk`）
- `packages/sse-ui` — 共享组件库，前缀 `Sl`，不耦合业务逻辑
- `deploy/` Docker + Nginx snippet；`scripts/pack-deploy-split.mjs` 打部署包

## 关键约定（来自 docs/AI编码使用规范.md）
- 先读现有实现再写；单任务单职责；最小改动；不引入无关依赖
- 生产路径不留 console.log；敏感信息只走 .env（不提交）
- AI 默认不自动 git commit / push，除非用户明确要求
- 分支：`feature/xxx`、`fix/xxx`；不直接合并 master
- 改完说明如何 dev/build 验证

## 常用命令
- `npm run dev:api`（:3001）、`npm run dev:web`（:5173）
- `npm run build`（web + api）、`npm run pack:split` 打部署包
- 发布由服务器 `/root/SSE_Market/iWiki/iwiki.py` 负责（pull/test/prod/rollback）

## 环境
- 测试 https://test.iwiki.ssemarket.cn/ ，正式 https://iwiki.ssemarket.cn/ ；健康检查 `GET /iwiki-api/health`
- SSE（AI 流式）要求 Nginx `proxy_buffering off`

## PPT（演示文稿）模块
- 数据：`pageConfig.slides = { version: 2, size: '16_9'|'4_3', slides: [{ id, layout, background, elements[], transition }] }`；元素三类 text/image/shape，坐标是画布逻辑 pt（16:9 = 1000×562.5）；旧 v1 数据在 `parseSlidesConfig` 里自动迁移。
- 代码全在 `apps/iwiki-web/src/components/slides/`：`constants`（字体/字号 8–96/荧光笔/对齐/形状）、`layouts`（11 种版式）、`templates`（6 套）、`transitions`（8 种切换）、`SlideCanvas`（唯一渲染组件，缩略图/编辑/阅读/放映共用）、`SlidePresenter`（放映）、`useSlidesDoc`（Yjs 状态层）、`SlidesEditor`、`SlidesViewer`。
- **协同 PPT = 协同富文档同一通道**：`useYjsCollab.getYDoc()` → `usePageEditor.collabYDoc` → `SlidesEditor`；slides 存 `Y.Array<Y.Map>`、页内 `elements` 再一层 `Y.Array<Y.Map>`（元素级 CRDT）；普通文档用本地 Y.Doc，**编辑器只有一套代码**。写操作用 `LOCAL_ORIGIN` 标记，UndoManager 只跟踪本地事务。
- 保存：编辑 → 快照 → `pageConfig.slides`（协同文档自动 PATCH）+ content Markdown 投影（检索/导出）。
- 改 PPT 时的注意：任何编辑动作都要写成 Y 操作（不要直接改快照对象），否则协同端不同步、撤销栈也失效。
- 页面宽度：PPT 的查看页与编辑页进入时会**自动收起左侧全局目录栏**（`useWikiUiStore.collapseTreeForWideView` / 离开时 `restoreTreeAfterWideView`），因为画布需要整幅宽度；改 PPT 布局时别把这条去掉。
- 交互约定：PPT 文档标题 = 第一页首个文本框（编辑器 `title-change` 抛给 usePageEditor）；编辑器高度用 `measureHeight()` 实测（一屏不滚动）；文本元素双击进入自身 `contenteditable` 且**编辑期间不提交快照**（否则光标跳）；缩略图支持拖动排序/右键菜单/页间插入热区；放映铺满 `min(100vw, 100vh×比例)`。

# iWiki 会话交接文档（2026-09-29）

> 写给下一个完全没有上下文的会话。读完这一篇即可接手，不需要翻旧对话。

## 0. 环境速览

- 仓库：`D:\vscode\Program\iwiki`（**是 git 仓库**，环境信息里 "not a git repo" 是误报）
- 分支 `C`（用户的工作分支）→ 推送目标是 **upstream = xindonhub/iwiki** 的 C 分支；
  origin = chen-zirui112/iwiki 是用户个人 fork（目前落后于 upstream，用户未要求同步）
- 最新状态：`upstream/C = 99af87b`，本地与远端同步
- 工作记录文档：`C:\Users\27400\Desktop\iwiki工作记录.txt`（已建立六节格式，后续工作按格式追加）

## 1. 我们在做什么任务

主线是给 iWiki（企业知识库，类腾讯文档）的**万能文档**功能补齐评论能力：

1. ✅ **合并 upstream/master 到 C 分支**（42 领先 / 11 落后，15 文件 43 处冲突，
   双方功能尽量都保留）→ 完成，提交 `16da2e2`，已推送
2. ✅ **PDF 嵌入块的按页评论**（评论当页按钮 + 右栏锚定评论卡 + 点卡自动翻页）
   → 完成，提交 `99af87b`，已推送
3. ⏸ **PPT 的按页评论** → 用户明确暂缓。技术上：Office iframe 路线跨域拿不到页码（死路）；
   转 PDF 路线依赖服务端 LibreOffice
4. ⏳ **服务端 LibreOffice** → 进行中（见卡点）

另：桌面工作记录 txt 已追加第六节（合并）、第七节（PDF 按页评论）。

## 2. 任务进度

### 已完成并验证
- 两端类型检查全绿（`packages/sse-ui` 与 `apps/iwiki-web` 各自 `vue-tsc -b`），
  `npm run build:web` 生产构建通过；本功能后端零改动。
- 合并后已知未回归项：结构化文档（PPT/表格/简历）保存链路（baseRevNo 语义变了，见坑 6）。

### PDF 按页评论的验证清单（用户还没实机验证过！）
构建通过 ≠ 功能可用。让用户在**真实浏览器**（不是内置面板）里验证：
1. 万能文档插 PDF → 翻到第 3 页 → 工具条「💬 评论当页」→ 发一条 → 右栏 PDF 位置出卡
2. 翻到第 5 页 → 卡切换/消失；翻回第 3 页 → 卡回来
3. 点评论卡 → 正文滚到 PDF + 自动翻到第 3 页
4. 划词评论老流程回归（选中正文 → 气泡 → 评论 → 浮层定位/高亮）
5. 编辑页打开同一文档 → 无评论按钮、行为无变化

### 功能实现地图（改哪儿都知道）
- `packages/sse-ui/src/embed/SlPdfViewer.vue` — page-change 事件 + expose go（懒加载未就绪时记 pendingGo 补跳）
- `packages/sse-ui/src/embed/embed-node.ts` — RichEmbed 新选项 onCommentPage/onPageChange/registerViewer
- `packages/sse-ui/src/embed/RichEmbedView.vue` — 当前页跟踪、按钮、登记翻页接口（canCommentPage 门控）
- `packages/sse-ui/src/components/SlBlockEditor.vue` — embedPageComments 开关（默认关）、事件转发、goEmbedPage
- `apps/iwiki-web/src/views/PageView.vue` — 事件接线、updateSpy/pending/跳转的 embed-page 分支、embedCurrentPage 状态
- `apps/iwiki-web/src/components/CommentSidebar.vue` — 按「块+页」分组、按当前页显隐
- `apps/iwiki-web/src/utils/embed-page-anchor.ts` — 锚点解析/构造工具（30 行，两边共用）

## 3. 当前卡点

1. **LibreOffice 装在哪没确认**。同事说"ocr 上有 LibreOffice"，但后端转换是
   `execFile('soffice')` 本机调用——**必须与 iwiki-api 同机才有用**。
   等用户确认 iwiki-api 是否就跑在 ocr 机器上；不在的话请同事在目标机装
   （`apt install libreoffice-impress fonts-noto-cjk`，无 root 用解压版 + `LIBREOFFICE_PATH` 环境变量，代码已适配探测）。
2. **用户尚未实机验证** PDF 按页评论（上面清单）。
3. PPT 路线整体冻结，等 LibreOffice 落地后再评估。

## 4. 接下来要做什么（按优先级）

1. 催用户跑上面的验证清单，有问题修 bug
2. LibreOffice 确认可用后：
   - 验证转换：插 PPT 看预览是否变成 pdfjs 黑色工具条（而不是"由 Office 在线预览提供"）
   - 转换通了 PPT 自动获得按页评论（转成 PDF 的 ppt 走的就是 PDF 那条路，前端零改动）
   - 做**存量 PPT 一键重转**入口（对已有 ppt 嵌入块调 `/uploads/convert-office` 现转一次）
3. 可选二期：PDF 工具条每页评论角标（需动态数据穿透 nodeView，先前判断暂缓）
4. 用户提过但未要求实现的：PPT iframe 模式「手动选页」兜底（方案已讨论：下拉选页 + 页评论，不能自动翻页）

## 5. 新会话必读的坑（本会话踩过/确认过的）

**合并相关：**
1. `apps/iwiki-web/src/components/SlidesViewer.vue` 旧文件**保持删除**（组件化在
   `components/slides/`），master 对旧文件的移动端修复已被新组件覆盖，别恢复它。
2. 图片节点已融合：`EmbedImage`（`packages/sse-ui/src/embed/image-node.ts`）=
   官方 Image + **caption 属性** + 评论 nodeView，节点名仍叫 `image`。
   编辑器 schema 只能有这一个 image 节点；查看端 SlDocViewer 用 CaptionImage（兼容）。
3. 协同 `useYjsCollab`：以**幂等 watch（值相等即跳过）**为准，不要再引入
   master 的 applyingRemote 竞态标志（它的 `!synced` 早退会破坏断线续写）；
   preferLocal（草稿保护）已并入 sync 流程。
4. 草稿基线 `baseRevNo` **永不置 0**（置 0 → 服务端 409 保存死循环，master !37 修复）；
   C 分支旧代码里 `isStructured ? 0` 的写法已废弃。
5. pages 表**双列并存**：`allow_all_edit` + `permission_mode`，INSERT 两列都要；
   `/permissions` 路由与前端 savePermissions 已带 allowAllEdit（仅 public 生效、不传即不动）。
6. 合并中未保留的（用户已知情，别"修复"回去）：master 的斜体大标题设计
   （标题统一正体 + --sl-doc-* 变量）、applyingRemote 机制、旧 SlidesViewer 移动端 CSS。

**排版/编辑器体系：**
7. `--sl-doc-*`（`packages/sse-ui/src/styles/tokens.css`）是排版刻度唯一真源，
   组件一律 `var()` 引用；数值已对齐 master 新层级（字重 700、h2 1.375rem…）。
   改字号改 tokens，别在组件硬编码。
8. **万能文档查看页 = SlBlockEditor readonly 分支**（PageView.vue），
   不是 SlDocViewer；SlDocViewer 只服务富文档（doc 类型）。改嵌入块行为动前者。
9. 修改 `@sse/ui` 后无需先构建——web 端 vite alias 和 tsconfig 都直连源码
   `packages/sse-ui/src/index.ts`。

**按页评论契约：**
10. 锚点格式：`anchor_json = {"kind":"embed-page","blockId":...,"embedKind":"pdf","page":N}`，
    `quote = 《文件名》第 N 页`。分组键**必须含 blockId**（`embedpage:<blockId>:p<N>`），
    否则跨块同名文件评论会并组。
11. `embedPageComments` 开关默认关：只有 PageView 只读分支传 true；
    PageEditorSurface 的 BlockEditorApi 接口里 goEmbedPage 是可选方法。

**工程纪律：**
12. **别用 `git add -A`**：会把 `output/`（用户交付文档）和
    `scripts/tmp-make-docx.py`（用户临时脚本）卷进暂存区——明确列文件再 add。
13. 用户说"推送到 iwiki 的 C 分支" = `git push upstream C`（主仓），不是 origin。
14. 前端交互验证别用内置浏览器面板（IAB）跑块编辑器页——必卡死并拖垮整个面板，
    让用户在真实浏览器验证（历史经验，memory 里有记录）。
15. 部署约束：生产 API 前缀 `/iwiki-api`（`VITE_API_BASE` 构建期注入，换环境要重新 build）；
    pdfjs worker 走 jsDelivr CDN；用户无权改主站 Nginx。
16. 代码注释风格：中文、密度高、解释"为什么"（约束/坑/取舍），新代码要匹配。

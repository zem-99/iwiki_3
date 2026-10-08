# 课程模块加载性能与版本自愈（2026-10-08）

针对测试站反馈的三个问题：页面切换秒级加载、点“资料广场”闪现旧版页面、科研两个空入口。本文记录问题出处与处理方式。

## 一、切换页面出现“正在确认空间内容 → 正在加载课程资源”两段等待

出处（都在前端，接口本身毫秒级）：

1. `src/views/SpaceView.vue` 每次进入空间都请求 `GET /course-resources/context`，且用 `v-if` 把整个内容区挡住，后续请求全部被它串行卡住。
2. `src/layouts/WikiLayout.vue` 的课程左侧导航（`useCourseNavigationContext`）对同一次导航又独立请求一次同一个接口，一次导航打两次。
3. 年级卡片、课程卡、资料列表项用的是 `<a href>`，普通左键点击等于整页刷新：重启应用、重拉空间目录与课程数据。
4. 上下文返回后才挂载课程列表，再发 `libraries/:id`、`courses`、`teachers` 三个请求。

处理：

- 新增 `src/composables/course-resources/course-context-cache.ts`：按 `账号 + spaceId + pageId` 做并发合并 + 30 秒 TTL 复用 + 账号隔离。
  - 布局与页面视图共享同一份请求，同一次导航只请求一次。
  - `peekCourseContext()` 同步读缓存用于首帧直出，`loadCourseContext()` 保证不返回过期数据。
- `SpaceView`、`PageView`、`PageEditView`、`SearchView` 全部改走该缓存；命中缓存时不再显示“正在确认空间内容”。
- `useCourseNavigationContext` 在同属一个课程库的空间之间导航时保留当前导航（跨库/非课程空间仍立即清空），侧栏不再一收一展。
- `src/utils/app-link.ts` + 课程模块各处链接：href 保留（右键、新标签、复制链接、SSR 断言不变），普通左键点击改为路由内跳转，取消整页刷新。
- 年级卡片鼠标悬停/键盘聚焦即预取目标空间的上下文（`prefetchCourseContext`，由 `SpaceDocumentList` 注入），点击后无需等待。

## 二、点“资料广场”先闪旧版页面再回到新版

- 资料广场双入口是 2026-10-06 的改版（见 `plaza-redesign.md`）。闪出的旧页面没有 eyebrow、没有“返回首页”栏、也没有课程左侧导航，只可能来自浏览器里仍在运行的旧版本应用。
- 部署脚本只覆盖不清理：`scripts/pack-deploy-split.mjs` 拷贝前端产物时不会删除服务器上旧 hash 的 chunk，加上 `assets/` 是 `immutable` 一年缓存，部署前打开的标签页可以继续跑旧界面，直到某个 chunk 失效才被动失败。

处理：

- `src/utils/version-recovery.ts`（在 `main.ts` 安装）：懒加载 chunk 失败时（`vite:preloadError` 与 `router.onError` 的动态导入失败）自动整页重载一次，10 秒保护窗口避免刷新死循环 → 旧会话在下次点击时直接静默升级到新版本。
- `scripts/pack-deploy-split.mjs` 的部署说明改为“整目录替换并清理旧文件”（`rsync -a --delete` 或先清空目录），从根上避免旧页面可达。
- `index.html` 与 `assets/` 的缓存头保持不变（no-store / immutable 组合本身是正确的）。

## 三、科研与项目下的“科研组”“科研宣传资料”空入口

- 出处：`apps/iwiki-web/public/knowledge/research/app.js` 的 `portalSections`；两个栏目只有“内容正在准备”的预留页。
- 处理：从 `portalSections` 移除这两项，旧深链接兜底为“这个文档还未收录”；后端预留接口与 `ResearchModuleId` 保持不变，后续确定需求可直接恢复前端入口。详见 `docs/research/portal-navigation.md`。

## 验证

- 单元测试：`course-context-cache.test.ts`（并发合并、TTL 复用与过期重取、文档维度区分、账号隔离、失败不污染缓存）、`useCourseNavigationContext.test.ts`、`research-portal.test.ts`。
- 组件 SSR 测试：课程导航、课程卡、广场、资料弹窗的 href 输出与改造前一致。
- 构建：`npm run build -w iwiki-web`。
- 端到端（本机隔离 fixture：本地 API + vite，大一预置 3 门课，Edge 无头驱动）：
  - 直接进入大一空间，课程卡渲染 3 张；进入过程中不再出现“正在确认空间内容”。
  - 从大一进入资料广场：一次到位渲染 `.plaza`（eyebrow“课程教学资源库 / 共享资料”，`.course-library` 为 0），没有旧版页面闪现。
  - 全程 `window` 标记存活，说明没有发生整页 reload（`<a href>` → 路由内跳转生效）。
  - 从广场返回课程资料根：年级卡片 3 张，`/course-resources/context` 新增请求数为 0（缓存命中）。
  - 控制台无 pageerror，涉及的后端请求全部 200。
- 已知遗留（本次未改动、非回归）：冷启动进入年级空间时，`SpaceView` 模板的 `v-if="!loading"` 门控会让 `SpaceDocumentList` 重新挂载，叠加 `setGrade` 触发，`libraries/:id`+`courses`+`teachers` 会多发两组。因为上下文已缓存，这段时间用户看不到阻塞提示。若后续要压掉，可让 `loadLibrary` 复用同一套 in-flight/TTL 去重，或让 `activeGrade` 的 watch 成为年级数据的唯一触发者。

## 贡献弹窗的打开延迟（2026-10-08 二轮）

出处：`views/PageView.vue` 的 `openCourseContribution()` 与 `components/SpaceDocumentList.vue` 的 `openContribution()`。

原实现点击后并发 6 个请求（`大一/大二/大三/大四/其他` 各一次 `courses?grade=X` + 一次 `teachers`），**全部返回才 `contributionOpen = true`**。本地毫秒级看不出，跨公网时用户要盯着按钮等最慢的那个请求。而且 `listCourses` 不带 `grade` 就是全量，`CourseContributionModal` 本来就自己按年级分组，5 个年级请求是纯浪费。

处理：

- 点击立即开窗，弹窗内显示「正在加载课程与教师列表…」并锁定表单（`optionsLoading` prop 并入 `locked`），提交按钮同步禁用。
- 请求收敛为 2 个：`Promise.all([listCourses(id), listTeachers(id)])`。
- 弹窗的预选当前课程改为**等目录到位后再选**（`selectInitialCourse()`）：`selectCourse` 对不在列表里的课程会判成「资料库与课程上下文不一致」，先开窗后取数时不能再提前调用。
- 回归测试：`CourseContributionLoading.test.ts`（目录未到位→锁定+提示；到位→解锁并预选当前课程）。

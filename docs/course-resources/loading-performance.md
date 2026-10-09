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

## 全层级「点入即可见」（2026-10-08 三轮）

用户反馈根空间、年级、课程文档页、成长专题四处仍有秒级延迟。逐条定位与处理：

1. **根空间闪「正在加载课程资源…」**：`CourseLibraryContent.vue` 的提示条件是 `loading`，而根视图（`isHome`）只渲染年级入口与页脚，根本不使用课程列表——在等一个本页用不到的数据。改为 `loading && !isHome` 才提示。
2. **进年级的秒级延迟**：`useCourseLibrary.setGrade` 原来直接 `loadLibrary(grade)`，进年级会**重发** library + `courses?grade=X` + teachers 三个请求；但课程列表本就由视图按 `activeGrade` 本地过滤（`CourseLibraryContent.vue` 的 `visibleCourses`），而进根空间时已经拉过全量。现在：课程列表**始终取一次全量**，`setGrade` 只改本地过滤条件 → 切年级 **0 请求、0 loading**。
3. **课程文档页「正在加载课程资料…」**：课程卡点击时把已经拿到手的 `Course` 通过路由 `state` 带给文档页（`CourseCard.vue`、`SpaceDocumentList.openCourse`），页面用 `displayCourse = 真实详情 ?? 带过来的快照` **立即渲染页头**；资料列表未到位时由 `CourseDocumentContent` 的 `pending` 属性在资料区显示一行提示，替代整页空白。
4. **成长板块 iframe 专题（保研／实习求职）**：新增 `utils/document-prefetch.ts`，在成长指南卡片悬停/聚焦时用 `rel="prefetch" as="document"` 预热 `knowledge/<topic>/index.html`（只预热文档本体，不执行目标应用，避免重复数据请求与副作用）。

预取扩展：课程卡悬停/聚焦即预取该课程文档页的上下文（`prefetchCourseContext(spaceId, pageId)`，此前只支持按空间预取），课程页因此不再出现「正在确认空间内容」。

回归测试：`useCourseLibrary.test.ts` 新增用例锁定「课程列表只取一次全量 + 切年级不发请求且不回到 loading」。

边界：无缓存、无预取的**首次跨模块进入**仍需一次网络往返（公网 30–100ms 量级），这是网络下限；上述处理让模块内所有层级切换与悬停过的入口达到「点入即可见」。

## 阶段一：前端缓存、并行与入口预热（2026-10-08 四轮重做）

第四轮曾整体落地后因线上「页面无法加载」被回滚（`f82e101`），本轮按「先前端、后后端」分阶段重做。**本节只覆盖前端部分**；服务端读路径的扇出问题见下一节（阶段二）。

| 现象（用户报告） | 出处 | 处理 |
| --- | --- | --- |
| 进年级闪「正在加载课程资源…」 | 进年级空间 = 视图重新挂载，`useCourseLibrary` 挂载即发 3 个请求（库配置 + 全量课程 + 教师） | 年级之间切换不再清空课程库状态（`SpaceView.vue` 的 `contextCovers`）+ 课程库快照播种（`course-library-cache.ts` + `useCourseLibrary` 的 `seed` 选项）|
| 进课程卡「正在加载课程资料…」 | `PageView.vue` 等库快照（3 个请求）到位才发 `getCourse`，纯串行多一个往返 | 课程详情与库配置并行取（`/context` 一到就发 `getCourse`）+ 悬停课程卡预热 PageView 路由分块 |
| 资料广场超长停顿 | 首屏列表是服务端最慢的一次读（见阶段二）；前端又无任何缓存 | 广场 SWR（`course-plaza-cache.ts`）+ 左侧导航悬停链式预热（`/context` → 广场首屏）|

要点：

1. **引擎选择**：缓存一律「stale-while-revalidate + 并发合并 + 写路径失效代次」，**真实请求照发**，只负责首帧不闪加载态 —— 因此 loading / denied / 权限语义与写路径可见性都不变（`useCourseLibrary` 不传 `seed` 时行为与从前逐字一致，既有单测不受影响）。
2. **依赖方向**：`services/auth-token.ts` 把令牌读写单独成模块，缓存层只 import 它，不 import `services/api`（后者会连带拉进 UI 组件，令纯逻辑单测必须编译 `.vue`）；`services/api.ts` 原样再导出，既有调用点不变。
3. **预热不跨层**：`document-prefetch.ts` 不 import 任何视图，PageView 分块加载器由 `router/index.ts` 注册；课程卡只调 `warmCourseDocumentView()`。
4. **侧栏只上报意图**：`CourseNavigation` 新增 `warm` prop（与 `useCourseNavigationContext` 的依赖注入风格一致），预取用什么 client、怎么串联由 `WikiLayout` 决定。

### 实测（`scripts/measure-navigation.mjs`，无头 Edge + CDP，本地全栈 24 门课 / 240 份资料）

口径：从「触发点击」到「目标页面内容进入 DOM」。

| 步骤 | 首次（无预热） | 再次进入 |
| --- | --- | --- |
| → 大一 | 105–260 ms | **4–6 ms** |
| → C语言程序设计1（课程文档页） | 112–135 ms | **11–18 ms** |
| → 课程资源 / 课程资料 | — | 3–7 ms |
| → 资料广场（直接点击） | 501 ms（服务端读路径，见阶段二） | — |
| → 资料广场（**侧栏悬停预热后**） | **3 ms** | — |

新增回归测试：`course-library-cache.test.ts`（播种 / 账号隔离 / 单库失效）、`course-plaza-cache.test.ts`（并发合并 / 键隔离 / 飞行中失效不回填 / 失败可重试）。前端全量 176 例 174 过，2 例失败与改动前完全一致（PDF worker 构建用例、`wiki.root-spaces`，均为既有 Windows 环境问题）。

边界：**无缓存且未悬停**的首次进入仍需一次网络往返（本地 105–135 ms，公网叠加 RTT）；广场首屏的直接点击耗时由服务端读路径决定，需阶段二解决 —— 这是本节无法覆盖的部分。

## 阶段二：服务端读路径消扇出（2026-10-08 四轮重做）

阶段一让「悬停过的入口」实测 3 ms，但**直接点击资料广场**仍有 501 ms（本地全栈 24 课 / 240 资料）—— 瓶颈在服务端：`getPlaza → searchLibrary → 逐课程 queryCourse → 逐资料 assertPage`，而 `assertPage` 每次都要重建访问上下文（8 条全局查询，含全表 `pages` 扫描）+ 受管文档判定（5～6 次读库，含空间树上溯）；`resourceDto` 每份资料再查 2 次库；`listTeachers` 每门课重跑一遍。

### 基准（`apps/iwiki-api/scripts/bench-course-query.ts`，40 门课 / 480 份资料，本机）

| 接口 | 改动前 | 改动后 | 提升 |
| --- | --- | --- | --- |
| `GET /libraries/:id/resources`（资料广场） | 805.3 ms | **45.7 ms** | 17.6× |
| `GET /libraries/:id/resources?（筛选）` | 793.7 ms | **35.7 ms** | 22× |
| `GET /libraries/:id/courses` | 85.9 ms | **6.8 ms** | 12.6× |
| `GET /courses/:id`（课程文档页） | 17.5 ms | **4.8 ms** | 3.6× |

### 做法

- **`CourseHostScope`**（`host-scope.ts`，只有 `import type`，`contracts.ts` 仍无运行时依赖）：一次读查询只构建一份访问上下文，沿 `assertPage` / `assertLibrary` 的**可选第四参数**传下去 —— 既有调用点一个不改。
- **受管文档快照**（`createManagedPageSnapshot()`）：一次性装载库配置、空间树审批结果、登记页归属（只装登记索引页与资料页，按 400 个一批分块查询，不扫全表）。
- **库判定 / 维护权 / 教师名册按 libraryId 记忆化**（含否定结果），并记忆已校验的操作账号。
- **`resourceDto(db, row, known)`**：批量路径已握有课程与教师姓名时跳过重复查库。
- **`assertPageSync` 在批量路径用 `mapPageForList(row, context)`**：权限判定所用字段（`deletedAt` / `published` / `editorId` / `editorUserIds` / `allowedUsers` / `allowedTeams`）与 `mapPage` 同源，省掉每篇文档的编辑者与协作者查询。

### 等价性怎么证明（这次不靠"看着一样"）

上一轮这批改动部署后出现「页面无法加载」被迫整体回滚，而回滚前未能取证、根因未定。因此本轮把「判定语义不变」变成可执行的断言：

1. **快照 ≡ 逐条**：新增 `managed-page-snapshot.test.ts`，用覆盖 10 类边界状态的 fixture（正常索引页/正常资料页/已下架资料/资料页被删/资料页被搬出登记空间/索引页被删/库被停用/年级空间转私有/未登记普通页/不存在的页）逐条断言 `snapshot.isAvailable(id) === isManagedPageAvailable(id)`，并同时断言期望值（避免测试空转）；另断言审批状态与下架状态在**下一次快照**中被正确反映。
2. **不改变文档权限判定**：`assertPage` 走的是同一套 `canViewPageCore`，只换数据来源。
3. **失败兜底**：快照装载阶段抛任何异常都退化为逐条 `isManagedPageAvailable` —— 读路径优化没有能力影响鉴权本身。
4. **全量回归**：课程模块 135 例失败集合与改动前**逐条一致**；后端全量失败集合同样逐条一致（35 例全为 Windows 既有失败，如 `O_NOFOLLOW`）。

### 端到端（`scripts/measure-navigation.mjs`，本地全栈）

| 步骤 | 阶段一 | 阶段一 + 阶段二 |
| --- | --- | --- |
| → 资料广场（**直接点击**） | 501 ms | **95 ms** |
| → 资料广场（悬停预热后） | 3 ms | **3 ms** |
| → 大一（首次 / 再次） | 105 / 4 ms | 6–90 / **5 ms** |
| → 课程文档页（首次 / 再次） | 112 / 11 ms | 118 / **11 ms** |

### 上线取证协议（吸取上一轮教训）

阶段一、阶段二各自独立成提交，任一阶段出问题只需 `git revert` 该提交：

1. 部署后先登录测试站，按「**首页 → 课程教学资源库 → 大一 → 课程卡 → 资料广场**」走一遍，确认三处内容都正常出现。
2. 全程保持 DevTools 的 Console / Network（勾选 Preserve log）打开；若出现异常，**先保存 Console 报错与失败请求（URL + 状态码）再回滚** —— 上一轮就是因为没拿到登录态网页的这两份信息，才只能整批回滚并留下未定位的根因。
3. 后端侧可对照 `/iwiki-api/health` 与 `GET /iwiki-api/course-resources/context?spaceId=<课程根空间>` 的响应码。

### 2026-10-09 线上事故：课程文档页永挂「正在加载课程资料…」

部署两阶段后，从年级页点课程卡进入课程文档页时永远停在「正在加载课程资料…」。

**根因**在阶段一改写的 `PageView.vue` 的详情触发 watch：

```ts
watch([() => courseContext.value?.courseId, courseLibraryId], ([id, libraryId]) => {
  if (id && libraryId) void courseState.loadCourse(id);
});           // ← 缺 { immediate: true }
```

悬停预取命中时，`peekCourseContext` 在**组件 setup 期间**就把 `courseContext` 同步赋值，
等这个 watch 注册时两个数据源已经是终值 —— 不再发生任何「变化」→ watch 永不触发 →
`GET /courses/:id` 永远发不出去 → `detail` 恒为 null → `pending` 恒为真。

- 旧代码的第二个数据源是 `courseState.library`（异步到达），所以总能触发一次；
  `useCourseLibrary` 内部的 `loadLibrary` watch 一直带着 `{ immediate: true }`，那才是正确范式 —— 这次改写漏掉了它。
- **为什么本地端到端没拦住**：`scripts/measure-navigation.mjs` 的课程页等待条件是
  `!!document.querySelector('.course-document')`，而 **pending 骨架也渲染这个类**，于是“第二次进入 11ms”是把「骨架出现」当成了「内容出现」的假通过。
- **为什么不是后端**：干净浏览器里复现同一条链路，`context` 200（courseId/kind 正确）、`GET /courses/:id` 200（22.9 KB 完整）、全部请求 200，页面正常渲染。
- Network 里的 **304 是干扰项**：Express 的 ETag 协商缓存，浏览器会自动与缓存合并后以 200 交给 JS，与本次故障无关。

处理：

1. watch 加 `{ immediate: true }`，让「注册时上下文已就位」和「上下文稍后到达」两条路径都成立。
2. 结构化课程视图补上错误可见性：`:pending="!currentCourse && !error"`，并把 `courseState.error` 并入 `notice` —— 详情取不到时显示错误而不是永远转圈（这次故障被掩盖这么久，正是这个盲区）。
3. 修掉 e2e 的假通过：课程页等待条件改为「内容上屏 **且** 无『正在加载课程资料』提示」。

验证（本地全栈，诚实判据）：第一次进课程卡 138 ms、第二次 20 ms（此前 11 ms 是骨架）；资料广场 43 ms、悬停预热后 3 ms；前端 176 例 174 过不变。

### 已知边界

- 广场首屏在 480 份资料下仍有 ~46 ms 服务端成本（按资料数线性但不含重复读库）；
- 同一次请求内快照是只读视图：写路径（登记 / 下架）在下一次请求（新快照）生效，与改动前一致。

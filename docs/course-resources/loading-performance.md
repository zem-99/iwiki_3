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

## 服务端读路径：逐条鉴权的扇出（2026-10-08 四轮）

用户报告「资料广场加载非常久」「点进大一课程仍有零点几秒」。实测定位到根因不在前端，而在服务端的读路径复杂度。

### 量化（`apps/iwiki-api/scripts/bench-course-query.ts`，合成数据、本地 sqlite）

| 接口 | 12 门课 / 96 份资料 | 40 门课 / 480 份资料 |
| --- | --- | --- |
| `GET /libraries/:id/resources`（资料广场） | 134 ms | **786 ms** |
| `GET /libraries/:id/courses` | 20 ms | 91 ms |
| `GET /courses/:id`（课程文档页） | 11 ms | 19 ms |

广场是「按资料数 × 常数」次读库：`getPlaza` 走 `searchLibrary`，后者对**每一门课**调用 `queryCourse`，而 `queryCourse` 里：

- 每个资源一次 `host.assertPage` → 其中 `buildAccessContext()` 每次都要跑 8 条全局查询（含全表 `pages` 扫描），`isManagedPageAvailable()` 再读 5～6 次（含空间树上溯）；
- `resourceDto()` 每个资源再多 2 次查询（`getCourse` + 教师名）；
- `listTeachers()` **每门课**重跑一遍（并对每位教师逐个鉴权）；
- `assertLibrarySync()` 每门课一次（配置 + 2 次空间树上溯 + `getSpaceRow`）。

### 处理

新增 `CourseHostScope`（`host-scope.ts`，只有 `import type`，因此 `contracts.ts` 仍保持「无 db/宿主实现依赖」）：

- **一次请求只构建一份访问上下文**：`queryScope(actor)` 在查询服务入口构造 `buildAccessContext`，沿 `assertPage` / `assertLibrary` 的 scope 参数传下去。`host` 接口的第四参数是可选值，既有调用点不受影响。
- **受管文档快照**：`createManagedPageSnapshot()`（`managed-page-policy.ts`）一次性装载库配置、空间树审批结果、登记页归属（只装登记索引页与资料页，不扫全表），`isAvailable(pageId)` 与 `isManagedPageAvailable` 判定逐字等价。惰性构建：只有真的会做文档鉴权的接口才付这份成本。
- **库判定与维护权判定按 libraryId 记忆化**（含否定结果），并记忆操作账号校验。
- **教师名册按 libraryId 记忆化**；带 `q` 的接口仍先按姓名过滤再鉴权，保持原语义与工作量。
- **`resourceDto(db, row, known)`**：批量路径已握有课程与教师姓名时跳过重复查库。
- **`assertPageSync` 在批量路径直接用 `mapPageForList(row, context)`**：权限判定用到的字段（visibility / published / editorId / allowedUserIds / editorUserIds / deletedAt）与 `mapPage` 一致，省掉每篇文档的编辑者与协作者查询。

### 结果（同一基准，40 门课 / 480 份资料）

| 接口 | 改动前 | 改动后 |
| --- | --- | --- |
| `GET /libraries/:id/resources` | 786 ms | **42 ms**（18.6×） |
| `GET /libraries/:id/courses` | 91 ms | **7 ms**（12.4×） |
| `GET /courses/:id` | 19 ms | **4 ms**（4.2×） |

回归：课程模块 132 例失败集合与改动前逐条一致；后端全量 255 例失败集合同样逐条一致（35 例全为 Windows 环境既有失败，如 `O_NOFOLLOW`）。

## 前端：并发、播种与预取（2026-10-08 四轮）

1. **课程详情与库配置并行**（`PageView.vue`）：原来要等 `courseState.library.value`（3 个请求的库快照）到位才发 `getCourse`，而 `getCourse` 只需要 courseId —— libraryId 在 `/context` 回来时就已知。改为上下文一到就发，省掉一整个串行往返。
2. **年级之间切换不再清空课程库状态**（`SpaceView.vue`）：原来只以 `peekCourseContext(id)` 判断命中，没悬停过（触屏、键盘直达、或悬停时请求还在飞）就会瞬时把 `courseContext` 置空 → 下游 `courseLibraryId` 变 `''` → 课程库状态被清空并重发 3 个请求 → 年级页闪一次「正在加载课程资源…」。现在「新空间仍属于当前资料库」（根空间或年级空间）也算命中。
3. **课程库快照播种**（`course-library-cache.ts` + `useCourseLibrary` 的 `seed` 选项）：从课程文档页返回年级空间会重新挂载组件，有快照时首帧直接渲染课程卡。**真实请求照发**，缓存只负责首帧，因此 loading / denied / 权限语义不变，单元测试（不传 `seed`）行为与从前一致。
4. **资料广场 SWR**（`course-plaza-cache.ts` + `useCoursePlaza`）：命中同步缓存时先上屏、不显示加载态，请求照发、结果覆盖；写路径（登记/上传）显式 `invalidateCoursePlaza`，并用失效代次阻止飞行中的旧响应回填。
5. **路由分块预热**：PageView 是最重的路由分块（约 181 KB JS + 84 KB CSS），懒加载发生在导航解析阶段，排在所有数据请求之前串行下载。`CourseCard` 悬停时通过 `warmCourseDocumentView()` 预热；加载器由 `router/index.ts` 注册（`document-prefetch.ts` 本身不 import 任何视图，避免把整棵依赖树拖进组件的模块图）。
6. **左侧导航悬停预热**：`WikiLayout` 注入 `warm` 回调（侧栏只上报意图，与 `useCourseNavigationContext` 的依赖注入风格一致）：课程资料 → 根空间 `/context`；资料广场 → `/context` 之后链式预热广场首屏。

### 真实浏览器实测（`scripts/measure-navigation.mjs`，无头 Edge + CDP）

口径：从「触发点击」到「目标页面内容进入 DOM」。本地全栈（生产构建 + 24 门课 / 240 份资料），无网络延迟。

| 步骤 | 改动前 | 改动后 |
| --- | --- | --- |
| → 大一（首次） | 114 / 126 ms | **8 ms** |
| → 大一（返回场景） | 117 ms（另一次 593 ms） | **5 ms** |
| → 资料广场 | **497 ms** | **61 ms** |
| → 课程资源 / 课程资料 | 2–6 ms | 3–6 ms |
| → C语言程序设计1（首次，含分块下载） | 109–113 ms | 121 ms（悬停预热后为 11 ms） |
| → C语言程序设计1（再次） | 11–12 ms | 11 ms |

整页冷启动（8 个页面）：改动前中位 94 ms，改动后中位 93 ms —— 整页加载受主分块（1.79 MB / gzip 581 KB）与首屏 bootstrap 支配，本次不在范围内。

边界：**无缓存且未悬停**的首次进入仍需一次网络往返；广场首屏在 `--data` 指向的数据量下从 497 ms 降到 61 ms，剩余部分是该页自身的 `/context` + 库快照 + 广场列表三次往返，悬停预热后为同步回放。

## 目录与命名（2026-10-08 四轮新增）

- `apps/iwiki-api/src/services/course-resources/host-scope.ts`：`CourseHostScope`，只有类型导入。
- `apps/iwiki-web/src/services/auth-token.ts`：令牌读写单独成模块，让缓存层不必 import 整个 `services/api`（那会连带拉进 UI 组件，令纯逻辑单测必须编译 `.vue`）。`services/api.ts` 原样再导出，既有调用点不变。
- `apps/iwiki-web/src/composables/course-resources/course-library-cache.ts`、`course-plaza-cache.ts`：两个读缓存（播种 / SWR）。
- `apps/iwiki-api/scripts/bench-course-query.ts`：服务端读路径基准（合成数据、临时目录）。
- `apps/iwiki-api/scripts/seed-measure-env.ts` + `scripts/measure-navigation.mjs`：本地可测量的全栈环境 + 无头浏览器实测（`--base` 可指向线上测试站，需要有效登录态）。

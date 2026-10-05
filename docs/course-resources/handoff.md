# 课程资料模块交接

## 当前返修：课程总览与类型学期列表

用户未接受原信息结构差异，当前不是已批准冻结的最终交付。已补同文档query视图、三类轻卡+查看更多、完整学期分组/真实计数/排序/返回，以及原文4.1独立年级→课程与同名复用提示。共享上传、私有附件安全适配器和普通编辑器不变。当前真实演示改为六文件/三学期/同一索引，并给出完整[五视图点击路径](./view-paths.md)。当前完整自动化358/358 PASS、Web/API pack:split通过；真实demo六文件、三学期、同索引六链接和ZIP六条目SHA匹配。第一次完整运行仅旧demo-fixture“三文件”固定预期未同步，更新为六文件/三学期严格断言后全套通过。这里不把自动化或前轮截图冒充本轮五图通过。这轮Mac及用户接受仍是独立关口，交付锁保持false。

## 历史验证：2026-10-05 统一候选85b80e0

已合入最新 master `bc22d1aa6b99f61c0d95d5580f74d8ef13910a3b`（!72）和最终两按钮导航补丁；补丁12文件逐项SHA一致。原始 DOCX 要求的点击预览补为原生资料页内的授权 PDF/图片/纯文本预览；Office/HTML/SVG等明确下载 fallback，不通过第三方服务公开私有原件。实现与整合由 AI 辅助，发布前仍由用户/团队审核。

课程字体及内容窄修保留原生大纲/评论并仅在课程阅读本地默认折叠、可随时展开；普通文档偏好不变。课程正文可用宽度、真实资源字段/授权下载箭头、规范名复制/字数/精确大小已补齐。macOS临时路径别名仅在demo规范化，未放宽产品安全检查。新增5项真实组件/状态/大小/生产demo回归，与此前3项字号约束合并运行。

最终当前源码自动化：**351/351 PASS**，失败/跳过/取消/todo均为0；已删除生成的PDF worker、API/Web dist和split-out后实际运行 `npm run pack:split -- --no-data`，Web/API构建与拆分打包均exit 0。包内 `html/pdf.worker.min.js` 和 `.mjs` 均存在，SHA-256都为 `8ab0e5e30031b4a06ecfddd5ae9562f0227f830ee7ec9ed1a968b134243d2386`，与已安装源worker一致；从该打包目录静态HTTP读取两者均200、JavaScript MIME、全内容哈希一致。没有数据库、真实上传或`.env`进入拆分包。

真实demo已改为PDF、PNG、TXT三份原件，通过生产组合上传、登记到同一课程、单索引链接、逐原件下载和ZIP三条目SHA验证。根空间显式`is_root=1`，年级子空间为0，并通过真实bootstrap检查能在原生知识库列表返回。demo只使用隔离账户和临时目录。

独立私有附件安全复核未发现Important/Critical问题；预览补查确认私有Blob/同源worker/纯文本转义和清理边界，发现的干净打包worker缺失已通过上述修复和实际打包验证。**Mac已通过实际PDF/PNG/TXT、上传/替换/ZIP SHA、401/停用404、长短简介、规整字号及390px无溢出；R01–R25为18 PASS/7 PARTIAL/0 NOTTESTED；宽正文、授权行内下载、复制/拒绝反馈、教师新建、同名课程复用、重复理由、举报/管理员软移除窄修均已Mac通过；部分GUI边界仍明确保留**；逐项状态见 [R01–R25当前验收表](./acceptance.md)。通过产品提交85b80e0（完整树c0b58486798908a5b330134132aabff7550c9a67）；后续最终提交只更新验收文档，以apps/packages/scripts零差异证明产品不变，不重复全量回归。Mac保持原有演示数据，仅按SHA更新源码。源码/bundle候选不等于已上线；未push、未部署、未创建PR。

构建保留现有动态导入及>500kB chunk警告。执行机npm11对Node18有CLI兼容提示，实际构建退出0；未顺手升级依赖或修改锁文件。正式环境的内存容量和多副本协调仍按下文边界处理。

## 历史追溯：2026-10-05 私有附件独立增量

新增课程专用私有上传入口和真实生产附件适配器；贡献与替换原文件两处使用该入口。原共享上传 API 和普通编辑器保持原样，50 MiB 单文件上限不变。上传归属、课程绑定、实际大小、类型及 SHA-256 存于 SQLite，原件默认随现有 data 卷持久化，不进入公共 upload/web-static 目录。

本增量定向回归 **157/157 PASS**（失败/跳过/取消/todo 均为 0）；API `tsc`、Web `vue-tsc` 和 Vite 构建通过。真实三格式文件 demo 的 `--check` 和 `--web` 启动均已运行；这里尚未包含最新 master/导航改动后的完整仓库回归和 Mac 浏览器验收。

此前 D01/D02 的“依赖共享平台补齐”方案改为课程私有模式：新课程原件可由本模块完成认证上传、登记、受控原文件与 ZIP；这不包含历史公共附件迁移或平台全入口限频。课程限频是每用户每分钟五次，重启不重置；并发是每用户一项、每进程两项。原 ZIP 上限及部署内存预算边界不变。

该独立增量当时的功能基线是下述 `60ef5d9`，该接入增量还需与最终 master/界面改动合并后统一验证，不把独立分支证据视为最终发布验收。可运行的真实三格式文件演示、配置与浏览器验收步骤见 [私有附件验收](./private-upload-acceptance.md)。

## 原功能分支交付基线

功能分支：`feature/course-resources-v1`。原实现基线是 `5cde4d4e19355081dc8c665d5fbc682beaec5e07`；本次云端整合基线是 `8e61519555aa154395ebf9b914775a9e9a784dcf`。完整保留其手机大纲防溢出修复与普通用户 AI 模型可见性修复。

交付增量为 **93 个文件：27 个修改、66 个新增，无删除**。来源交接包 SHA-256 为 `2a580f5dd4f3853a9223458b02ae84e856fbfa91e8a1cb7572443d7935ae3b94`；恢复后 93 个文件均与清单哈希一致。随后仅整合上游改动并清理这五份设计、计划、验收和交接文档中的失效本机路径及历史状态。原需求和功能范围不变。

包含课程登记、规则与授权、受管理索引守卫、原子登记及幂等、业务历史与恢复同步、查询/维护/举报、原文件与 ZIP 下载，以及原生空间、文档、编辑、搜索挂载。普通资料正文继续使用宿主编辑、导出和协作；首页仅大一/大二/大三，历史大四/其他保留。

共享上传接口及 **50 MiB** 限制未修改。没有生产数据库、真实用户上传、环境文件、凭证或合成运行数据进入提交。

## 2026-10-04 云端验证

- Node **18.20.2**，按仓库锁文件 `npm ci` 安装依赖成功
- 发现全部 **28 个 `.test.ts`**：**279/279 PASS**，失败/跳过/取消/todo 均为 0
- `npm run build:api`：exit 0
- `npm run build:web`：exit 0
- 原生合成 HTTP 烟测 6/6：health、课程库上下文、课程文档上下文、普通宿主上下文、bootstrap、Vite 入口均 HTTP 200（不等于浏览器 UI 验证）
- 构建期间全部 571 个源码路径哈希稳定；之后只编辑交接文档
- 合并时逐项保留上游 `PageView.vue` 手机大纲样式；`AiChatPanel.vue` 与该 master 基线逐字节一致
- 当前浏览器 UI 回归 **未完成**：Chromium 被云端执行环境的本地 socket 权限限制，授权提升后仍无法启动；未产生新的浏览器通过证据，手机大纲与课程页面并存须在共享测试站复核

初次测试启动漏设 `TSX_TSCONFIG_PATH`，导致两份前端测试无法解析 `@/`；修正运行环境后完整重跑通过，没有因此修改产品代码。首次依赖下载曾临时返回 HTTP 403；同一官方源重试成功，未改锁文件或换源。

现有依赖仍有高于 Node 18 的 engine 声明及弃用提示；构建保留动态导入和 >500 kB chunk 提示。本次没有顺手升级依赖。测试通过不等于消除这些现有兼容性和维护风险。

### 可重复验证命令

在工程根目录，使用 `.nvmrc` 指定的 Node 18.20.2：

```sh
npm ci
sandbox=$(mktemp -d)
: > "$sandbox/empty.env"
export IWIKI_DATA_DIR="$sandbox/data"
export IWIKI_UPLOAD_DIR="$sandbox/uploads"
export IWIKI_ENV_FILE="$sandbox/empty.env"
export TSX_TSCONFIG_PATH="$PWD/apps/iwiki-web/tsconfig.json"
node --import tsx --test $(find apps packages -name '*.test.ts' -not -path '*/node_modules/*' | sort)
npm run build:api
npm run build:web
```

浏览器集成驱动位于 `apps/iwiki-web/tests/`，需要显式提供 `IWIKI_BROWSER_DRIVER`、`IWIKI_T8_FIXTURE`、`IWIKI_T8_EVIDENCE`。合成 harness 是单独交接的测试工具，未作为生产文件发布；旧状态驱动有本机 Node 路径，需在隔离测试副本中按运行环境适配。不能把历史 localhost 地址或临时会话视为共享测试入口。禁止将真实受限资料导入合成环境。

## 历史证据边界

交接包附带的旧记录包括 279/279 软件测试、API/Web 构建成功、一次整分支审查及四项发现的定向复审通过。历史原生浏览器 26 案例、后续定向修复、预览与压力记录各有自己的源码边界。本轮不重复大范围设计或独立审查，也不把历史证据称为当前共享测试或生产验收。详见 [验收清单](./acceptance.md)。原始本地日志和截图不随仓库发布。

## 迁移、停用与恢复

原功能分支启动 `initSchema()` 追加九张表：`course_libraries`、`course_courses`、`course_teachers`、`course_course_teachers`、`course_resources`、`course_reports`、`course_history`、`course_idempotency`、`course_index_sync`。举报处理字段是附加列。私有附件增量再追加 `course_uploads` 和 `course_upload_attempts` 两张表。迁移不自动创建资料库、空间、页面或导入文件。

配置默认 `enabled=false`、`attachmentMode=blocked`。私有附件适配器初始化成功后，真实管理员可设为 `verified`；私有目录无效时仍返回 `PLATFORM_DEPENDENCY`，不能由前端绕过。仅批准的现有全登录可见资料库子树可配置映射，不授予新权限。首次配置 `expectedVersion=0`，之后使用实际版本 CAS；已有课程时不可更换根/年级映射。

停用由真实管理员保留完整映射及维护者配置，以当前版本提交 `enabled=false` 并保存返回的新版本。停用不删除登记、历史、宿主修订或原附件；移除登记同样保留原附件。已停用库不可通过查询猜下一版本，原生可读登记索引仍受只读守卫保护。

自动历史权限修复若确需改变登记引用行而没有真实 actor，会受控拒绝。CodeWiki/collection 启动回填先检查需要移动的受保护引用，warning/skip 后留原位；普通、无变化及初始表未建路径保留。真实旧库如需修复，应由有权操作账号实施，不能假冒存储 owner/creator；本次没有新增迁移端点。

同步持久化 desired/applied 版本及合法 actor；撤权后保持 pending，交由当前有权账号重试。启动及每 30 秒扫描 pending；`stop()` 停扫描，不保证异步 drain。生产停止接受 HTTP、关闭 WebSocket，并有 5 秒退出兜底；中断投影依赖持久化 pending 恢复。

回退先停写并保留备份，不删表或附件。真实数据回滚由平台按一致备份流程恢复数据库、附件和对应 release，并保全回滚后新增数据。本次未执行真实迁移、回滚或生产部署。

## 未闭合依赖

| 依赖 | 状态与需要的证据 |
| --- | --- |
| D01 授权附件 | 课程私有原件已接入，须在最终 release 验收；历史公共静态附件迁移及全平台预览保护不在本次增量内 |
| D02 上传者与限频 | 新课程上传/替换有真实上传者、课程绑定与持久上传限频；仍不能声称共享平台全入口限频已完成 |
| 部署内存预算 | **UNRESOLVED**：历史受控 RSS 峰值 872,529,920 B，约 832 MiB；256 MiB 是 worker V8 旧生代限额，不是 RSS/external buffer 上限 |
| 多副本生成协调 | 每用户 1、当前进程全局 2；未证明跨副本协调。每批 20 文件、100 MiB 输入/输出、每用户 60 秒 2 次、120 秒 deadline 保持 |

完整说明见 [平台依赖](./platform-dependencies.md)。独立分支测试不代表生产就绪；最终合并树和部署环境须按课程私有模式边界完成验收。

## 团队交付顺序

1. 完成本地/云端验证并推送功能分支，不直接写 master
2. 先与相关开发者确认共享测试站空闲，避免覆盖他人的验证
3. 打开 [iWiki Web 部署台](https://deploy.ssemarket.cn/scripts/sapp-RRdGFeTe6t)，进入“iWiki 部署 → 部署到测试站”，填写 `feature/course-resources-v1`
4. 在 [共享测试站](https://test.iwiki.ssemarket.cn/) 验证批准的合成范围，记录实际 commit、release ID、功能/权限/界面/控制台/接口和普通模块回归结果
5. 共享测试通过后向 [Gitee 仓库](https://gitee.com/xindonhub/iwiki) 提交 PR，由维护者审查并合并
6. 最新 master 再部署测试站整体验收，维护者仅发布该次已验收的同一 release

共享测试部署和验收、PR、维护者合并、master 整体验收及正式发布均不能由上述云端验证替代。部署台需要对应账号的登录与执行权限；Gitee 登录不自动提供该权限。

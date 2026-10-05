# 课程资料模块当前验收表

## 基准与读法

需求来源是《课程资料板块v1.zip》中的《课程教学资源库_V1.0_产品方案.docx》，已核对三页正文、两张表及五张参考图。下表 R01–R25 沿用项目既有需求编号。原文页码/章节列出对应来源；后续已确认的四项调整及最终导航范围优先于参考图。

本轮自动化基准：课程模块 `60ef5d9`、私有上传实现 `dd52627`、最新 master `bc22d1a`（!72）、最终两按钮导航补丁，以及原生资料页 PDF/图片/纯文本预览。当前完整测试 **346/346 PASS**，失败/跳过/取消/todo 均为 0。生产组合测试使用隔离账户、真实 HTTP、SQLite 和实际文件，不使用假附件适配器。课程内容字号回归新增3项（模块标题32/22/18px、正文15px、辅助13px；紧凑自适应筛选及手机控件不小于44px），仅改课程组件scoped样式；实际像素验收待Mac，不据此声称界面已通过。最终提交与构建记录见 [handoff](./handoff.md)。

状态含义：PASS 表示对应列所述检查通过；FAIL 表示已观察到失败；NOTTESTED 表示没有本轮对应证据。自动化 PASS 不等于浏览器/设备或正式部署验收通过。Mac GUI 列在此交接时尚未运行，必须按交付后的实际记录更新，不沿用旧截图或历史 localhost 结果。

## R01–R25 当前映射

| 编号 | 原文/最终要求 | 自动化 | Mac GUI | 本轮证据与边界 |
| --- | --- | --- | --- | --- |
| R01 | §1、§2、§4：统一查找、贡献与维护流程 | PASS | NOTTESTED | `routes`、`registration`、`maintenance`、`useCourseContribution`；真实生产组合上传→登记→读取→替换→下载 |
| R02 | §2.1；调整①：首页仅大一/大二/大三，保留搜索和贡献入口 | PASS | NOTTESTED | `CourseNavigation.test` 真实组件输出及 `query` 默认年级；隐藏首页入口不删历史大四/其他数据 |
| R03 | §2.1–2.2：首页→年级→课程→文件，原生路由 | PASS | NOTTESTED | `useCourseNavigationContext`、`query` 与导航组件链接检查；点击和返回待浏览器验收 |
| R04 | §2.2；调整②：课程卡片只显示课程名 | PASS | NOTTESTED | `CourseNavigation.test` 检查课程卡无简介/资料数量；响应式密度和字号待实屏 |
| R05 | 调整③：长简介三行折叠、可展开/收起，短简介不出现多余按钮 | NOTTESTED | NOTTESTED | 已有真实溢出测量/ResizeObserver；demo 同时提供长、短简介。真实字号与滚动高度必须在 Mac 核验 |
| R06 | §2.3：教师、年份、学期筛选 | PASS | NOTTESTED | `useCourseLibrary` 的三类筛选、清空隐藏选择和迟到响应测试；实际下拉交互待 GUI |
| R07 | §2.3：课件/真题/其他三个分区，无更深层文件夹 | PASS | NOTTESTED | `projection`、`rules`、查询顺序；同一课程索引渲染三组资料 |
| R08 | §2.3：资料详情、PC 悬停、点击预览、下载/举报 | PASS（状态/接线） | NOTTESTED | 新预览状态测试及真实 Vue 组件：PDF 同源 Blob→原生 SlPdfViewer/本地 worker，图片 Blob，文本转义；取消/切页/撤权失败无旧内容。实际 PDF canvas/图片画面、悬停与移动端详情待 GUI。Office/HTML/SVG 等明确下载 fallback，不声称所有格式预览 |
| R09 | §3：部分匹配课程、教师、资料标题；课程/资料两组结果；返回所属课程 | PASS | NOTTESTED | `query.search_matches_substrings_after_authorization`、`useCourseLibrary` 搜索隔离/竞态；搜索结果资料进入同一带预览的原生资料页 |
| R10 | §4：选择年级/课程→填写→查重→上传完成 | PASS | NOTTESTED | `useCourseContribution` 及真实上传 route；前端 XHR 使用专用课程端点，无共享上传 fallback |
| R11 | §4.1：新建课程、同名不重复建 | PASS | NOTTESTED | `rules` 名称归一化、`registration` 并发唯一课程及单索引、`schema` 唯一约束 |
| R12 | §5：选择/新增教师，并进入教师列表 | PASS | NOTTESTED | `maintenance.createTeacher`、贡献表单与查询测试；demo 经真实 API 创建教师 |
| R13 | §5：必填字段、枚举、四位年份；课件教师/正顺序号；原文件 | PASS | NOTTESTED | `rules`、表单/路由校验；50 MiB 正好接受、+1/分块超限拒绝、危险原名拒绝 |
| R14 | §8：查重提示、查看/返回/仍上传；仍上传理由必填 | PASS | NOTTESTED | `registration.duplicate_final_check_requires_note`、贡献流程最终409、幂等重试冻结文件/字段/理由 |
| R15 | §5：服务端记录上传时间、账号、原始名称 | PASS | NOTTESTED | `course_uploads` 持久记录真实认证上传者、课程、时间、原名、类型、大小、SHA；登记贡献者/时间与替换上传者分别保留，不把客户端身份当证明 |
| R16 | §6：系统生成各类型展示/下载名，保留原名 | PASS | NOTTESTED | `rules` 三类命名/中文长度/安全后缀；原文件和 ZIP 的 Content-Disposition/条目名及逐文件 SHA |
| R17 | §7：年份/学期倒序；课件顺序号升序；其他同学期上传时间倒序 | PASS | NOTTESTED | `rules` 固定分组、年份学期、顺序号与时间排序；前端保留服务端排序 |
| R18 | §8：字段查重，不比较文件内容、不覆盖旧资料 | PASS | NOTTESTED | 结构化 duplicate key、重复保留测试；SHA 仅用于原件完整性，不参与重复业务判定 |
| R19 | §9：原生登录权限、可查询/贡献/创建，无新增前置人工审核 | PASS | NOTTESTED | 原生 Bearer/Token resolver、真实库/文档权限、上传归属、跨课程拒绝、撤权/停用/删除重查；不越权打开宿主私密空间 |
| R20 | §9：举报、实际管理员移除、基础上传限频 | PASS | NOTTESTED | `maintenance` 举报权限/管理员移除/CAS；课程入口5次/用户/分钟，失败尝试计数且重启不清零。按已批准范围，仅课程原件/替换限频，未声称全平台限频 |
| R21 | §10：提供课程/教师/资料/年份/类型结构化关系 | PASS | NOTTESTED | 稳定ID、外键、同库教师约束、原生文档链接；公共底座的完整双链/实体页不在本模块重做 |
| R22 | 调整④及既有宿主：一个原生索引，普通正文编辑/历史/导出/协作保留 | PASS | NOTTESTED | `managed-page-policy`、`host-adapter`、`sync` 覆盖原生保护及普通文档不回归；新 PDF 选项向后兼容，原调用仍用原默认行为 |
| R23 | 调整④：同一课程一个索引存资料链接，可勾选批量原件 ZIP | PASS | NOTTESTED | 真实 demo 的一个索引含 PDF/PNG/TXT 三条文档/原件链接；ZIP 三个条目 SHA 匹配；20项/100MiB/取消/超时/整批失败测试。实屏勾选待 GUI |
| R24 | 已确认协作约束：共享上传接口与50 MiB限制不变 | PASS | NOTTESTED | 共享 routes/uploads、upload-handler、upload-store、普通 PageEditorSurface 未修改；真实共享上传及其原 URL 回归通过。新增课程独立入口 |
| R25 | 已确认范围与交付：模块内两按钮、去顶部跨模块导航、不直接推主干 | PASS | NOTTESTED | 两按钮补丁12个文件SHA匹配；没有其他模块待接入项；宿主其他页保留原壳；只做本地提交、未推送/部署/创建PR，最终发布助手默认锁定 |

## 四项展示调整与当前导航

- 首页移除大四/其他入口：自动化 PASS；Mac NOTTESTED
- 课程卡仅课程名：自动化 PASS；Mac NOTTESTED
- 长简介三行展开/收起，短简介不冗余：Mac NOTTESTED，demo 已准备长短两例
- 单一索引文档与资料链接、批量下载：真实 HTTP/SQLite/ZIP PASS；Mac 勾选和链接跳转 NOTTESTED
- 最终侧栏仅“课程资源库”“返回主页”；去掉模块顶部跨业务导航，其他宿主页面不换壳。来源是后续明确选择，不能倒称原始 DOCX 的侧栏文字要求

## 必须保留的边界

- 预览不把原件上传到 Office/CDN：课程 PDF worker 从同源构建资产加载；图片使用本地 Blob；Markdown/文本按纯文本转义。未知/主动格式仅提供原文件下载
- R08 的组件测试隔离了 PDF 解码引擎，证明接线/本地 worker/转义/清理；不冒充真实 PDF 页面已在浏览器画出。Mac 必须打开 demo 的实际 PDF/PNG/TXT 页面检查
- 私有原件不迁移历史公开附件，普通正文自行添加的宿主附件仍沿用原规则。数据库与私有文件需一致备份
- 单进程限并发不是跨副本保证；历史 ZIP 受控 RSS 约832MiB不代表正式环境内存预算已批准
- 当前无生产部署证据。共享测试站、正式 release、真实用户文件、真实设备和部署内存预算均未由云端测试替代
- 旧279/279、旧浏览器截图/26案例、旧审查记录只作历史背景，本表没有用它们充当本轮 PASS

## 复核入口

- [真实三格式演示与接入说明](./private-upload-acceptance.md)
- [平台权限和存储边界](./platform-dependencies.md)
- [交接、当前版本及部署顺序](./handoff.md)

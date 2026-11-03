# 课程资源库实施计划

**Goal:** 保留现有资料，落地三层权限、个人事务中心和按课时浏览。
**Architecture:** 新增课程权限/个人活动服务，通过原宿主适配器和路由组合；前端复用预览和上传组件，新增个人中心、课时视图。
**Tech Stack:** Vue 3、TypeScript、Express、SQLite；为 Node 18 后端正文比较增加固定版本 pdfjs-course（pdfjs-dist 4.8.69 的别名，和前端解析器隔离），PDF 在有时间/内存上限的工作线程提取。
**Spec:** `docs/superpowers/specs/2026-11-02-course-resources-design.md`

## 约束
仅三层身份；复用组织传承库测试名单；普通成员不要求实名；老师/助教申请需要实名；助教 3/1、9/1 到期；普通成员不上传。保留原数据，不自动提交发布。额度剩余20%收尾。

## 任务
- [x] 1. `services/course-resources/access.ts`, `membership.ts`, `schema.ts`, `membership.test.ts`：先验证普通成员不能写、TA 仅本课、到期边界和测试切换；建立授权、申请、课时/收藏/消息表；审批在宿主事务内去重复用/创建课程，测试应从缺功能失败转为通过。
- [x] 2. `host-adapter.ts`, `registration.ts`, `maintenance.ts`, `query.ts`, `attachment-platform.ts`, `routes/course-resources.ts`, `index.ts`：对所有写入口/上传/资料管理应用同一权限规则；路由挂载申请、个人活动和课时接口；回归真实 HTTP 越权及已有资料流程。
- [x] 3. `CourseProfile.vue`, `CourseNavigation.vue`, `SpaceDocumentList.vue`, `api.ts`, 共享 DTO：增加“我的”，顶部账号头像及昵称，按角色展示上传/审批/助教管理及可折叠个人资料；测试身份切换刷新权限和缓存，拒绝过时响应。
- [x] 4. `CourseScheduleContent.vue`, `PageView.vue`, `CourseContributionModal.vue`, `useCourseContribution.ts`, `CourseLibraryContent.vue`：按年/学期/周和日期显示、课内搜索/快速导览、课程类别、管理课时简介及上传定位；复用预览及下载。
- [x] 5. `query.ts`, 附件相似性服务、评论提醒接入：组合搜索、完全重复复用、近似内容确认、回复/评论消息与下载记录，添加行为回归。
- [x] 6. 所有相关测试、构建、桌面与手机检查、git diff 复核；写 `docs/course-resources/refactor-progress-20261102.md`，如有未完成项逐条列出。

## 验证命令
`node --import tsx --test apps/iwiki-api/src/services/course-resources/*.test.ts`
`node --import tsx --test apps/iwiki-web/src/components/course-resources/*.test.ts apps/iwiki-web/src/composables/course-resources/*.test.ts`
`npm run build:api`、`npm run build:web`。测试数据库必须隔离，不能写本地现有数据。

## 执行结果

核心实施与本轮验证完成。后端 201 项、前端及布局 127 项通过，构建通过；390px/1440px 页面已检查。尚待 OCR 范围确认、旧资料正文指纹回填、旧副本存储整理、超限课程分包下载以及上线副本验收，详见 `docs/course-resources/refactor-progress-20261102.md`。未提交、推送或部署。

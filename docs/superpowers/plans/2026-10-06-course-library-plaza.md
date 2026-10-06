# 课程资料与资料广场 Implementation Plan

**Goal:** 左侧课程资料、资料广场两入口；课程首页展示大一、大二、大三；广场显示真实资料列表并复用上传表单。
**Architecture:** 合入 !75 到 !76，保留原生权限及文件登记。沿用 space 路由，root 的 view=plaza 表示资料广场；新增已授权资料分页查询，复用现有搜索的逐课程、逐资料权限检查。
**Tech Stack:** Vue 3、TypeScript、Express、SQLite。

- [x] 检查现有隔离工作区及前序 PR，并无冲突合入课程模块。
- [x] 查询：先用真实数据库测试广场分页、筛选、权限计数、removed 与 disabled；实现 getPlaza(actor,id,{q,grade,kind,limit,offset})，按 createdAt 倒序及 id 固定排序，权限检查后分页。
- [x] 导航：修改 CourseNavigation 为课程资料与资料广场，根路由携带 view=plaza；通过实际 Vue SSR 验证链接及选中状态。
- [x] 页面：CourseLibraryContent 保留三年级卡片与课程搜索；CoursePlazaContent 显示标题、课程/年级、类型、教学学期、大小、上传时间，提供筛选、分页与上传按钮。
- [x] 数据流：SpaceDocumentList 挂接广场 composable，处理请求过期、筛选重置分页、失败清空、登记成功刷新；沿用 CourseContributionModal 和原文件权限接口。
- [x] 验证：先运行新增测试确认失败，再实现，运行全量测试及前后端构建；独立评审改动。
- [ ] 交付：更新 !76、用隔离工作区构建并通过部署台部署测试站；浏览器检查三年级、广场、上传表单及返回导航，保存截图。

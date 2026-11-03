# 教师评价导出与漏评提醒 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 教师按考核期间、组织、部门检查漏评，生成可追溯 Excel 汇总并下载；漏评可精确跳转任职时间轴。
**Architecture:** 服务端从真实任职与评价生成报告，教师确认后保存不可变 JSON 快照，复用 adm-zip 生成无公式的 XLSX。前端沿用评测页入口，增加设置/漏评弹窗、汇总表和历史下载页。
**Tech Stack:** Vue3, Express, SQLite, adm-zip；不新增运行依赖。
**Spec:** 用户 2026-10-20 选中“教师评价导出和漏评提醒”；原 PRD 评测记录/导出/多任职准确提醒。

## Global Constraints

- 只改 heritage；复用真实登录，预览/创建/历史/下载/任职定位均需要实时教师权限，报告仅创建教师可读。
- 任职与考核期间有交集才纳入；每个任职一行，多组织、多部门、多职位不可按人合并。评价期间与考核期间有交集则纳入，取 periodEnd、updatedAt、id 逆序最新一条，并显示实际评价期间；不把往期评价当本期评价。
- 历史档案无考核日期，其评级单列“历史档案评级（不计本期考核）”，不计入已评价或漏评数量。
- 漏评时默认拒绝生成；教师明确确认后可以带“未评价”生成。不修改任何评价或任职。
- 无分页截断；历史报告采用分页；姓名/评语写 XLSX 纯字符串，不能执行公式或泄露私密记录。
- 使用本地 Git 身份提交，更新开放 PR 和测试站；不合并、不发正式站。

## Shared interfaces

Filter: `{periodStart:string,periodEnd:string,organizationId?:string,departmentId?:string}`，日期 YYYY-MM-DD，部门须属于所选组织。
ReportRow: `{membershipId,userId,name,organizationId,organizationName,departmentId:null|string,departmentName,role,startedAt,endedAt,evaluation:null|{id,periodStart,periodEnd,rating,comment,teacherName,updatedAt}}`。
ArchiveReportRow: `{personId,name,organizationName,departmentName,roleTitle,termLabel,ratings:Array<{rating,teacherName,updatedAt}>}`。
Preview: `{periodStart,periodEnd,organizationId:null|string,organizationName,departmentId:null|string,departmentName,rows:ReportRow[],archives:ArchiveReportRow[],total:number,evaluated:number,missing:number}`。
Saved report adds `{id,createdAt,teacherName}`. Summary omits rows/archives, includes the remaining fields. GET history returns Summary[].

Routes:
- GET /evaluation-reports/preview?Filter → Preview
- POST /evaluation-reports body Filter+`allowIncomplete?:boolean` → Saved,201; missing without explicit consent409; empty current+archive roster400.
- GET /evaluation-reports?limit&offset → Summary[] owned by actor.
- GET /evaluation-reports/:id → Saved owned by actor.
- GET /evaluation-reports/:id/workbook → Excel binary; safe attachment filename.
- GET /evaluation-memberships/:id → OrganizationMember, teacher only (includes ended memberships).
Deep link: bluehub-person userId, query `{org,membership,evaluate:'1',periodStart,periodEnd}`; verify exact membership owner/org before preselecting.

### Task 1: Server report and workbook
Files: services/heritage/evaluation-reports.ts, evaluation-workbook.ts, evaluation-reports.test.ts; schema.ts; routes/heritage.ts.
- [x] Test real SQLite scope, multi-role/end dates, previous/current ratings, missing confirmation, archive separation, immutable snapshots, teacher revocation and XLSX strings.
- [x] Implement preview, owned snapshots/list/download and exact membership lookup; generate XLSX with header/freeze/filter, two sheets, explicit inline strings.
- [x] Run API tests; verify generated workbook using an independent reader; task review.

### Task 2: Client workflow
Files: EvaluationExport.vue, BlueHubEvaluationReport.vue, evaluation-report.ts/types, api.ts, BlueHubEvaluations.vue, BlueHubPerson.vue, router/index.ts, heritage-flows.integration.mjs.
- [x] Test teacher export entry/settings, missing warning and exact-role links, explicit export confirmation, report preview/history/download, ordinary-member denial and failed-request retry.
- [x] Implement current Shanghai school semester dates, dependent organization/department selectors, native centered dialog; report table and preserved snapshots; exact person timeline evaluation preselection including ended positions.
- [x] Run real-component tests and full build; task review.

### Task 3: Deliver
- [x] Update API/deployment docs, review final diff and verify tests/build.
- [ ] Commit/push with local identity, update PR, deploy test site.
- [ ] Browser verify report/missing/permission paths; save screenshot, report current test release; never publish production.

Verification: 2026-10-20 API 36/36, real SFC integration 37/37, isolated heritage acceptance and full build passed. Independent reader openpyxl confirmed two valid sheets, no formulas, preserved strings, frozen headers/filter/wrapping. Independent review P2 fixed with navigation and pagination/version regressions.

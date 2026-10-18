# 未绑定账号的历史时间轴

用户提供历史活动材料，但姓名暂时无法与登录账号核对时，先建立独立历史档案。档案不是账号，不代表当前任职，不创建登录凭证，不授予组织或教师权限。

## 页面与接口

组织图谱在正式成员树之后单列「历史档案 · 待绑定账号」，可按姓名/岗位线索搜索，点击进入 `/bluehub/archives/:personId`。档案时间轴显示日期、原文依据和来源文件，日期未知时单独标示，排在有日期的条目之后。

- `GET /api/heritage/archives?organizationId=...`：列出有权查看的历史档案及条目数量。必填组织范围，拒绝未知查询字段。
- `GET /api/heritage/archives/:id`：获取档案和全部来源条目，无权者返回404。
- 沿用真实登录会话与 `Cache-Control: private, no-store`。教师和平台管理员可查全库，组织负责人可查本组织，部门负责人仅可查自己部门；普通成员不能枚举或直读他人的档案。
- 不提供公开写入或自行认领接口。身份核验、绑定账号与迁移到本人工作记录留待后续实现；当前没有可点击的绑定按钮。

## 存储与导入

`heritage_archived_people` / `heritage_archived_entries` 与 `users`、`heritage_memberships`、`heritage_records` 分开。每条记录附文件相对名、SHA256和原文位置，并区分 `planned` 计划分工、`authored` 署名成果、`reported` 文件记载。保留独立 `dateLabel`；无确切年月日的 `date` 为null。没有“已完成”默认值，不代写个人复盘、教师评价或志愿时数。

维护人员可在后端调用 `new HeritageArchive(access).importBatch(actor, batch)`，actor必须是已存在的平台管理员。输入 `{batchId,people,entries}`，严格校验字段、组织/部门归属、日期、文件来源和数量上限。整个批次在同一数据库事务中提交；相同ID及内容重复导入为零新增，有冲突则报409且整批回滚。部门仍有关联历史档案时不得删除。

实际人名、来源正文与导入JSON属于运行数据，不提交Git。导入前备份目标数据库，先在隔离数据库校验，再写入测试站；维护审计记录批次、导入人、文件校验值与前后数量。不上传带电话、邮箱或签名的原始附件。回滚代码不会删除历史表；需要撤销某个批次时按审核过的批次清单处理，不覆盖整个站点数据库。

## 验证

```sh
node --import tsx --test apps/iwiki-api/src/services/heritage/archive.test.ts apps/iwiki-api/src/services/heritage/routes.test.ts apps/iwiki-web/tests/heritage-flows.integration.mjs
```

测试覆盖真实会话、未授权直读、部门范围、无账号/任职副作用、日期校验、冲突不覆盖、事务回滚、重复导入、未定日期呈现，以及时间轴不出现账号/任职/评价操作。既有正式成员流程仍走原接口，不混入历史档案。

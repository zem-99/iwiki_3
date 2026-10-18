# 成员档案与账号绑定

成员先以姓名、组织、部门、岗位、任期和时间轴存在，`linkedUserId` 可以为空。未绑定账号的人员直接显示在组织架构树中，与已接入人员共用姓名节点、右侧简介和个人足迹入口；不再另列一份历史名单。绑定只连接真实账号，人员ID、岗位和来源时间轴保持不变。

## 图谱与访问范围

图谱合并有效任职与成员档案；绑定账号在相同部门已有任职时只显示一个节点。可按任期筛选，搜索姓名或岗位会保留其父部门。成员简介包含岗位、任期、账号绑定状态和记录数。推断的任职明确标注，不凭档案授予登录权限或教师资格。

- `GET /api/heritage/archives?organizationId=...`：本组织成员、已绑定档案本人、教师和平台管理员可读基本名录；返回 `canViewTimeline` 与 `canBind`。跨组织外人403，拒绝未知查询字段。
- `GET /api/heritage/archives/:id`：本人（绑定后）、教师、平台管理员及对应负责人可读来源时间轴。普通成员仅看简介，无权直读返回404。
- `GET /api/heritage/archives/:id/accounts?q=...`：仅教师、平台管理员、本组织总负责人可检索待绑定账号。至少输入两个字，最多返回20条昵称和ID，不返回联系方式。
- `POST /api/heritage/archives/:id/binding`：上述管理人员传 `{userId,expectedVersion}`，核对后绑定已存在账号。状态变化或已绑定返回409；同组织一个账号不能关联不同人员档案。没有自行认领、自动同名匹配、覆盖重绑或公开写入。
- `bootstrap.linkedProfiles` 返回本人的已绑定组织经历，在个人足迹提供原时间轴入口。
- 全部接口沿用真实登录会话与 `Cache-Control: private, no-store`。

## 存储与升级

`heritage_archived_people` / `heritage_archived_entries` 保存稳定人员和来源记录。人员表新增 `roleTitle`、`termLabel`、可空且引用真实用户的 `linkedUserId` 和并发版本。迁移为幂等增列，已有数据和来源ID不变；绑定不创建账号、有效任职、评价或额外工作记录。

每条来源记录附文件相对名、SHA256和原文位置，区分 `planned` 计划分工、`authored` 署名成果、`reported` 文件记载。保留独立 `dateLabel`，无确切年月日的 `date` 为null；可通过有依据的任期推断补充岗位、组织关系，不因缺少精确日期而放弃还原。

管理员维护导入仍用 `new HeritageArchive(access).importBatch(actor,batch)`，严格校验组织、日期、来源和数量。同一事务提交；重复ID及内容零新增，冲突409整批回滚。原始导入不覆盖后续绑定及岗位整理。部门仍有关联档案时不得删除。

真实姓名、来源正文与导入JSON属于运行数据，不提交Git。维护前备份、事务试运行并记录审计；附件中的电话、邮箱及签名不上传。代码回滚保留增列、人员和时间轴，不覆盖站点数据库。

## 策划案文稿与教师评级

策划案原件以「策划案文稿」承载（`heritage_archive_documents`，接口见 [API](./heritage-api.md)）：以原件 sha256 关联时间轴来源，来源条目自动带 `documentId`，点击即跳转文稿页——正文 Markdown 呈现、附原件认证下载、出处回链成员时间轴。文稿由 `scripts/heritage-archive-doc-extract.py` 从组织导入的 sources 目录批量提取生成（docx 走 OOXML 正文、pdf 走 pdftotext、旧版 .doc 尽力提取并在备注注明缺漏），提取包与原件只存在于维护目录，不进 Git。

历史档案人物没有任职与活动，教师评级独立成表：时间轴右上角评级入口仅对服务器授予的教师出现（优秀/称职/不称职，重复评价覆盖），全部可读时间轴者可见评级结果。评级不写评论，不产生任何工作记录或任职变动。「评测记录」页把在册学生与历届档案按部门合并展示，未评价的也在列：在册学生就地填写考核期间评价，历届档案一键评级（批量接口见 [API](./heritage-api.md)），每行可直达个人时间轴；时间轴页提供返回上级按钮，回到进入时的页面。

## 验证

```sh
node --import tsx --test apps/iwiki-api/src/services/heritage/*.test.ts apps/iwiki-web/tests/heritage-flows.integration.mjs
```

覆盖账号为空时入图、姓名及岗位搜索、原时间轴入口、绑定候选与核对、重复节点合并、版本冲突、已绑定账号占用、自己读取绑定记录、组织和部门范围、无权限副作用、幂等迁移与导入、事务回滚、来源和未知日期呈现。

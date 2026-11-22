# 学生组织传承：2026-11-22 反馈改动

本轮只改前台交互，后端契约不变。

## 改动

| # | 反馈 | 处理 |
| --- | --- | --- |
| 1 | 申请加入组织不再需要填写“岗位名称” | 非行政班组织删除“岗位名称（可选）”输入框，提交时不再携带 `positionTitle`；行政班的“申请职务”（成员/八类班委）保留。非班级负责人显示为角色名，需要具体岗位名时仍在组织图谱“编辑岗位与权限”维护。`BlueHubJoin.vue`、`BlueHubJoin.test.ts` |
| 2 | 任职经历下拉不要“全部任职”，默认选中刚进入的组织/任职 | 删除空值选项；优先使用路由 `membership`（个人主页“我的足迹”链接已携带），否则选当前组织内未结束的任职，再否则选第一条。时间轴、统计和新建记录都只按这一份任职过滤。`BlueHubPerson.vue`、`heritage-v1-presentation.integration.mjs` |
| 3 | 活动详情的成员贡献按人分栏，工作内容在前、文档在后 | 按 `userId` 聚合贡献；每人一栏，先列出工作记录标题、正文摘要、复盘与标签，再列出附件文档（认证下载）和全文入口。发帖、活动说明与权限过滤不变。`BlueHubActivity.vue`、`heritage-flows.integration.mjs` |
| 4 | 组织图谱活动总览需要按学年查看 | 活动总览新增独立学年选择器，默认当前学年（如 `2026.9~2027.9`）；年份由当前学年、组织快照学年、活动/档案学年自动汇总，跨 9 月自动出现新学年。组织架构的“当前任职与名录 + 历年名册”保持原样。`BlueHubAtlas.vue`、`heritage-atlas.integration.mjs` |

## 验证

- `node --import tsx --test apps/iwiki-web/src/features/bluehub/BlueHubJoin.test.ts`：3/3
- `node --import tsx --test apps/iwiki-web/tests/heritage-atlas.integration.mjs`：23/23
- `node --import tsx --test apps/iwiki-web/tests/heritage-flows.integration.mjs`：64/64
- `node --import tsx --test apps/iwiki-web/tests/heritage-v1-presentation.integration.mjs`：23/23
- `npm run build --workspace apps/iwiki-web`：通过（vue-tsc + vite）

测试侧另修了两处 Windows/测试夹具问题：esbuild 反斜杠路径导致 `AiChatPanel` 未被打桩；v1 夹具缺少 `bluehub-profile` 占位路由。均为测试代码，不影响生产行为。

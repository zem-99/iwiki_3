# 正教授批量准备包（7人）

生成日期：2026-10-05

## 本轮范围

纳入：陈武辉, 黄翰, 黄华威, 吴嘉婧, 余阳, 郑子彬, 周育人。

暂不纳入：林淑金（双聘）, 武汇岳（双聘）, 徐宇（双聘）, 王若梅。

吴嘉婧已经存在于上一版四人黄金样本中；本包继续保留她，`externalKey=sysu-sse-teacher-162` 不变，后续 C15 upsert 不会重复建人。

## 包内内容

- `c15-professors-only-import.json`：7 位教授的现有 C15 Professor 字段，**不含 userId，不猜账号绑定**。
- `direction-content-not-direct-import.json`：10 个方向标签的来源内容。它**不是直接 C15 direction envelope**，正式导入前 Codex 必须查询当前 `research_directions`，同名复用，不存在才新增。
- `professor-direction-links.json`：教授与方向的建议关联，共 28 条。
- `professor-docs/*.md`：7 篇万能文档人工正文准备稿。
- `papers/selected-paper-digests.json`：56 篇精选论文摘要级导读（7人×8篇），每篇带公开来源 URL、问题、方法、结论与适用边界。
- `papers/paper-catalog.json`：官网列示论文/著作目录 + 精选论文外部公开来源补充，共 174 条目录记录。
- `official-source-extracts/*.txt`：7 位教授学院官网采集原文的纯文本审计副本。
- `assets/avatars/*`：7 位教授本地头像备份；正式 Professor.avatarUrl 使用学院官方 http/https 地址。
- `document-manifest.json` / `source-manifest.json` / `avatar-source-map.json`：接入清单。
- `validation-report.json`：自动校验。

## 论文内容规则

1. **精选 8 篇**：只依据公开摘要、作者公开稿、出版社/会议/高校学术库等来源做摘要级导读。
2. **其他官网论文**：完整著录，但没有摘要证据时不根据题名猜方法、实验或结论。
3. 郑子彬、周育人的学院教师页没有完整论文清单，因此本包明确不把 8 篇精选工作宣称为“官网完整目录”。
4. 黄华威的学院页写明“代表论文（All CCF-A）”，余阳页为“主要论文”，同样按官网原始口径保存，不擅自改成“全部论文”。

## 工程边界

- 不新增 Professor schema。
- 不建立 ProfessorDetail。卡片仍跳现有 Universal Document。
- 人工正文只能 initialize-only；已有人工正文时 fail closed。
- 不写入/覆盖 C14 两个受管 H2：`在研课题与本科生招募`、`项目与竞赛动态`。
- 正式批量导入前，先等四位黄金样本前端验收通过并冻结文档结构。
- 后续由 Codex 读取当时最新 C15/C16 源码后完成 directions 映射与 dry-run；禁止因为本包字段而反向修改后端。

## 当前校验

- Professors: 7
- Selected paper digests: 56
- Direction content: 10
- Direction links: 28
- Documents: 7
- Local avatars: 7
- Validation: PASS

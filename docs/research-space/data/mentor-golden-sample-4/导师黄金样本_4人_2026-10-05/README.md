# 四位导师真实数据黄金样本

生成时间：2026-10-05

本包严格以当前已审计的 C04/C07/C10/C15 契约为边界，不重新设计导师卡片，也不新建导师详情页。

## 这 4 位导师
- 吴嘉婧（教授）
- 黄袁（副教授）
- 李丹（副教授）
- 苏玉鑫（副教授）

## 可直接使用
`c15-professors-only-import.json`

这是按当前 C15 已确认字段生成的“导师结构化信息”导入 envelope：
- schemaVersion=1
- sourceSystem=sysu-sse-official
- professors 使用真实字段：externalKey/name/title/organization/avatarUrl/profileSummary/homepageUrl/contactSummary/status/sortOrder
- 其它业务数组留空

它不会猜 userId，不会创建万能文档，不会写 documentId/spaceId。

## 方向关系
`direction-content-not-direct-import.json`
`professor-direction-links.json`

这里保留 4 位导师的真实研究方向内容与关联。由于本次审计没有给出 `directions[]` 每一列的完整 C15 import 行 schema，因此这两个文件**故意不冒充可直接导入的方向 envelope**。C16/导入代理应读取当前源码，把这些内容映射到当前 `research_directions` 的真实字段后，再与 `professorDirections` 一起 dry-run。

这样做是为了避免凭印象猜 schema，确保与现有 C04/C15 实现完全对齐。

C16 已依据当前 `imports.ts` 的真实字段生成 `c16-full-import.json`：
- `plainDescription` 保留来源包的 definition / subtitle / intro（自动去重）；
- `prerequisites` 将来源包的结构化前置知识无损转成可展示文本；
- 来源包没有独立的 `undergraduateWork` 或展示关键词，因此分别保留空串 / 空数组，不臆造内容；
- `isEnabled=true`，`sortOrder` 使用来源包的 `sortOrderSuggested`；
- `professorDirections` 直接使用包内 23 条 externalKey 关系和 primary 标记。

可在仓库根目录运行 `node scripts/build-c16-golden-import.mjs` 确定性重建该 envelope。

## 万能文档人工正文
`professor-docs/*.md`

每位导师一篇 Markdown，包含：
- 基本信息
- 研究方向
- 官网原始栏目完整迁移
- 8 篇精选论文摘要级导读
- 官网全部代表性论文/著作完整著录
- 来源和采集哈希

这些文件**不包含** C14 的两个受管 H2：
- 在研课题与本科生招募
- 项目与竞赛动态

因此后续 C14 仍可独立维护 managed section，不会与官网人工正文冲突。

当前代码审计显示：C15 import 不会创建万能文档，也没有“安全批量初始化人工正文区”的公开写接口。
所以 C16 应完成：
1. 导师 import；
2. get-or-create / bind 每位导师万能文档；
3. 增加管理员专用 initialize-only 正文初始化能力；
4. 仅当导师文档人工正文为空/未初始化时写入本包 Markdown；
5. 已有人工正文时 fail closed，禁止静默覆盖。

## 论文
- `papers/paper-catalog.json`：84 条官网论著完整归档
- `papers/selected-paper-digests.json`：32 篇精选论文导读（4 人 × 8 篇）

精选导读只依据公开摘要、作者/出版社/会议材料，不声称阅读全文。

## 头像
- `assets/avatars/*.jpg`：本地保留的学院公开照片
- `avatar-source-map.json`：官方远程头像 URL + 本地文件映射

当前 Professor.avatarUrl 只接受 http/https，所以 `c15-professors-only-import.json` 里使用学院官方远程 URL。本地 jpg 留给后续图片上传能力或 URL 失效兜底。

## C16 真实 E2E 验收建议
1. dry-run 导入 4 位导师，确认无 422；
2. 正式 import，确认卡片出现；
3. 建立研究方向及关联；
4. 为 4 位导师 get-or-create 万能文档；
5. initialize-only 写入 4 篇 Markdown；
6. 导师卡片/姓名点击进入对应 `/space/:spaceId/page/:pageId`；
7. 检查头像、职称、方向、摘要、联系方式、官网；
8. 检查 32 篇论文导读与 84 条完整著录；
9. 二次 import 应为 unchanged/幂等，不重复创建导师；
10. 验证 C14 managed section 更新不覆盖人工正文。

## 校验
`validation-report.json`

本包校验状态：PASS
- 导师：4
- 使用研究方向：22
- 导师-方向关联：23
- 官网论著：84
- 精选导读：32
- 万能文档 Markdown：4
- 本地头像：4

# C16：四位导师黄金样本接入指令

输入数据目录为本包。

必须遵循当前源码，不允许根据本文件猜 DB schema。

1. 先读取当前 C04/C07/C10/C15/C16 代码，确认当前 import/Professor/Direction/UniversalDocumentAdapter 契约。
2. 对 `c15-professors-only-import.json` 先 dryRun=true；只有 0 errors 才正式导入。
3. 将 `direction-content-not-direct-import.json` 映射到当前源码的真实 direction import schema，再导入方向。
4. 使用 `professor-direction-links.json` 建立 professorDirections；每位导师第一项为 primary。
5. 不猜 userId。导师本人账号绑定留给管理员后续操作。
6. 为四位导师使用现有 get-or-create/bind 能力创建或绑定万能文档。
7. 若 C16 已实现管理员专用人工正文初始化能力，则按 `document-manifest.json` 和 `professor-docs/*.md` 初始化。
8. 人工正文初始化必须 initialize-only：文档已有人工正文时 fail closed，禁止静默覆盖。
9. 严禁写入/覆盖 C14 两个 managed H2。
10. 完成真实前端 E2E：导师卡片显示 → 点击姓名/卡片 → 对应万能文档。
11. 二次导入验证 externalKey 幂等。
12. 验证学生只读、绑定导师只改自己文档、research_admin 可管理全部。
13. 所有 Git 仅本地，禁止 push/PR/release/任何远程写入。

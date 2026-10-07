# Codex：7位正教授批量资料接入（仅在黄金样本前端验收后执行）

本包是内容准备包，不允许据此重设计 Professor / Direction / Universal Document schema。

执行前必须先读取最新：C04/C07/C10/C14/C15/C16 源码与 handoff。

1. `c15-professors-only-import.json` 先 dryRun=true，0 errors 后才能正式 import。
2. `direction-content-not-direct-import.json` 不是直接导入格式：先查询现有 research_directions；同名/已规范化方向必须复用，禁止制造重复近义方向。
3. 根据 `professor-direction-links.json` 建关联，必要时输出映射审计表后再写。
4. 不猜 userId。
5. 为没有绑定文档的教授使用现有 get-or-create/bind；已有绑定必须复用。
6. `professor-docs/*.md` 只能通过 C16 initialize-only 人工正文能力写入；已有人工正文 fail closed。
7. 绝不覆盖 C14 managed H2。
8. 吴嘉婧 externalKey 与黄金样本相同，必须 upsert/unchanged，禁止生成第二个教授记录或第二份绑定。
9. 二次导入验证幂等。
10. 所有 Git 仅本地，禁止 push/PR/release。

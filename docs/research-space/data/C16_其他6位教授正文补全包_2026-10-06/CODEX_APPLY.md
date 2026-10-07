# C16 其他 6 位教授正文补全包：Codex 使用说明

本包解决“黄金四位有完整正文，但另外 6 位教授仍只有粗糙模板/英文论文标题”的问题。

目标教授：
- 陈武辉
- 黄翰
- 黄华威
- 余阳
- 郑子彬
- 周育人

## 权威文件

1. `structured-professor-content-v2.json`
   - 6 位教授可直接映射到 Universal Document structured blocks 的正文数据。
2. `selected-papers-enriched-v2.json`
   - 48 篇精选论文。
   - 每篇增加 `studentFriendlyTitle`，主标题必须使用这个字段。
   - `originalTitle` 只作为第二层英文原题。
3. `professor-docs-v2/*.md`
   - 人工可读版本，便于核对每位教授完整正文。
4. `paper-docs-v2/*.md`
   - 48 篇论文文档正文草稿。
5. `canonical-direction-mapping.md`
   - 新教授到已有 canonical Direction 的映射。

## 必须遵守

- 不新建重复 Professor。
- 不新建第二篇教授文档；更新现有 binding 对应 Page。
- Page 外层已显示标题，正文不要再重复同名 H1。
- 研究方向必须复用 canonical Direction。
- 论文卡主标题用 `studentFriendlyTitle`；英文原题用 `originalTitle`。
- 摘要导读严格使用 `digest.problem / approach / conclusion`。
- `sourceUrl` 必须作为“摘要来源”真实链接。
- 无可靠摘要的官网论文只做完整著录，不生成导读。
- C14 两个 managed section 必须保留，不覆盖人工正文。
- 四位黄金样本仍以原 VK demo 为准；本包只补另外 6 位。

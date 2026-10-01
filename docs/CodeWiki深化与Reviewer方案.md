# CodeWiki 深化方案（已执行）

> **状态**：**已落地**（2026-07-24）。细节以代码为准。  
> **范围**：iWiki CodeWiki 探索/撰写质量 + Markdown 渲染 + 阅读体验  
> **约束**：平台解耦、最小改动、不自动 commit

---

## 已完成项

| 项 | 落地位置 |
|----|----------|
| P0 h4–h6 + 高级 Markdown / Mermaid 图 | `packages/sse-ui/.../SlMarkdownView.vue`；`iwiki-theme.css` prose |
| 站内链接特殊渲染 + SPA 跳转 | `SlMarkdownView` `data-wiki-link` + `PageView` `@navigate` |
| P1 tool 续轮 runtime | `openai-chat.ts` `chatCompletion`；`code-wiki-agent-runtime.ts`（有 tool_calls 必须续轮） |
| P2 Reviewer + deepen | `code-wiki-reviewer.ts`；pipeline `review` 阶段 |
| P3 Plan/Write 加厚 | `ensureCorePages` 强制更多叶子；Writer/Verifier 提示升级 |
| 根页/父页子目录链接 | `buildIndexContent` + publish 时父页追加「子文档」 |
| 目录面板可点 | `DocNavPanel` 默认展开、点击跳转 |
| 进度权重 / 阶段 UI | `code-wiki-progress` + `CodeWikiProgressView` 含 review |

## 验证建议

1. 打开含 `####` 的 CodeWiki 页 → 应为标题  
2. 点根页「文档目录」链接 → SPA 跳转子页  
3. 右侧目录项点击切换文档  
4. 新生成任务进度出现「Reviewer 覆盖度评审与补探」  
5. 生成者/管理员可编辑（原有 `canEditPage`）

## 后续可选

- ~~给更多探索批次默认走 tool agent~~（文档初探 / classify / features / architecture / api / implementations / Reviewer 均已接 `runToolAgent`；Writer/Planner 仍以探索记忆 + 片段为主）  
- Mermaid 序列图/类图主题细化  
- Reviewer 缺口写入「已知局限」页正文  
- Planner/Writer 按需 tool 抽查源码（控成本）

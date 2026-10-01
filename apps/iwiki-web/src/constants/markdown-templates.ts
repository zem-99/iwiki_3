export interface MarkdownTemplate {
  id: string;
  label: string;
  description: string;
  content: string;
}

export const MARKDOWN_TEMPLATES: MarkdownTemplate[] = [
  {
    id: 'blank',
    label: '空白',
    description: '从零开始编写',
    content: '',
  },
  {
    id: 'guide',
    label: '说明文档',
    description: '概述 + 步骤',
    content: `## 概述

简要说明本文档的目的与背景。

## 主要内容

- 要点一
- 要点二

## 步骤

1. 第一步
2. 第二步

## 参考

- 相关链接或文档
`,
  },
  {
    id: 'api',
    label: 'API 文档',
    description: '接口说明表格',
    content: `## 接口说明

\`\`\`http
GET /api/example
Authorization: Bearer {token}
\`\`\`

## 请求参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| id | string | 是 | 资源 ID |

## 响应示例

\`\`\`json
{
  "ok": true
}
\`\`\`
`,
  },
  {
    id: 'meeting',
    label: '会议纪要',
    description: '议题与待办',
    content: `## 会议信息

- **时间**：
- **参与人**：

## 议题

1. 议题一
2. 议题二

## 结论与待办

- [ ] 待办事项 A
- [ ] 待办事项 B
`,
  },
];

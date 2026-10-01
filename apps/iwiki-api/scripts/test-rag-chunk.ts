/** 临时验证脚本：npx tsx scripts/test-rag-chunk.ts */
import { buildPageChunks, chunkMarkdownStructured } from '../src/services/rag-chunk.js';

const longPara = '这是一个很长的段落。'.repeat(120); // ~1200 chars
const longCode = ['```python', ...Array.from({ length: 80 }, (_, i) => `print("line ${i}: some content here")`), '```'].join('\n');

const sample = `前言段落，没有任何标题。

# 部署指南

这是部署指南的简介，介绍整体流程。

## Windows 环境

Windows 下需要先安装 Node.js。然后执行以下命令：

\`\`\`powershell
npm install
npm run build
\`\`\`

安装完成后启动服务即可。

### 常见问题

| 问题 | 解决方案 |
|------|----------|
| 端口占用 | 修改 PORT 环境变量 |
| 权限不足 | 以管理员运行 |

## Linux 环境

${longPara}

${longCode}

# 附录

短小节。
`;

const chunks = chunkMarkdownStructured(sample);
console.log(`共 ${chunks.length} 块\n`);
for (const [i, c] of chunks.entries()) {
  console.log(`--- 块 ${i} | 章节: "${c.heading}" | ${c.text.length} 字 ---`);
  console.log(c.text.length > 160 ? `${c.text.slice(0, 80)} …… ${c.text.slice(-60)}` : c.text);
  console.log();
}

// 断言检查
let failed = 0;
const assert = (cond: boolean, msg: string) => {
  if (!cond) {
    failed++;
    console.error(`[FAIL] ${msg}`);
  } else {
    console.log(`[ OK ] ${msg}`);
  }
};

assert(chunks.every((c) => c.text.length <= 900), '所有块 ≤ 900 字');
assert(chunks.some((c) => c.heading === '部署指南 > Windows 环境'), '存在二级章节路径');
assert(chunks.some((c) => c.heading === '部署指南 > Windows 环境 > 常见问题'), '存在三级章节路径');
assert(chunks[0]!.heading === '', '前言块无章节路径');
const tableChunk = chunks.find((c) => c.text.includes('端口占用'));
assert(Boolean(tableChunk && tableChunk.text.includes('| 问题 |')), '表格未被拦腰截断（表头与行同块）');
const codeChunks = chunks.filter((c) => c.text.includes('print("line'));
assert(codeChunks.every((c) => c.text.startsWith('```') || c.text.includes('```python')), '超长代码块每段带围栏');
assert(codeChunks.every((c) => c.text.trimEnd().endsWith('```')), '超长代码块每段闭合围栏');
const linuxChunks = chunks.filter((c) => c.heading === '部署指南 > Linux 环境' && c.text.includes('很长的段落'));
assert(linuxChunks.length >= 2, '超长段落被切成多块');

const page = buildPageChunks('部署文档', sample);
assert(page.every((c) => c.embedText.startsWith('【部署文档')), 'embedText 带文档标题前缀');
assert(
  page.some((c) => c.embedText.startsWith('【部署文档 > 部署指南 > Windows 环境】')),
  'embedText 带章节路径'
);
const empty = buildPageChunks('只有标题', '');
assert(empty.length === 1 && empty[0]!.embedText === '只有标题', '空正文只保留标题块');

console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
process.exit(failed ? 1 : 0);

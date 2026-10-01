/**
 * iWiki MCP Server —— stdio 传输入口（Claude Desktop 等本地客户端直连）。
 *
 * 环境变量：
 *   IWIKI_DATA_DIR   数据目录（与 iwiki-api 一致；直接复用同一 SQLite 库）
 *   IWIKI_API_TOKEN  用户的 iwk_ API Token（决定 MCP 能读写什么，权限与网页端一致）
 *
 * 启动：bin/iwiki-mcp（或 npx tsx src/index.ts）
 */
import { readFileSync } from 'fs';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { initSchema } from '../../iwiki-api/src/db/init.js';
import { resolveUser } from '../../iwiki-api/src/middleware/auth.js';
import { buildMcpServer } from '../../iwiki-api/src/mcp/server.js';

function loadEnvFile(): void {
  // 兼容无 dotenv 的最小 .env 读取（KEY=VALUE，# 注释），不覆盖已有环境变量
  const envFile = process.env.IWIKI_ENV_FILE;
  if (!envFile) return;
  try {
    const raw = readFileSync(envFile, 'utf8');
    for (const line of raw.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      const key = m[1];
      const val = m[2].replace(/^["']|["']$/g, '');
      if (!(key in process.env)) process.env[key] = val;
    }
  } catch {
    console.error('[iwiki-mcp] 无法读取 IWIKI_ENV_FILE:', envFile);
  }
}

async function main(): Promise<void> {
  loadEnvFile();

  if (!process.env.IWIKI_DATA_DIR) {
    console.error('[iwiki-mcp] 缺少环境变量 IWIKI_DATA_DIR（指向 iwiki-api 的数据目录）');
    process.exit(1);
  }
  const token = process.env.IWIKI_API_TOKEN ?? '';
  const user = token ? resolveUser(token) : undefined;
  if (!user) {
    console.error(
      '[iwiki-mcp] IWIKI_API_TOKEN 无效或未设置：请在 iWiki「个人设置 → API Token」创建 iwk_ 令牌'
    );
    process.exit(1);
  }

  initSchema();
  const server = buildMcpServer(user.id);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[iwiki-mcp] 已连接：用户 ${user.name}（${user.id}），stdio 传输就绪`);
}

main().catch((e) => {
  console.error('[iwiki-mcp] 启动失败:', e instanceof Error ? e.message : e);
  process.exit(1);
});

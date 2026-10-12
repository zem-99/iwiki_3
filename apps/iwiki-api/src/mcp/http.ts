import { Router } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { resolveUser } from '../middleware/auth.js';
import { isApiToken, verifyApiToken, type ApiTokenScope } from '../services/api-token.js';
import { buildMcpServer } from './server.js';

/**
 * MCP Streamable HTTP 传输：挂载在 /api/mcp。
 *
 * - 鉴权：与 authMiddleware 相同 —— Bearer 用户会话 token 或 iwk_ API Token，
 *   每个请求按其解析出的用户构建 McpServer，权限过滤天然生效；未带凭证 401。
 * - scope（MCP 安全模型 L0-L3）：API Token 携带 read / read-write / full 权限，
 *   read token 只见读工具；会话 token 等价 full。
 * - 无状态模式（sessionIdGenerator: undefined）：每次请求独立 server+transport，
 *   用完即毁，适配 Nginx 反代与水平扩展；Claude Desktop 等客户端亦可直连。
 */
export function mcpHttpRouter(): Router {
  const router = Router();

  router.use(async (req, res, next) => {
    const header = req.headers.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const user = bearer ? resolveUser(bearer) : undefined;
    if (!user) {
      res.status(401).json({
        jsonrpc: '2.0',
        error: { code: -32001, message: '未授权：请携带 Bearer 会话 token 或 iwk_ API Token' },
        id: null,
      });
      return;
    }
    const scope: ApiTokenScope | 'full' = isApiToken(bearer)
      ? verifyApiToken(bearer)?.scope ?? 'read'
      : 'full';
    (req as typeof req & { mcpUserId?: string; mcpScope?: ApiTokenScope | 'full' }).mcpUserId = user.id;
    (req as typeof req & { mcpScope?: ApiTokenScope | 'full' }).mcpScope = scope;
    next();
  });

  const handle = async (req: import('express').Request, res: import('express').Response) => {
    const extended = req as typeof req & { mcpUserId?: string; mcpScope?: ApiTokenScope | 'full' };
    const userId = extended.mcpUserId;
    if (!userId) {
      res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: '未授权' }, id: null });
      return;
    }
    // MCP 协议版本协商：客户端带来的 Mcp-Session-Context 无需持久化（无状态）
    const server = buildMcpServer(userId, {}, extended.mcpScope ?? 'full');
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  };

  router.post('/', handle);
  router.get('/', handle);
  router.delete('/', (_req, res) => {
    res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: '无状态模式不支持会话删除' }, id: null });
  });

  return router;
}

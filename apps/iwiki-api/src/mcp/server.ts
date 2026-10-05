import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import {
  buildRagSystemPrompt,
  retrieveForQuestion,
} from '../services/ai-rag.js';
import { streamChatCompletion } from '../services/openai-chat.js';
import {
  AGENT_TOOLS,
  executeTool,
  type AgentToolContext,
  type AgentToolName,
} from '../services/agent/tools.js';
import { pickDefaultModel } from '../services/ai-models.js';
import { isModelAvailableToUser } from '../services/platform-settings.js';
import { isPlatformAdmin } from '../services/platform-admin.js';

/**
 * iWiki MCP Server（与网页端 Agent 共用 services/agent/tools.ts，零新业务逻辑）。
 *
 * - Tools：与 Agent 同名的 11 个工具 + ai_ask（检索 + 一次性回答）；
 *   所有读/写都按传入的 userId（Bearer 会话 token 或 iwk_ API Token 解析出的用户）做权限过滤。
 * - Resources：iwiki://spaces、iwiki://space/{id}/docs、iwiki://doc/{id}、iwiki://space/{id}/toc。
 * - Prompts：summarize_doc / find_relevant_docs / weekly_report。
 */

/** AGENT_TOOLS 的 JSON Schema → zod raw shape（仅覆盖我们 schema 用到的构造，避免两处手写漂移） */
function jsonSchemaToZodShape(schema: Record<string, unknown> | undefined): z.ZodRawShape {
  const props = (schema?.properties ?? {}) as Record<
    string,
    { type?: string; description?: string; enum?: string[] }
  >;
  const required = new Set((schema?.required as string[]) ?? []);
  const shape: Record<string, z.ZodType> = {};
  for (const [name, prop] of Object.entries(props)) {
    let zt: z.ZodType;
    switch (prop.type) {
      case 'number':
      case 'integer':
        zt = z.number();
        break;
      case 'boolean':
        zt = z.boolean();
        break;
      case 'array':
        zt = z.array(z.string());
        break;
      case 'string':
      default:
        zt =
          prop.enum && prop.enum.length >= 1
            ? z.enum(prop.enum as [string, ...string[]])
            : z.string();
        break;
    }
    if (prop.description) zt = zt.describe(prop.description);
    shape[name] = required.has(name) ? zt : zt.optional();
  }
  return shape;
}

function toolResult(payload: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
  };
}

/** 按用户解析默认模型（与管理端配置一致） */
function defaultModelForUser(userId: string): string | null {
  const admin = isPlatformAdmin(userId);
  return pickDefaultModel(['deepseek-v4-flash', 'deepseek-v4-pro'].filter((id) => isModelAvailableToUser(id, admin)));
}

/** ai_ask：检索增强一次性回答（无工具循环） */
async function aiAsk(
  userId: string,
  question: string,
  opts: { scope?: 'global' | 'document' | 'space'; pageId?: string; spaceId?: string; model?: string },
  ctx: AgentToolContext
): Promise<string> {
  const { citations, contextBlocks } = await retrieveForQuestion(userId, question, {
    scope: opts.scope ?? (ctx.currentDocId ? 'document' : 'global'),
    pageId: opts.pageId ?? ctx.currentDocId,
    spaceId: opts.spaceId ?? ctx.currentSpaceId,
  });
  const model = opts.model || defaultModelForUser(userId);
  if (!model) {
    throw new Error('平台未配置可用模型，无法回答');
  }
  let answer = '';
  await streamChatCompletion(
    [
      { role: 'system', content: buildRagSystemPrompt(contextBlocks) },
      { role: 'user', content: question },
    ],
    {
      onContent: (delta) => {
        answer += delta;
      },
      onThinking: () => {},
    },
    model
  );
  if (citations.length) {
    answer += `\n\n来源：${citations.map((c, i) => `[${i + 1}] ${c.title}`).join('、')}`;
  }
  return answer;
}

export function buildMcpServer(userId: string, ctx: AgentToolContext = {}): McpServer {
  const server = new McpServer(
    { name: 'iwiki-mcp', version: '1.0.0' },
    { instructions: 'sse-iwiki 企业知识库。所有工具均按当前授权用户的权限过滤；写操作与网页端一致（写入后直接发布，并保留修订记录）。' }
  );

  const run = (name: AgentToolName, args: Record<string, unknown>) =>
    executeTool(userId, ctx, name, args);

  // ---- Tools：与 Agent 同名工具 ----
  for (const def of AGENT_TOOLS) {
    const name = def.function.name as AgentToolName;
    /*
     * read_image 是「把图片喂给模型」的多模态工具，结果必须走 image content block。
     * 本 server 的工具结果目前统一序列化成文本，注册了也只会返回一句「已读取」而看不到图，
     * 因此不暴露给 MCP 客户端（MCP 侧想看图片属于后续增强）。
     */
    if (name === 'read_image') continue;
    server.registerTool(
      name,
      { description: def.function.description, inputSchema: jsonSchemaToZodShape(def.function.parameters) },
      async (args) => {
        const result = await run(name, (args ?? {}) as Record<string, unknown>);
        return toolResult({ ok: result.ok, summary: result.summary, data: result.data });
      }
    );
  }

  // ---- Tool：ai_ask ----
  server.registerTool(
    'ai_ask',
    {
      description:
        '向 iWiki 知识库提问：先做权限过滤的混合检索（向量+BM25+重排），再基于命中文档生成一次性回答（不调用其他工具，无多步过程）。适合一问一答；需要多步调研请用 search_kb / read_doc 等工具组合。',
      inputSchema: {
        question: z.string().describe('问题（简体中文为佳）'),
        scope: z.enum(['global', 'document', 'space']).optional().describe('检索范围，默认 global'),
        pageId: z.string().optional().describe('scope=document 时的文档 id'),
        spaceId: z.string().optional().describe('scope=space 时的空间 id'),
      },
    },
    async (args) => {
      try {
        const answer = await aiAsk(userId, args.question, args, ctx);
        return toolResult({ ok: true, answer });
      } catch (e) {
        return toolResult({ ok: false, error: e instanceof Error ? e.message : '回答失败' });
      }
    }
  );

  // ---- Resources ----
  server.registerResource(
    'spaces',
    'iwiki://spaces',
    { description: '当前用户可见的空间列表' },
    async () => {
      const r = await run('list_spaces', {});
      return { contents: [{ uri: 'iwiki://spaces', mimeType: 'application/json', text: JSON.stringify(r.data) }] };
    }
  );

  server.registerResource(
    'space-docs',
    new ResourceTemplate('iwiki://space/{spaceId}/docs', {
      list: async () => {
        const r = await run('list_spaces', {});
        const spaces = (r.data as { spaces?: { id: string; name: string }[] }).spaces ?? [];
        return {
          resources: spaces.map((s) => ({
            uri: `iwiki://space/${s.id}/docs`,
            name: `${s.name} 的文档`,
            mimeType: 'application/json',
          })),
        };
      },
    }),
    { description: '某空间下的文档列表' },
    async (uri, { spaceId }) => {
      const r = await run('list_docs', { space_id: spaceId });
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(r.data) }] };
    }
  );

  server.registerResource(
    'space-toc',
    new ResourceTemplate('iwiki://space/{spaceId}/toc', {
      list: undefined,
    }),
    { description: '某空间的文档树（目录）' },
    async (uri, { spaceId }) => {
      const r = await run('list_docs', { space_id: spaceId });
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(r.data) }] };
    }
  );

  server.registerResource(
    'doc',
    new ResourceTemplate('iwiki://doc/{docId}', {
      list: undefined,
    }),
    { description: '按 id 读取文档全文（无权限时返回错误说明）' },
    async (uri, { docId }) => {
      const r = await run('read_doc', { doc_id: docId });
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: r.ok ? String((r.data as { content?: string })?.content ?? '') : JSON.stringify(r.data),
          },
        ],
      };
    }
  );

  // ---- Prompts ----
  server.registerPrompt(
    'summarize_doc',
    {
      description: '总结一篇 iWiki 文档',
      argsSchema: { docId: z.string().describe('文档 id（或「空间/标题」路径）') },
    },
    ({ docId }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: `请读取 iWiki 文档（doc_id 或路径：${docId}），用简体中文输出结构化总结：一句话主旨 + 分点关键内容 + 适用于新人的三点要点。`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'find_relevant_docs',
    {
      description: '在知识库中找与某主题相关的文档',
      argsSchema: { topic: z.string().describe('主题关键词') },
    },
    ({ topic }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: `请在 iWiki 知识库中检索与「${topic}」相关的文档，列出命中标题、相关度与摘要，并给出建议阅读顺序。`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'weekly_report',
    {
      description: '生成空间本周动态报告',
      argsSchema: { spaceId: z.string().optional().describe('空间 id，缺省为全部可见空间') },
    },
    ({ spaceId }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: `请基于 iWiki 中${spaceId ? `空间 ${spaceId}` : '我有权限的空间'}近期更新的文档，整理一份周报：按「新增/重要更新/值得关注」分类，每条附文档标题与链接。`,
          },
        },
      ],
    })
  );

  return server;
}

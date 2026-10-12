import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import AdmZip from 'adm-zip';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nanoid } from 'nanoid';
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
import { listGlossaryTerms } from '../services/glossary.js';
import { getUploadDir } from '../services/upload-store.js';
import { ingestZip } from '../services/projection/ingest.js';
import { serializePage, type FmPageRow } from '../services/projection/fm.js';
import { db } from '../db/init.js';
import type { ApiTokenScope } from '../services/api-token.js';
import { pickDefaultModel } from '../services/ai-models.js';
import { isModelAvailableToUser } from '../services/platform-settings.js';
import { isPlatformAdmin } from '../services/platform-admin.js';

/**
 * iWiki MCP Server（与网页端 Agent 共用 services/agent/tools.ts，零新业务逻辑）。
 *
 * - Tools：与 Agent 同名的 11 个工具 + ai_ask（检索 + 一次性回答）+ M5 专属工具
 *   （lookup_glossary / publish_note / upload_attachment / export_doc，Obsidian 工作流）；
 *   所有读/写都按传入的 userId（Bearer 会话 token 或 iwk_ API Token 解析出的用户）做权限过滤。
 * - scope（MCP 安全模型 L0-L3，服务器端强制）：read 只暴露读工具；read-write/full 全量。
 *   L3 删除类操作永不进 MCP 工具集。
 * - Resources：iwiki://spaces、iwiki://space/{id}/docs、iwiki://doc/{id}、iwiki://space/{id}/toc。
 * - Prompts：summarize_doc / find_relevant_docs / weekly_report + Obsidian 四式
 *   （publish-current-note / pull-space / enrich-note / final-review）。
 */

/** 写工具（scope=read 时不注册——工具列表层面就不可见） */
const WRITE_TOOLS = new Set<string>([
  'write_note',
  'append_to_doc',
  'edit_doc',
  'edit_page_config',
  'publish_note',
  'upload_attachment',
  'remember_user',
]);

const ASSET_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.pdf', '.mp4', '.mp3', '.zip']);
const UPLOAD_ATTACHMENT_MAX = 10 * 1024 * 1024;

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

export function buildMcpServer(
  userId: string,
  ctx: AgentToolContext = {},
  scope: ApiTokenScope | 'full' = 'full'
): McpServer {
  const server = new McpServer(
    { name: 'iwiki-mcp', version: '1.0.0' },
    { instructions: 'sse-iwiki 企业知识库。所有工具均按当前授权用户的权限过滤；写操作与网页端一致（写入后直接发布，并保留修订记录）。' }
  );

  const run = (name: AgentToolName, args: Record<string, unknown>) =>
    executeTool(userId, ctx, name, args);
  const readOnly = scope === 'read';

  // ---- Tools：与 Agent 同名工具 ----
  for (const def of AGENT_TOOLS) {
    const name = def.function.name as AgentToolName;
    /*
     * read_image 是「把图片喂给模型」的多模态工具，结果必须走 image content block。
     * 本 server 的工具结果目前统一序列化成文本，注册了也只会返回一句「已读取」而看不到图，
     * 因此不暴露给 MCP 客户端（MCP 侧想看图片属于后续增强）。
     */
    if (name === 'read_image') continue;
    // scope=read：写工具不注册（列表层面不可见，比调用时拒绝更干净）
    if (readOnly && WRITE_TOOLS.has(name)) continue;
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

  // ---- M5 专属工具：Obsidian 工作流（查阅/发布/导出）----

  server.registerTool(
    'lookup_glossary',
    {
      description: '查询学院公共词库（术语标准定义与别名）。写笔记/文档时核实术语用。',
      inputSchema: { q: z.string().optional().describe('术语关键词（缺省列全部）') },
    },
    async (args) => toolResult({ ok: true, terms: listGlossaryTerms({ q: args.q ?? '', userId }) })
  );

  // publish_note / upload_attachment 是写工具：read scope 下不注册（与 AGENT_TOOLS 写工具同门槛）
  if (!readOnly) {
    server.registerTool(
      'publish_note',
      {
        description:
          '把一篇带 frontmatter 的 Markdown 文档发布到知识库（Obsidian 笔记的一键开源）。内容含 iwiki-id/iwiki-rev 头时对齐已有文档走三路合并更新（冲突如实报告，不静默覆盖）；[[双链]] 原生支持。',
        inputSchema: {
          title: z.string().describe('文档标题'),
          content: z.string().describe('Markdown 正文（可含 --- frontmatter --- 头）'),
          space_id: z.string().describe('目标空间 id（可用 list_spaces 查询；个人空间亦可）'),
        },
      },
      async (args) => {
        // 单文档包成 zip 走摄取引擎：安全闸/权限/配额/iwiki-id 对齐/三路合并全部复用
        const zip = new AdmZip();
        const fmContent = args.content.startsWith('---\n')
          ? args.content
          : `---\ntype: md\n---\n\n${args.content}`;
        zip.addFile(`${args.title}.md`, Buffer.from(fmContent, 'utf8'));
        const result = await ingestZip(zip.toBuffer(), args.space_id, userId);
        if (!result.ok) return toolResult({ ok: false, error: result.error });
        return toolResult({ ok: true, report: result.report });
      }
    );

    server.registerTool(
      'upload_attachment',
      {
        description:
          '上传附件（图片/PDF 等）到平台，返回可嵌入文档的 URL。Obsidian 笔记里的本地图片先传这里，再把返回地址写进文档。',
        inputSchema: {
          filename: z.string().describe('文件名（含扩展名，决定类型白名单校验）'),
          base64: z.string().describe('文件内容 base64（≤10MB）'),
        },
      },
      async (args) => {
        const ext = args.filename.toLowerCase().slice(args.filename.lastIndexOf('.'));
        if (!ASSET_EXT.has(ext)) {
          return toolResult({ ok: false, error: `附件类型不在白名单：${ext}` });
        }
        const bytes = Buffer.from(args.base64, 'base64');
        if (!bytes.length || bytes.length > UPLOAD_ATTACHMENT_MAX) {
          return toolResult({ ok: false, error: '附件为空或超过 10MB 上限' });
        }
        const stored = `${nanoid(6)}-${args.filename.replace(/[\\/:*?"<>|]/g, '_')}`;
        try {
          writeFileSync(join(getUploadDir(), stored), bytes);
        } catch {
          return toolResult({ ok: false, error: '附件落盘失败' });
        }
        return toolResult({
          ok: true,
          url: `/api/uploads/files/${encodeURIComponent(stored)}`,
          filename: stored,
          size_kb: Math.round(bytes.length / 1024),
        });
      }
    );
  }

  server.registerTool(
    'export_doc',
    {
      description:
        '导出一篇文档的完整 FM 格式（frontmatter + Markdown + 结构化块），可直接存为 Obsidian 笔记文件。frontmatter 里的 iwiki-id/iwiki-rev 是以后回传同步的凭证。',
      inputSchema: { doc_id: z.string().describe('文档 id') },
    },
    async (args) => {
      // 读权限：复用共享工具层的可见性过滤
      const read = await run('read_doc', { doc_id: args.doc_id });
      if (!read.ok) return toolResult({ ok: false, error: (read.data as { error?: string }).error ?? '无权访问' });
      const row = db
        .prepare(
          `SELECT id, space_id, parent_id, title, content, page_type, page_config, visibility,
                  updated_at, latest_rev_no, fm_extra FROM pages WHERE id = ?`
        )
        .get(args.doc_id) as FmPageRow | undefined;
      if (!row) return toolResult({ ok: false, error: '文档不存在' });
      const spaceName = (db.prepare('SELECT name FROM spaces WHERE id = ?').get(row.space_id) as { name: string }).name;
      return toolResult({ ok: true, doc: serializePage(row, spaceName) });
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

  /*
   * Obsidian 四式（本地优先改造 M5）：服务器下发的「流程按钮」——发布当前笔记 /
   * 拉取空间 / 对照完善 / 期末合集。每条 prompt 内置操作规程（先传图再发布、
   * frontmatter 保留、冲突不擅自覆盖），把安全流程固化成可分发的肌肉记忆。
   */
  server.registerPrompt(
    'publish-current-note',
    {
      description: '一键开源：把本地 Obsidian 笔记发布到 iWiki 知识库',
      argsSchema: { file: z.string().describe('本地笔记路径') },
    },
    ({ file }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: `把本地笔记 ${file} 发布到 iWiki：
1. 读笔记全文；若有图片，逐张调 upload_attachment 上传并把引用替换为返回地址；
2. 调 publish_note 发布（标题=文件名；保留笔记已有的 frontmatter 中 iwiki-id/iwiki-rev 字段以对齐更新）；
3. 报告结果（新建/更新/冲突）。冲突时说明两侧差异，不要擅自覆盖。`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'pull-space',
    {
      description: '一键补充（拉）：把某空间的文档导出为本地 Obsidian 笔记',
      argsSchema: { space: z.string().describe('空间名或 id') },
    },
    ({ space }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: `把 iWiki 空间「${space}」拉成本地笔记：
1. list_spaces 找到空间，list_docs 列出文档；
2. 对用户指定的文档逐篇 export_doc 导出 FM 格式，写入本地 Obsidian 库（frontmatter 保留——里面有 iwiki-id/iwiki-rev，是以后回传同步的凭证）。`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'enrich-note',
    {
      description: '对照 wiki 完善笔记：检索知识库相关内容，指出出入并注入引用',
      argsSchema: { file: z.string().describe('本地笔记路径') },
    },
    ({ file }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: `对照完善笔记 ${file}：
1. 读本地笔记，提炼 2-4 个检索词；
2. 逐词 search_kb（scope=my_all），必要时 read_doc 精读；
3. 输出：本地笔记与知识库的出入点（互补/矛盾/过期），并给出可直接粘贴的引用段落（含 [[双链]]）。不要擅自改本地笔记。`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'final-review',
    {
      description: '期末合集：合并课件内容、本地笔记与知识库现有内容成复习文档',
      argsSchema: { topic: z.string().describe('课程/主题') },
    },
    ({ topic }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: `生成「${topic}」期末复习合集：
1. search_kb 检索课件与知识库内容；read_doc 精读关键文档；
2. 读用户本地相关笔记（如有）；
3. 合成复习文档：重点速览 → 按主题展开（每节标注来源）→ 易错点 → 自测题；
4. 询问用户确认后调 publish_note 开源到知识库。`,
          },
        },
      ],
    })
  );

  return server;
}

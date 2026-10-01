import type { RepoFile } from './code-wiki-filter.js';
import {
  chatCompletion,
  type ChatMessage,
  type ChatToolCall,
  type ChatToolDefinition,
} from './openai-chat.js';

const MAX_TURNS = 10;
const MAX_TOOL_RESULT_CHARS = 12000;

export type AgentToolContext = {
  files: RepoFile[];
  /** 仓库根（相对路径，用于 list_dir） */
  rootHint?: string;
};

const REPO_TOOLS: ChatToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'list_dir',
      description: '列出已扫描仓库中某目录下的文件/子目录（基于扫描结果，非实时磁盘）',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '相对仓库根的目录路径，空或 "." 表示根',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: '读取已扫描源码文件的片段',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '文件相对路径' },
          start: { type: 'number', description: '起始行（1-based，可选）' },
          end: { type: 'number', description: '结束行（含，可选）' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep',
      description: '在已扫描源码中按正则搜索',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string' },
          glob: { type: 'string', description: '路径子串过滤，可选' },
          limit: { type: 'number', description: '最多返回条数，默认 30' },
        },
        required: ['pattern'],
      },
    },
  },
];

function truncate(s: string, max = MAX_TOOL_RESULT_CHARS) {
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n…(截断)`;
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw || '{}') as Record<string, unknown>;
  } catch {
    return {};
  }
}

function runTool(name: string, args: Record<string, unknown>, ctx: AgentToolContext): string {
  const files = ctx.files;
  if (name === 'list_dir') {
    const dir = String(args.path ?? '.').replace(/^\.\/?/, '').replace(/\\/g, '/');
    const prefix = !dir || dir === '.' ? '' : dir.endsWith('/') ? dir : `${dir}/`;
    const dirs = new Set<string>();
    const fileNames: string[] = [];
    for (const f of files) {
      const p = f.path.replace(/\\/g, '/');
      if (prefix && !p.startsWith(prefix)) continue;
      const rest = prefix ? p.slice(prefix.length) : p;
      if (!rest) continue;
      const slash = rest.indexOf('/');
      if (slash >= 0) dirs.add(rest.slice(0, slash));
      else fileNames.push(rest);
    }
    return truncate(
      JSON.stringify(
        {
          path: dir || '.',
          directories: [...dirs].sort().slice(0, 80),
          files: fileNames.sort().slice(0, 120),
        },
        null,
        2
      )
    );
  }

  if (name === 'read_file') {
    const path = String(args.path ?? '').replace(/\\/g, '/');
    const hit =
      files.find((f) => f.path === path) ||
      files.find((f) => f.path.endsWith('/' + path) || f.path.endsWith(path));
    if (!hit) return JSON.stringify({ error: `未找到文件：${path}` });
    const lines = hit.content.split('\n');
    const start = Math.max(1, Number(args.start) || 1);
    const end = Math.min(lines.length, Number(args.end) || Math.min(lines.length, start + 199));
    const slice = lines.slice(start - 1, end);
    return truncate(
      JSON.stringify({
        path: hit.path,
        start,
        end,
        totalLines: lines.length,
        content: slice.join('\n'),
      })
    );
  }

  if (name === 'grep') {
    const pattern = String(args.pattern ?? '');
    const glob = String(args.glob ?? '').replace(/\\/g, '/');
    const limit = Math.min(80, Math.max(1, Number(args.limit) || 30));
    let re: RegExp;
    try {
      re = new RegExp(pattern, 'i');
    } catch {
      return JSON.stringify({ error: '无效正则' });
    }
    const hits: { path: string; line: number; text: string }[] = [];
    for (const f of files) {
      if (glob && !f.path.includes(glob)) continue;
      const lines = f.content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (!re.test(lines[i])) continue;
        hits.push({ path: f.path, line: i + 1, text: lines[i].slice(0, 200) });
        if (hits.length >= limit) {
          return truncate(JSON.stringify({ hits, truncated: true }));
        }
      }
    }
    return truncate(JSON.stringify({ hits, truncated: false }));
  }

  return JSON.stringify({ error: `未知工具：${name}` });
}

/**
 * 带工具的 Agent 循环。
 * **硬约束**：一旦模型返回 tool_calls，必须执行工具并进入下一轮，禁止当作终稿结束。
 */
export async function runToolAgent(opts: {
  modelId: string;
  system: string;
  user: string;
  ctx: AgentToolContext;
  maxTurns?: number;
  temperature?: number;
}): Promise<string> {
  const maxTurns = opts.maxTurns ?? MAX_TURNS;
  const messages: ChatMessage[] = [
    { role: 'system', content: opts.system },
    { role: 'user', content: opts.user },
  ];

  for (let turn = 0; turn < maxTurns; turn++) {
    const result = await chatCompletion(messages, {
      modelId: opts.modelId,
      tools: REPO_TOOLS,
      tool_choice: 'auto',
      temperature: opts.temperature ?? 0.2,
    });

    // ★ 有 tool_calls → 必须续轮
    if (result.tool_calls.length) {
      messages.push({
        role: 'assistant',
        content: result.content || null,
        tool_calls: result.tool_calls,
      });
      for (const call of result.tool_calls) {
        const args = parseArgs(call.function?.arguments || '{}');
        const output = runTool(call.function?.name || '', args, opts.ctx);
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: call.function?.name,
          content: output,
        });
      }
      continue;
    }

    if (result.content.trim()) return result.content.trim();
    throw new Error('Agent 未返回正文且无工具调用');
  }

  // 兜底：最后一轮强制无工具要正文
  const final = await chatCompletion(messages, {
    modelId: opts.modelId,
    tool_choice: 'none',
    temperature: opts.temperature ?? 0.2,
  });
  if (final.content.trim()) return final.content.trim();
  throw new Error(`Agent 超过 ${maxTurns} 轮仍未给出终稿`);
}

/** 导出供测试：确认 tool_calls 会触发执行 */
export function executeToolCallsForTest(calls: ChatToolCall[], ctx: AgentToolContext) {
  return calls.map((c) => ({
    id: c.id,
    name: c.function.name,
    result: runTool(c.function.name, parseArgs(c.function.arguments), ctx),
  }));
}

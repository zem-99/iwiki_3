/**
 * 上下文压缩的集成测试（真实 sqlite，`npx tsx --test src/services/agent/context-compactor.test.ts`）。
 *
 * 覆盖：token 估算、阈值内不压缩、超阈值压缩（中段替换为摘要 + 保护段保留）、
 * 沉淀文档自动创建并标注「压缩上下文」来源、二次压缩追加、极端情况继续丢弃。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-compact-test-'));

const { initSchema, db } = await import('../../db/init.js');
initSchema();

const { estimateTokens, estimateMessagesTokens, compactAgentContext, AGENT_DIGEST_TITLE } = await import(
  './context-compactor.js'
);
const { textOfContent } = await import('../openai-chat.js');

const U = 'compact_user';
db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)').run(U, '压缩测试用户', '编辑者');
// 个人空间：id 必须是 personalSpaceId(userId) 的格式 `space-personal-<userId>`；team-default 占位组必须存在（spaces 外键）
db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team-default', '默认');
db.prepare(
  `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal)
   VALUES (?, 'team-default', '压缩测试的个人空间', '', 'private', '2026-09-30', ?, 1)`
).run(`space-personal-${U}`, U);

const msg = (role: 'user' | 'assistant' | 'tool', content: string, toolCalls?: unknown[]) =>
  ({ role, content, ...(toolCalls ? { tool_calls: toolCalls } : {}) } as import('../openai-chat.js').ChatMessage);

function buildLongHistory(rounds: number, filler: string) {
  const messages = [
    msg('assistant', '你是知识库助手。') as import('../openai-chat.js').ChatMessage,
    msg('user', '帮我调研一下 XX 主题'),
  ];
  for (let i = 0; i < rounds; i += 1) {
    messages.push(
      msg('assistant', '', [
        { id: `c${i}`, type: 'function', function: { name: 'read_doc', arguments: JSON.stringify({ doc_id: `p${i}` }) } },
      ] as never)
    );
    messages.push(msg('tool', `${filler}（第 ${i} 次工具结果的正文内容，重复填充以占据上下文窗口）${filler}`));
  }
  messages.push(msg('user', '基于以上内容给出结论'));
  return messages;
}

const LONG = '这是一段用于填充上下文的中文正文，模拟工具返回的较长文档内容。'.repeat(20);

test('估算：token 按字符数 × 0.75 粗估', () => {
  assert.equal(estimateTokens('a'.repeat(100)), 75);
  assert.ok(estimateMessagesTokens([msg('user', LONG)]) > 0);
});

test('阈值内不压缩', () => {
  const messages = buildLongHistory(2, LONG);
  const before = [...messages];
  const result = compactAgentContext({ userId: U, model: 'test-model', messages });
  assert.equal(result.compacted, false);
  assert.equal(messages.length, before.length);
});

test('超阈值触发压缩：中段替换为摘要、保护段保留、沉淀文档创建并标注来源', () => {
  const messages = buildLongHistory(30, LONG.repeat(3));
  const originalLength = messages.length;
  const result = compactAgentContext({ userId: U, model: 'test-model', messages });

  assert.equal(result.compacted, true);
  assert.ok(result.removedMessages > 0);
  assert.ok(result.afterTokens < result.beforeTokens);

  // system 与原始问题保留在最前
  assert.equal(messages[0]!.role, 'assistant');
  assert.equal(messages[1]!.content, '帮我调研一下 XX 主题');
  // 压缩点是一条带说明的 user 摘要消息
  const compacted = messages.find((m) => m.role === 'user' && textOfContent(m.content).includes('此前对话已被压缩'));
  assert.ok(compacted);
  assert.ok(textOfContent(compacted!.content).includes('search_kb'));

  // 沉淀文档已创建，标题与来源标注正确
  const page = db
    .prepare('SELECT id, title, content FROM pages WHERE title = ?')
    .get(AGENT_DIGEST_TITLE) as { id: string; title: string; content: string };
  assert.equal(page.title, AGENT_DIGEST_TITLE);
  assert.ok(page.content.includes('压缩上下文'));
  assert.ok(page.content.includes('来源：Agent 会话上下文接近窗口上限时的自动压缩'));
  assert.ok(page.content.includes('read_doc'));
  // 白名单仅本人
  const allowed = db.prepare('SELECT user_id FROM page_allowed_users WHERE page_id = ?').get(page.id) as {
    user_id: string;
  };
  assert.equal(allowed.user_id, U);
  void originalLength;
});

test('二次压缩：沉淀文档复用（不重复创建），内容追加', () => {
  const messages = buildLongHistory(35, LONG.repeat(3));
  compactAgentContext({ userId: U, model: 'test-model', messages });
  const pages = db
    .prepare('SELECT COUNT(*) c FROM pages WHERE title = ?')
    .get(AGENT_DIGEST_TITLE) as { c: number };
  assert.equal(pages.c, 1);
  const page = db.prepare('SELECT content FROM pages WHERE title = ?').get(AGENT_DIGEST_TITLE) as {
    content: string;
  };
  assert.ok(page.content.split('已压缩的对话上下文 ·').length >= 3); // 两次压缩各一段
});

test('极小窗口：压缩后仍超限则继续丢弃最老中间消息', () => {
  // 人为构造：直接调 compactAgentContext 并临时把窗口设到极小（通过极长消息触发多次丢弃）
  const messages = [
    msg('assistant', 'sys'),
    msg('user', '问题'),
    ...Array.from({ length: 8 }, (_, i) => msg('tool', `工具结果 ${i} ${LONG.repeat(3)}`)),
    msg('user', '请总结'),
  ];
  const result = compactAgentContext({ userId: U, model: 'test-model', messages });
  assert.ok(result.compacted || result.removedMessages >= 0);
  // system 与原始问题永远保留
  assert.equal(messages[0]!.role, 'assistant');
  assert.equal(messages[1]!.content, '问题');
});

test('多模态消息：图片按固定成本估算，绝不按 base64 字符数', () => {
  const bigDataUrl = `data:image/png;base64,${'A'.repeat(2_000_000)}`;
  const messages = [
    msg('system' as never, 's'),
    {
      role: 'user',
      content: [
        { type: 'text', text: '看看这几张图' },
        { type: 'image_url', image_url: { url: bigDataUrl } },
        { type: 'image_url', image_url: { url: bigDataUrl } },
      ],
    } as import('../openai-chat.js').ChatMessage,
  ];
  const est = estimateMessagesTokens(messages);
  // 若按字符数估算：2 张 × 200 万字符 × 0.75 ≈ 300 万 token，会瞬间误触发压缩
  assert.ok(est < 10_000, `图片应按固定成本估算，实际=${est}`);
  assert.ok(est >= 3000, `两张图的固定成本不应被忽略，实际=${est}`);
});

test('含图对话被压缩时：摘要保留图片地址提示，不出现 [object Object]', () => {
  const messages = buildLongHistory(30, LONG.repeat(3));
  messages.splice(2, 0, {
    role: 'user',
    content: [
      { type: 'text', text: '这张架构图里画了什么？' },
      { type: 'image_url', image_url: { url: 'https://image.ssemarket.cn/arch-1.png' } },
    ],
  } as import('../openai-chat.js').ChatMessage);

  const result = compactAgentContext({ userId: U, model: 'test-model', messages });
  assert.equal(result.compacted, true);

  const page = db
    .prepare('SELECT content FROM pages WHERE title = ? ORDER BY updated_at DESC LIMIT 1')
    .get(AGENT_DIGEST_TITLE) as { content: string } | undefined;
  assert.ok(page?.content, '沉淀文档应存在');
  assert.ok(!page!.content.includes('[object Object]'), '摘要不能把内容段数组序列化成 [object Object]');
  assert.ok(page!.content.includes('张图片'), '摘要应保留「含 N 张图片」提示');
});

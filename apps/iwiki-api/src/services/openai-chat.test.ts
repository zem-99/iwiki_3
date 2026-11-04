/**
 * openai-chat 的用量采集与降级重试（`npx tsx --test src/services/openai-chat.test.ts`）。
 *
 * 覆盖：usage 三种上游形态归一、缺字段的处理、stream_options 被端点拒绝后的自动降级
 * （并记住该端点）、模型拒绝图片时去图重发一次、多模态 content 的文本提取。
 * 用真实 sqlite（临时 IWIKI_DATA_DIR）seed 一个 DeepSeek Key，全局 fetch 打桩。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-openai-chat-test-'));

const { initSchema, db } = await import('../db/init.js');
initSchema();
db.prepare(
  `INSERT INTO platform_settings (key, value, updated_at, updated_by) VALUES ('deepseek_api_key', 'test-key', ?, NULL)
   ON CONFLICT(key) DO UPDATE SET value = excluded.value`
).run(new Date().toISOString());

const {
  streamChatCompletion,
  normalizeUsage,
  textOfContent,
  hasImageParts,
  imageUrlsOfContent,
  stripImageParts,
} = await import('./openai-chat.js');
type ChatMessage = import('./openai-chat.js').ChatMessage;

/* ---------------- fetch 打桩 ---------------- */

type FetchCall = { url: string; body: Record<string, unknown> };
let calls: FetchCall[] = [];
let respond: (call: FetchCall, index: number) => Response;

function sseResponse(frames: string[], status = 200): Response {
  const payload = frames.map((frame) => `data: ${frame}\n\n`).join('');
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload));
      controller.close();
    },
  });
  return new Response(stream, { status, headers: { 'Content-Type': 'text/event-stream' } });
}

function errorResponse(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

globalThis.fetch = (async (url: unknown, init: { body?: string } = {}) => {
  const call: FetchCall = { url: String(url), body: init.body ? JSON.parse(init.body) : {} };
  const index = calls.length;
  calls.push(call);
  return respond(call, index);
}) as unknown as typeof fetch;

function reset(fn: (call: FetchCall, index: number) => Response) {
  calls = [];
  respond = fn;
}

const ANSWER_FRAMES = [
  '{"choices":[{"delta":{"content":"你好"},"finish_reason":null}]}',
  '{"choices":[{"delta":{},"finish_reason":"stop"}]}',
];

/* ---------------- usage 归一化 ---------------- */

test('normalizeUsage：OpenAI 形态（prompt_tokens_details.cached_tokens）', () => {
  const usage = normalizeUsage({
    prompt_tokens: 1000,
    completion_tokens: 50,
    total_tokens: 1050,
    prompt_tokens_details: { cached_tokens: 768 },
  });
  assert.ok(usage);
  assert.equal(usage!.promptTokens, 1000);
  assert.equal(usage!.cachedTokens, 768);
  assert.equal(usage!.cacheMissTokens, 232);
  assert.equal(usage!.source, 'openai');
});

test('normalizeUsage：DeepSeek 形态（prompt_cache_hit_tokens / miss）', () => {
  const usage = normalizeUsage({
    prompt_tokens: 900,
    completion_tokens: 30,
    total_tokens: 930,
    prompt_cache_hit_tokens: 600,
    prompt_cache_miss_tokens: 300,
  });
  assert.ok(usage);
  assert.equal(usage!.cachedTokens, 600);
  assert.equal(usage!.cacheMissTokens, 300);
  assert.equal(usage!.source, 'deepseek');
});

test('normalizeUsage：只有基础字段 / 非法值', () => {
  const basic = normalizeUsage({ prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 });
  assert.ok(basic);
  assert.equal(basic!.cachedTokens, 0);
  assert.equal(basic!.cacheMissTokens, 10);
  assert.equal(basic!.source, 'generic');
  assert.equal(normalizeUsage(undefined), null);
  assert.equal(normalizeUsage({ prompt_tokens: 'x' }), null);
  assert.equal(normalizeUsage({ completion_tokens: Number.NaN }), null);
});

test('normalizeUsage：cached 超过 prompt 时夹紧到 prompt', () => {
  const usage = normalizeUsage({ prompt_tokens: 100, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 500 } });
  assert.ok(usage);
  assert.equal(usage!.cachedTokens, 100);
  assert.equal(usage!.cacheMissTokens, 0);
});

/* ---------------- 多模态 content 辅助 ---------------- */

test('textOfContent / hasImageParts / stripImageParts', () => {
  const parts = [
    { type: 'text' as const, text: '看看这张图' },
    { type: 'image_url' as const, image_url: { url: 'data:image/png;base64,AAAA' } },
  ];
  assert.equal(textOfContent(parts), '看看这张图');
  assert.equal(textOfContent('纯文本'), '纯文本');
  assert.equal(textOfContent(null), '');
  assert.equal(hasImageParts(parts), true);
  assert.equal(hasImageParts('纯文本'), false);
  assert.deepEqual(imageUrlsOfContent(parts), ['data:image/png;base64,AAAA']);

  const messages: ChatMessage[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: parts },
    { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,BBBB' } }] },
    { role: 'assistant', content: '好的' },
  ];
  const stripped = stripImageParts(messages);
  assert.equal(stripped.droppedImages, 2);
  assert.equal(stripped.messages[1]!.content, '看看这张图');
  // 只含图片的消息降级为占位文字，不能变成空 content
  assert.equal(stripped.messages[2]!.content, '（图片已省略）');
  assert.equal(stripped.messages[3]!.content, '好的');
});

/* ---------------- 流式：usage 与耗时 ---------------- */

test('流尾 usage 分片被采集，ttft/耗时可用', async () => {
  reset(() =>
    sseResponse([
      ...ANSWER_FRAMES,
      '{"choices":[],"usage":{"prompt_tokens":2000,"completion_tokens":80,"total_tokens":2080,"prompt_tokens_details":{"cached_tokens":1500}}}',
      '[DONE]',
    ])
  );
  let answer = '';
  const result = await streamChatCompletion(
    [{ role: 'user', content: '你好' }],
    { onContent: (t) => { answer += t; }, onThinking: () => {} },
    'deepseek-v4-flash',
    { retries: 0 }
  );
  assert.equal(answer, '你好');
  assert.ok(result.usage);
  assert.equal(result.usage!.promptTokens, 2000);
  assert.equal(result.usage!.cachedTokens, 1500);
  assert.ok(result.timing.ttftMs !== null && result.timing.ttftMs >= 0);
  assert.ok(result.timing.durationMs >= 0);
  assert.equal(result.imagesDropped, 0);
  // 默认带 include_usage（状态栏数据来源）
  assert.deepEqual(calls[0]!.body.stream_options, { include_usage: true });
});

test('上游完全不返回 usage 时：不出错、usage 为 undefined', async () => {
  reset(() => sseResponse(ANSWER_FRAMES));
  const result = await streamChatCompletion(
    [{ role: 'user', content: '你好' }],
    { onContent: () => {}, onThinking: () => {} },
    'deepseek-v4-flash',
    { retries: 0 }
  );
  assert.equal(result.usage, undefined);
  assert.equal(result.timing.attempts, 1);
});

/* ---------------- 降级 1：端点不支持 stream_options ---------------- */

test('stream_options 被 400 拒绝 → 去掉该字段重发一次，并记住该端点', async () => {
  reset((call) => {
    if (call.body.stream_options) return errorResponse(400, 'unknown field stream_options');
    return sseResponse(ANSWER_FRAMES);
  });
  const result = await streamChatCompletion(
    [{ role: 'user', content: '你好' }],
    { onContent: () => {}, onThinking: () => {} },
    'deepseek-v4-flash',
    { retries: 0 }
  );
  assert.equal(calls.length, 2);
  assert.ok(calls[0]!.body.stream_options);
  assert.equal(calls[1]!.body.stream_options, undefined);
  assert.equal(result.timing.attempts, 2);

  // 第二次调用：该端点已被记住，直接不带 stream_options（省掉一次探测失败）
  reset(() => sseResponse(ANSWER_FRAMES));
  await streamChatCompletion(
    [{ role: 'user', content: '再来一次' }],
    { onContent: () => {}, onThinking: () => {} },
    'deepseek-v4-flash',
    { retries: 0 }
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.body.stream_options, undefined);
});

/* ---------------- 降级 2：模型不支持图片输入 ---------------- */

test('模型拒绝图片 → 去图重发一次，imagesDropped 与去图基线正确', async () => {
  reset((call) => {
    const messages = call.body.messages as ChatMessage[];
    const hasImages = messages.some((m) => Array.isArray(m.content));
    if (hasImages) return errorResponse(400, 'this model does not support image input');
    return sseResponse(ANSWER_FRAMES);
  });
  const question: ChatMessage[] = [
    { role: 'system', content: 'sys' },
    {
      role: 'user',
      content: [
        { type: 'text', text: '这张图里是什么？' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
      ],
    },
  ];
  let answer = '';
  const result = await streamChatCompletion(
    question,
    { onContent: (t) => { answer += t; }, onThinking: () => {} },
    'deepseek-v4-flash',
    { retries: 0 }
  );
  assert.equal(calls.length, 2);
  assert.equal(result.imagesDropped, 1);
  assert.equal(answer, '你好');
  // 重发时用的消息基线：图片段被拿掉、文字保留（续写也要用这条基线，否则会再次 400）
  const sentAgain = calls[1]!.body.messages as ChatMessage[];
  assert.equal(sentAgain[1]!.content, '这张图里是什么？');
  assert.equal(result.timing.attempts, 2);
});

test('无图片的 400 不会触发去图重发（避免掩盖真实错误）', async () => {
  reset(() => errorResponse(400, 'bad request'));
  await assert.rejects(
    streamChatCompletion(
      [{ role: 'user', content: '你好' }],
      { onContent: () => {}, onThinking: () => {} },
      'deepseek-v4-flash',
      { retries: 0 }
    ),
    /bad request/
  );
  assert.equal(calls.length, 1);
});

test('工具调用分片在整轮结束前回调，参数保持完整', async () => {
  const args = JSON.stringify({ agent: 'research', task: '查找 AI 导师' });
  reset(() => sseResponse([
    JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-research', type: 'function', function: { name: 'delegate_agent', arguments: args } }] } }] }),
    '{"choices":[{"delta":{},"finish_reason":"tool_calls"}]}',
  ]));
  const events: string[] = [];
  await streamChatCompletion(
    [{ role: 'user', content: '查找导师' }],
    {
      onContent: () => {}, onThinking: () => {},
      onToolCall: (call) => {
        assert.equal(call.function.arguments, args);
        events.push(`incremental:${call.function.name}`);
      },
      onToolCalls: () => { events.push('final'); },
    },
    'deepseek-v4-flash',
    { retries: 0 },
  );
  assert.deepEqual(events, ['incremental:delegate_agent', 'final']);
});

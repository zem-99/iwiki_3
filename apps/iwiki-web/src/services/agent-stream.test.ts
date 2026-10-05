import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSseParser, consumeAgentStream } from './agent-stream-transport';
import { applyAgentEvent, canOfferWebFollowup } from './agent-message';
import type { RagMessage } from './ai-rag';

const runId = 'test-run';
const frame = (id: number, event: object) => `id: ${id}\r\ndata: ${JSON.stringify({ ...event, run_id: runId, event_id: id })}\r\n\r\n`;
const response = (text: string) => new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.close(); } }));
const message = (): RagMessage => ({ id: 'assistant', role: 'assistant', content: '', streaming: true, agentRun: { runId, cursor: 0, status: 'running', request: { question: 'original', pageId: 'page' }, startedAt: Date.now() } });

test('SSE parses CRLF at every chunk boundary, multiline data, comments and frame ids', () => {
  const text = ': keepalive\r\nid: 7\r\ndata: {"type":\r\ndata: "done"}\r\n\r\n';
  for (let split = 0; split <= text.length; split++) {
    const received: unknown[] = [];
    const parse = createSseParser((data, id) => received.push([JSON.parse(data), id]));
    parse(text.slice(0, split)); parse(text.slice(split));
    assert.deepEqual(received, [[{ type: 'done' }, '7']]);
  }
});

test('EOF resumes cursor, ignores duplicate replay and keeps partial frame out of buffer', async () => {
  const requests: { body: any; headers: any }[] = [];
  let state = message();
  await consumeAgentStream({ url: '/stream', token: 'account-token', options: { run_id: runId, question: 'original' }, creationToken: 'ticket', retryBaseMs: 0,
    fetcher: (async (_url, init) => {
      requests.push({ body: JSON.parse(init!.body as string), headers: init!.headers });
      return requests.length === 1
        ? response(frame(1, { type: 'delta', content: 'A' }) + 'id: 2\ndata: {"type":"delta"')
        : response(frame(1, { type: 'delta', content: 'A' }) + frame(2, { type: 'delta', content: 'B' }) + frame(3, { type: 'done', kbCitations: [], webCitations: [], notes: [], turns: 1 }));
    }) as typeof fetch,
    onEvent(event) { state = applyAgentEvent(state, event as any); },
  });
  assert.equal(state.content, 'AB'); assert.equal(state.agentRun!.cursor, 3); assert.equal(state.streaming, false);
  assert.deepEqual(requests[1]!.body, { run_id: runId, resume: true });
  assert.equal(requests[1]!.headers['Last-Event-ID'], '1');
  assert.equal(requests[0]!.headers['X-Agent-Creation-Token'], 'ticket');
});

test('network failure before response retries the exact initial ticket and run', async () => {
  const bodies: string[] = [];
  await consumeAgentStream({ url: '/stream', token: null, options: { run_id: runId, question: 'Q' }, creationToken: 'original-ticket', retryBaseMs: 0,
    fetcher: (async (_url, init) => {
      bodies.push(init!.body as string);
      assert.equal((init!.headers as any)['X-Agent-Creation-Token'], 'original-ticket');
      if (bodies.length === 1) throw new TypeError('network');
      return response(frame(1, { type: 'cancelled' }));
    }) as typeof fetch,
  });
  assert.equal(bodies.length, 2); assert.equal(bodies[0], bodies[1]);
});

test('reload reattaches a saved assistant without replaying tool cards or content', async () => {
  let state = applyAgentEvent(message(), { type: 'tool_call', id: 'tool', name: 'write_note', argsSummary: '', turn: 1, run_id: runId, event_id: 1 });
  state = JSON.parse(JSON.stringify(state));
  await consumeAgentStream({ url: '/stream', token: null, options: { run_id: runId }, resume: true, lastEventId: state.agentRun!.cursor,
    fetcher: (async (_url, init) => {
      assert.deepEqual(JSON.parse(init!.body as string), { run_id: runId, resume: true });
      return response(frame(1, { type: 'tool_call', id: 'tool', name: 'write_note', turn: 1 }) + frame(2, { type: 'tool_result', id: 'tool', name: 'write_note', ok: true, ms: 1, summary: 'saved' }) + frame(3, { type: 'done', notes: [], webCitations: [], kbCitations: [] }));
    }) as typeof fetch,
    onEvent(event) { state = applyAgentEvent(state, event as any); },
  });
  assert.equal(state.agentSteps!.length, 1); assert.equal(state.agentSteps![0]!.status, 'ok');
});

test('auth and expired responses never retry', async () => {
  for (const status of [401, 403, 404, 410]) {
    let calls = 0;
    await assert.rejects(consumeAgentStream({ url: '/stream', token: null, options: { run_id: runId }, fetcher: (async () => { calls++; return new Response('{}', { status }); }) as typeof fetch }));
    assert.equal(calls, 1);
  }
});

test('abort disconnects without retrying or requesting cancellation', async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(consumeAgentStream({ url: '/stream', token: null, options: { run_id: runId }, signal: controller.signal,
    fetcher: (async () => { calls++; controller.abort(); throw new DOMException('abort', 'AbortError'); }) as typeof fetch,
  }), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('recovery deadline bounds repeated EOF', async () => {
  let calls = 0;
  await assert.rejects(consumeAgentStream({ url: '/stream', token: null, options: { run_id: runId }, recoveryMs: 250, retryBaseMs: 1, fetcher: (async () => { calls++; return response(''); }) as typeof fetch }), /恢复超时/);
  assert.ok(calls > 1);
});

test('numbered heartbeats advance cursor; callback failures do not retry', async () => {
  let calls = 0;
  await consumeAgentStream({ url: '/stream', token: null, options: { run_id: runId }, fetcher: (async () => response(frame(1, { type: 'ping' }) + frame(2, { type: 'cancelled' }))) as typeof fetch });
  await assert.rejects(consumeAgentStream({ url: '/stream', token: null, options: { run_id: runId },
    fetcher: (async () => { calls++; return response(frame(1, { type: 'delta', content: 'A' })); }) as typeof fetch,
    onEvent() { throw new TypeError('quota'); },
  }), /quota/);
  assert.equal(calls, 1);
});

test('CTA requires completed successful empty KB search and no web success; failed/degraded searches do not qualify', () => {
  const state = message(); state.streaming = false; state.agentRun!.status = 'done';
  const step = { id: 'kb', name: 'search_kb', argsSummary: '', turn: 1, status: 'ok' as const, kbHits: [] };
  assert.equal(canOfferWebFollowup(state), false);
  state.agentSteps = [{ ...step, status: 'error' }]; assert.equal(canOfferWebFollowup(state), false);
  state.agentSteps = [{ ...step, degraded: true }]; assert.equal(canOfferWebFollowup(state), false);
  state.agentSteps = [step]; assert.equal(canOfferWebFollowup(state), true);
  state.agentRun!.status = 'running'; assert.equal(canOfferWebFollowup(state), false);
  state.agentRun!.status = 'done'; state.agentRun!.webFollowupUsed = true; assert.equal(canOfferWebFollowup(state), false);
  state.agentRun!.webFollowupUsed = false;
  state.agentSteps.push({ ...step, id: 'web', name: 'fetch_url' }); assert.equal(canOfferWebFollowup(state), false);
});

test('late events cannot modify a stopped run or another run', () => {
  const state = message(); state.agentRun!.status = 'cancelled';
  assert.equal(applyAgentEvent(state, { type: 'delta', content: 'late', run_id: runId, event_id: 1 }), state);
  const active = message();
  assert.equal(applyAgentEvent(active, { type: 'delta', content: 'other', run_id: 'other', event_id: 1 }), active);
});

test('usage 事件是累计快照：覆盖写入、重放幂等、不回退已完成状态', () => {
  const event = (id: number, totals: object, context: object) =>
    ({ type: 'usage', turn: 1, totals, context, run_id: runId, event_id: id }) as any;
  const ctx = { windowTokens: 32768, promptTokens: 1000, system: 500, tools: 400, dialogue: 100, estimated: false };
  const t1 = {
    promptTokens: 1000, completionTokens: 50, totalTokens: 1050, cachedTokens: 400, cacheMissTokens: 600,
    calls: 1, steps: 0, turns: 1, modelMs: 1200, toolMs: 0, ttftMsSum: 300, ttftCount: 1, estimated: false,
  };

  let state = applyAgentEvent(message(), event(1, t1, ctx));
  assert.equal(state.agentRun!.usage!.totalTokens, 1050);
  assert.equal(state.agentRun!.context!.windowTokens, 32768);

  // 同一事件重放（event_id 不前进）→ 原引用返回，不重复计算
  assert.equal(applyAgentEvent(state, event(1, t1, ctx)), state);

  // 新快照是「累计值」：直接覆盖，不做本地加法
  const t2 = { ...t1, promptTokens: 3000, completionTokens: 120, totalTokens: 3120, calls: 2, turns: 2, steps: 1 };
  state = applyAgentEvent(state, event(2, t2, { ...ctx, promptTokens: 3000 }));
  assert.equal(state.agentRun!.usage!.totalTokens, 3120);
  assert.equal(state.agentRun!.usage!.calls, 2);
  assert.equal(state.streaming, true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-multi-agent-'));
const { db } = await import('../../db/init.js');
const { runAgentStream } = await import('./loop.js');
type AgentSseEvent = import('./loop.js').AgentSseEvent;

function sse(chunks: unknown[]) {
  return `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`;
}

function content(text: string) {
  return sse([{ choices: [{ delta: { content: text }, finish_reason: 'stop' }] }]);
}

function delegations() {
  return sse([
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-course', type: 'function', function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'courses', task: '查找入门课程' }) } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 1, id: 'call-research', type: 'function', function: { name: 'delegate_agent', arguments: JSON.stringify({ agent: 'research', task: '查找 AI 导师' }) } }] } }] },
  ]);
}

test('super agent runs domain agents concurrently and aggregates their final answers', async () => {
  let parentCalls = 0;
  let activeChildren = 0;
  let maxActiveChildren = 0;
  const childAnswers: string[] = [];
  const parentToolChoices: Array<string | undefined> = [];
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const payload = JSON.parse(body) as { messages: Array<{ role: string; content: unknown }>; tool_choice?: string };
      const system = String(payload.messages[0]?.content ?? '');
      const child = system.includes('你负责课程') || system.includes('你负责研究方向');
      if (payload.tool_choice === 'required') {
        if (!child) {
          parentCalls += 1;
          parentToolChoices.push(payload.tool_choice);
        }
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Thinking mode does not support this tool_choice' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (child) {
        activeChildren += 1;
        maxActiveChildren = Math.max(maxActiveChildren, activeChildren);
        const answer = system.includes('你负责课程') ? '课程结果' : '科研结果';
        childAnswers.push(answer);
        setTimeout(() => {
          activeChildren -= 1;
          res.end(content(answer));
        }, 100);
        return;
      }
      parentCalls += 1;
      parentToolChoices.push(payload.tool_choice);
      const hasToolResults = payload.messages.some((message) => message.role === 'tool');
      res.end(hasToolResults ? content('Super 汇总完成') : delegations());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  db.exec('CREATE TABLE IF NOT EXISTS platform_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at TEXT NOT NULL,updated_by TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS agent_user_memories(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,content TEXT NOT NULL,kind TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)');
  db.prepare('INSERT OR REPLACE INTO platform_settings(key,value,updated_at) VALUES (?,?,?)').run('ai_custom_endpoints', JSON.stringify([{
    id: 'custom-test', label: 'Mock', baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: '', model: 'mock', format: 'vllm',
  }]), new Date().toISOString());

  const events: AgentSseEvent[] = [];
  try {
    await runAgentStream({
      userId: 'test-user', ctx: {}, question: '帮我规划 AI 入门', model: 'custom-test', history: [],
      agentId: 'super', write: (event) => events.push(event), isAborted: () => false,
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  assert.equal(maxActiveChildren, 2);
  assert.deepEqual(childAnswers.sort(), ['科研结果', '课程结果']);
  assert.equal(parentCalls, parentToolChoices.length);
  assert.equal(parentToolChoices[0], 'required');
  assert.ok(parentToolChoices.includes('auto'));
  assert.equal(parentToolChoices.at(-1), 'auto');
  const delegateCalls = events.filter((event) => event.type === 'tool_call' && event.name === 'delegate_agent');
  const firstDelegateResult = events.findIndex((event) => event.type === 'tool_result' && event.name === 'delegate_agent');
  assert.equal(delegateCalls.length, 2);
  assert.ok(events.findIndex((event) => event === delegateCalls[1]) < firstDelegateResult);
  const finalText = events.filter((event) => event.type === 'delta').map((event) => event.content).join('');
  assert.equal(finalText, 'Super 汇总完成');
  assert.ok(events.some((event) => event.type === 'done'));
  assert.ok(events.some((event) => event.type === 'meta' && event.agentId === 'super'));
});

test('nested agents receive read-only tools and cannot delegate in a cycle', async () => {
  const toolSets: string[][] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const payload = JSON.parse(body) as { tools?: Array<{ function: { name: string } }> };
      toolSets.push((payload.tools ?? []).map((tool) => tool.function.name));
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end(content('只读结果'));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  db.prepare('UPDATE platform_settings SET value=? WHERE key=?').run(JSON.stringify([{
    id: 'custom-test', label: 'Mock', baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: '', model: 'mock', format: 'vllm',
  }]), 'ai_custom_endpoints');
  try {
    await runAgentStream({ userId: 'test-user', ctx: {}, question: '跨领域查询', model: 'custom-test', history: [], agentId: 'super', delegationDepth: 1, write: () => {}, isAborted: () => false });
    await runAgentStream({ userId: 'test-user', ctx: {}, question: '课程查询', model: 'custom-test', history: [], agentId: 'courses', delegationDepth: 1, write: () => {}, isAborted: () => false });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  const writes = ['write_note', 'create_markdown_doc', 'create_doc', 'upsert_markdown_doc', 'append_to_doc', 'edit_doc', 'edit_page_config', 'remember_user'];
  assert.equal(toolSets.length, 2);
  assert.ok(toolSets.every((tools) => writes.every((name) => !tools.includes(name))));
  assert.ok(toolSets[0]!.includes('delegate_agent'));
  assert.ok(!toolSets[1]!.includes('delegate_agent'));
});


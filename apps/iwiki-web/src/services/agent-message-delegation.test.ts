import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAgentEvent } from './agent-message';
import type { RagMessage } from './ai-rag';

function message(): RagMessage {
  return {
    id: 'assistant-1', role: 'assistant', content: '', streaming: true,
    agentRun: {
      runId: 'run-1', cursor: 0, status: 'running', startedAt: Date.now(),
      request: { run_id: 'run-1', question: '查找科研与课程', agentId: 'super' },
    },
  };
}

test('delegate events create a visible running row and preserve its returned result', () => {
  let current = message();
  current = applyAgentEvent(current, { type: 'delta', content: '我会并行检索。', run_id: 'run-1', event_id: 1 });
  current = applyAgentEvent(current, {
    type: 'tool_call', id: 'call-research', name: 'delegate_agent', turn: 1,
    args: { agent: 'research', task: '查找 AI 导师' }, argsSummary: '科研与项目 Agent · 查找 AI 导师',
    run_id: 'run-1', event_id: 2,
  });
  assert.equal(current.agentSteps?.length, 2);
  assert.equal(current.agentSteps?.[0]?.name, '_narration');
  assert.equal(current.agentSteps?.[1]?.status, 'running');
  assert.equal(current.agentSteps?.[1]?.args?.agent, 'research');

  current = applyAgentEvent(current, {
    type: 'tool_result', id: 'call-research', name: 'delegate_agent', ok: true, ms: 120,
    summary: '科研与项目 Agent已返回', detail: '导师与方向结果', run_id: 'run-1', event_id: 3,
  });
  assert.equal(current.agentSteps?.[1]?.status, 'ok');
  assert.equal(current.agentSteps?.[1]?.summary, '科研与项目 Agent已返回');
  assert.equal(current.agentSteps?.[1]?.detail, '导师与方向结果');

  current = applyAgentEvent(current, { type: 'done', kbCitations: [], webCitations: [], notes: [], turns: 2, run_id: 'run-1', event_id: 4 });
  assert.equal(current.agentRun?.status, 'done');
  assert.equal(current.agentSteps?.[1]?.status, 'ok');
});

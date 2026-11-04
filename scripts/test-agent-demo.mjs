import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import ts from 'typescript';

const source = resolve(process.argv[2] || 'apps/iwiki-web/src/components/agent-workspace');
const temp = mkdtempSync(join(tmpdir(), 'iwiki-agent-test-'));
writeFileSync(join(temp, 'package.json'), '{"type":"module"}');
for (const file of ['types', 'catalog', 'agent-demo-runner']) {
  writeFileSync(join(temp, file + '.js'), ts.transpileModule(readFileSync(join(source, file + '.ts'), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText);
}
const { startDemo, makePlan } = await import('file://' + join(temp, 'agent-demo-runner.js'));
process.on('exit', () => rmSync(temp, { recursive: true, force: true }));
function clock() {
  let id = 0; let now = 0; const jobs = new Map();
  return {
    setTimeout(fn, delay) { const key = ++id; jobs.set(key, { fn, at: now + delay }); return key; },
    clearTimeout(key) { jobs.delete(key); },
    next() { const next = [...jobs].sort((a, b) => a[1].at - b[1].at)[0]; if (!next) return false; now = next[1].at; jobs.delete(next[0]); next[1].fn(); return true; },
    flush() { let guard = 0; while (this.next()) assert.ok(++guard < 10000); },
    size() { return jobs.size; },
  };
}
function run(query, options = {}) {
  const timer = clock(); const events = [];
  const runner = startDemo(query, e => events.push(e), { mode: 'multi', clock: timer, ...options });
  return { timer, events, runner };
}
const dispatched = events => events.filter(e => e.type === 'task.dispatched').map(e => e.agent);
test('AI 入门只调度科研、课程、成长三个领域', () => {
  const r = run('我是大一的，想尝试 AI 科研项目，也想参加比赛'); r.timer.flush();
  assert.deepEqual(new Set(dispatched(r.events)), new Set(['research', 'courses', 'growth']));
  assert.equal(r.events.at(-1).type, 'run.completed');
  assert.ok(r.events.filter(e => e.type === 'answer.delta').length > 3);
});
test('真题检索只使用课程 Agent', () => {
  const r = run('帮我找数据结构的历年真题'); r.timer.flush();
  assert.deepEqual(dispatched(r.events), ['courses']);
});
test('反诈比赛先检索竞赛，再跨域查通知', () => {
  const r = run('反诈情景剧比赛什么时候举办？'); r.timer.flush();
  assert.deepEqual(dispatched(r.events), ['research', 'growth']);
  const missed = r.events.findIndex(e => e.type === 'agent.empty');
  assert.ok(missed > 0 && missed < r.events.findIndex(e => e.type === 'task.dispatched' && e.agent === 'growth'));
});
test('单 Agent 不暗中跨领域调度，越界给出切换提示', () => {
  assert.deepEqual(makePlan('帮我找历年真题', 'single', 'organization').agents, []);
  const r = run('帮我找历年真题', { mode: 'single', agent: 'organization' }); r.timer.flush();
  assert.deepEqual(dispatched(r.events), []);
  assert.match(r.events.filter(e => e.type === 'answer.delta').map(e => e.text).join(''), /多 Agent/);
});
test('四个单 Agent 均只调度自己', () => {
  for (const [agent, query] of [['courses','课程 PPT'], ['research','导师方向'], ['growth','保研经验'], ['organization','活动策划']]) {
    const r = run(query, { mode: 'single', agent }); r.timer.flush(); assert.deepEqual(dispatched(r.events), [agent]);
  }
});
test('取消会清理所有事件且不能继续流式输出', () => {
  const r = run('AI 科研项目'); r.timer.next(); r.runner.cancel(); const count = r.events.length;
  assert.equal(r.timer.size(), 0); r.timer.flush(); assert.equal(r.events.length, count);
  assert.equal(r.events.at(-1).type, 'run.cancelled');
});
test('失败状态与重试结果确定且不会伪造成功资料', () => {
  const r = run('历年真题', { failAgent: 'courses' }); r.timer.flush();
  assert.ok(r.events.some(e => e.type === 'agent.failed'));
  assert.ok(!r.events.some(e => e.type === 'agent.completed' && e.agent === 'courses'));
  assert.deepEqual(r.events.find(e => e.type === 'synthesis.started').results, []);
  const retry = run('历年真题'); retry.timer.flush(); assert.ok(retry.events.some(e => e.type === 'agent.completed'));
});

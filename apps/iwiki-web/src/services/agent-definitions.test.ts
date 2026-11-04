import test from 'node:test';
import assert from 'node:assert/strict';
import { agentForRoute, DEFAULT_AGENTS, agentDefinition } from './agent-definitions';

test('route selects the matching domain agent', () => {
  assert.equal(agentForRoute('/home'), 'super');
  assert.equal(agentForRoute('/ai'), 'super');
  assert.equal(agentForRoute('/party/members/u1'), 'party');
  assert.equal(agentForRoute('/flows/activities/a1'), 'flows');
  assert.equal(agentForRoute('/growth/career'), 'growth');
  assert.equal(agentForRoute('/bluehub/library'), 'student-work');
  assert.equal(agentForRoute('/research', '#/teachers'), 'research');
  assert.equal(agentForRoute('/research', '#/teams'), 'competition');
  assert.equal(agentForRoute('/research', '#/competitions?x=1'), 'competition');
  assert.equal(agentForRoute('/space/s1', '', '课程教学资源库'), 'courses');
  assert.equal(agentForRoute('/space/s1', '', '学生成长经验库'), 'growth');
  assert.equal(agentForRoute('/space/s1', '', '普通空间'), 'super');
});

test('agent definitions include super and all seven domains', () => {
  assert.equal(DEFAULT_AGENTS.length, 8);
  assert.equal(agentDefinition('party').label, '党务 Agent');
  assert.equal(agentDefinition('missing' as never).id, 'super');
});

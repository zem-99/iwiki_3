import assert from 'node:assert/strict';
import test from 'node:test';
import { canShowEditAction, projectsDetailPath, projectsStatusLabel } from './projects-view-model';

test('all four detail resources have stable encoded routes', () => {
  assert.equal(projectsDetailPath('recruitment', 'recruitment/one'), '/research/recruitments/recruitment%2Fone');
  assert.equal(projectsDetailPath('project', 'project 1'), '/research/projects/project%201');
  assert.equal(projectsDetailPath('competition', 'comp-1'), '/research/competitions/comp-1');
  assert.equal(projectsDetailPath('activity', 'activity-1'), '/research/activities/activity-1');
});

test('status labels cover public and management states', () => {
  assert.equal(projectsStatusLabel('draft'), '草稿');
  assert.equal(projectsStatusLabel('published'), '报名中');
  assert.equal(projectsStatusLabel('ended'), '已结束');
  assert.equal(projectsStatusLabel('withdrawn'), '已撤回');
  assert.equal(projectsStatusLabel('planned'), '筹备中');
  assert.equal(projectsStatusLabel('open'), '招募中');
  assert.equal(projectsStatusLabel('unknown'), 'unknown');
});

test('edit controls require admin or an affirmative backend canEdit for scoped records', () => {
  assert.equal(canShowEditAction('competition', false), false);
  assert.equal(canShowEditAction('activity', false), false);
  assert.equal(canShowEditAction('project', false), false);
  assert.equal(canShowEditAction('recruitment', false, false), false);
  assert.equal(canShowEditAction('team-post', false, false), false);
  assert.equal(canShowEditAction('recruitment', false, true), true);
  assert.equal(canShowEditAction('team-post', false, true), true);
  assert.equal(canShowEditAction('competition', true), true);
});

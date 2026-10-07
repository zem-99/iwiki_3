import assert from 'node:assert/strict';
import test from 'node:test';
import { canShowEditAction, projectsDetailPath, projectsStatusLabel, projectsHubEntries, documentLink, teamSourceLabel, groupedCatalogAwards } from './projects-view-model';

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
  assert.equal(canShowEditAction('activity', false, true), true);
  assert.equal(canShowEditAction('project', false, true), true);
  assert.equal(canShowEditAction('recruitment', false, false), false);
  assert.equal(canShowEditAction('team-post', false, false), false);
  assert.equal(canShowEditAction('recruitment', false, true), true);
  assert.equal(canShowEditAction('team-post', false, true), true);
  assert.equal(canShowEditAction('competition', true), true);
});

test('Projects home exposes exactly four independent routes', () => {
  assert.deepEqual(projectsHubEntries.map((item) => item.title), ['竞赛列表', '竞赛 / 活动', '组队广场', '导师项目']);
  assert.deepEqual(projectsHubEntries.map((item) => item.path), ['/research/projects/catalog', '/research/projects/activities', '/research/projects/teams', '/research/projects/professor-projects']);
});

test('document links are safe when a project has no bound page', () => {
  assert.equal(documentLink('/space/s1/page/p1'), '/space/s1/page/p1');
  assert.equal(documentLink(null), null);
  assert.equal(documentLink(''), null);
  assert.equal(documentLink('/research/projects/1'), null);
});

test('team source labels stay explicit and grouped awards render once per group', () => {
  assert.equal(teamSourceLabel('CATALOG_COMPETITION'), '竞赛目录');
  assert.equal(teamSourceLabel('ACTIVITY_POST'), '竞赛 / 活动');
  const rows = groupedCatalogAwards({ awards: [{ award: '金奖' }, { award: '银奖' }] });
  assert.deepEqual(rows.map((row) => [row.first, row.rowSpan]), [[true, 2], [false, 2]]);
});

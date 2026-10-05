import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = await readFile(new URL('./ProfessorsView.vue', import.meta.url), 'utf8');

test('professor discovery exposes server-backed search, direction and opportunity filters', () => {
  assert.match(source, /type="search"/);
  assert.match(source, /watch\(searchInput/);
  assert.match(source, /setTimeout\(\(\) => \{ query\.value = value\.trim\(\); \}, 280\)/);
  assert.match(source, /v-for="direction in directions"/);
  assert.match(source, /v-model="onlyOpportunities"/);
  assert.match(source, /directionId: selectedDirection\.value \|\| undefined/);
  assert.match(source, /hasActiveOpportunity: onlyOpportunities\.value \|\| undefined/);
});

test('card and name open the resolver-provided document and no professor detail route is introduced', () => {
  assert.match(source, /function openDocument\(professor: ProfessorCardDto\)/);
  assert.match(source, /if \(target\.clickable && target\.href\) void router\.push\(target\.href\)/);
  assert.match(source, /@click="openDocument\(professor\)"/);
  assert.match(source, /@click\.stop="openDocument\(professor\)"/);
  assert.doesNotMatch(source, /\/research\/professors\/\$\{|name:\s*['"]ProfessorDetail/);
});

test('independent controls stop card navigation and absent documents have safe status/admin handling', () => {
  assert.match(source, /@click\.stop="copyContact\(\$event, professor\)"/);
  assert.match(source, /@click\.stop\s*>/);
  assert.match(source, /@click\.stop\s*$/m);
  assert.match(source, /if \(!isAdmin\.value \|\| creatingId\.value\) return/);
  assert.match(source, /professor\.document\.state === 'missing'/);
  assert.match(source, /导师资料暂未完善/);
  assert.match(source, /请先在 iwiki 回收站恢复原文档/);
});

test('layout keeps desktop three-column and mobile single-column cards with horizontal direction filters', () => {
  assert.match(source, /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(source, /overflow-x: auto/);
  assert.match(source, /@media \(max-width: 720px\)[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/);
});

test('professor management panel is capability-gated and uses real admin APIs without hardcoded identity', () => {
  assert.match(source, /capabilities\.canManageProfessors/);
  assert.match(source, /v-if="adminReady && canManageProfessors"/);
  assert.match(source, /researchSpaceApi\.createProfessor\(/);
  assert.match(source, /researchSpaceApi\.updateProfessor\(/);
  assert.match(source, /researchSpaceApi\.replaceProfessorDirections\(/);
  assert.match(source, /researchSpaceApi\.setProfessorUserBinding\(/);
  assert.match(source, /researchSpaceApi\.searchProfessorBindingUsers\(/);
  assert.match(source, /researchSpaceApi\.bindProfessorDocument\(/);
  assert.match(source, /researchSpaceApi\.initializeProfessorManualBody\(/);
  // No hardcoded real user identity may appear in the view source.
  assert.doesNotMatch(source, /userId:\s*['"][^'"]+['"]/);
});

test('admin form covers structured professor fields, bindings and status lifecycle', () => {
  for (const field of ['adminForm.name', 'adminForm.title', 'adminForm.organization', 'adminForm.avatarUrl', 'adminForm.profileSummary', 'adminForm.homepageUrl', 'adminForm.contactSummary', 'adminForm.sortOrder', 'adminForm.userId', 'adminForm.documentId']) {
    assert.ok(source.includes(field), field);
  }
  assert.match(source, /<option value="active">/);
  assert.match(source, /<option value="inactive">/);
  assert.match(source, /isPrimary: directionId === form\.primaryDirectionId/);
  assert.match(source, /userId: form\.userId\.trim\(\) \|\| null/);
  assert.match(source, /<details v-if="isAdmin" class="professor-admin__manual">/);
});

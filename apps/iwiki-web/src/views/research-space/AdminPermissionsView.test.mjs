import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = await readFile(new URL('./AdminPermissionsView.vue', import.meta.url), 'utf8');
const apiSource = await readFile(new URL('../../services/research-space-api.ts', import.meta.url), 'utf8');

test('permission UI is capability-gated for research admins only', () => {
  assert.match(source, /capabilities\?\.isResearchAdmin/);
  assert.match(source, /kind="forbidden"/);
  assert.match(source, /只有科研管理员可以使用权限管理/);
});

test('permission UI searches real iWiki users and manages exactly the four frozen roles', () => {
  assert.match(source, /researchSpaceApi\.searchPermissionUsers\(/);
  assert.match(source, /researchSpaceApi\.grantResearchRole\(/);
  assert.match(source, /researchSpaceApi\.revokeResearchRole\(/);
  const roles = source.match(/key: '(research_admin|content_publisher|meeting_publisher|professor_manager)'/g) ?? [];
  assert.equal(new Set(roles).size, 4);
  // professor_editor stays a user<->professor binding concern, not a toggle here.
  assert.doesNotMatch(source, /professor_editor/);
});

test('every grant or revoke re-reads the authoritative backend state', () => {
  const toggle = source.slice(
    source.indexOf('async function toggleRole'),
    source.indexOf('onMounted('),
  );
  assert.match(toggle, /await loadUsers\(query\.value\.trim\(\)\)/);
});

test('no hardcoded user identity exists in the permission UI or its API client', () => {
  assert.doesNotMatch(source, /users\.id\s*=\s*['"]/);
  assert.doesNotMatch(apiSource, /permissions\/(?!\$\{|:userId|users)/);
});

test('api client exposes the C13R permission endpoints under /research-space', () => {
  assert.match(apiSource, /const BASE = ['"]\/research-space['"]/);
  assert.match(
    apiSource,
    /searchPermissionUsers\(q: string\)[\s\S]*?get<ResearchPermissionUserDto\[\]>\(['"]\/permissions\/users['"], \{ q \}\)/,
  );
  assert.match(
    apiSource,
    /grantResearchRole[\s\S]*?\/permissions\/\$\{encodeURIComponent\(userId\)\}\/\$\{encodeURIComponent\(role\)\}[\s\S]*?method: ['"]PUT['"]/,
  );
  assert.match(
    apiSource,
    /revokeResearchRole[\s\S]*?\/permissions\/\$\{encodeURIComponent\(userId\)\}\/\$\{encodeURIComponent\(role\)\}[\s\S]*?method: ['"]DELETE['"]/,
  );
});

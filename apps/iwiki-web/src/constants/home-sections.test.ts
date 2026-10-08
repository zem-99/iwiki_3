import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveHomeDestination } from './home-sections';

test('course entry uses the visible public root and never a private, personal or child space', () => {
  assert.equal(resolveHomeDestination('courses', [
    { id: 'private', name: '课程资料库', visibility: 'private', isRoot: true },
    { id: 'personal', name: '课程资料库', visibility: 'public', isPersonal: true },
    { id: 'child', name: '课程资料库', visibility: 'public', parentId: 'other' },
    { id: 'shared-root', name: '课程资料库', visibility: 'public', isRoot: true },
  ]), '/space/shared-root');
});

test('missing or ambiguous entries stay on the home page instead of picking a random library', () => {
  assert.equal(resolveHomeDestination('student-work', []), '/student-work');
  assert.equal(resolveHomeDestination('courses', [
    { id: 'one', name: '课程资料库', visibility: 'public' },
    { id: 'two', name: '课程教学资源库', visibility: 'public' },
  ]), null);
});

test('similar names and restricted roots are not treated as a shared section entry', () => {
  assert.equal(resolveHomeDestination('courses', [
    { id: 'copy', name: '课程资料库副本', visibility: 'public' },
    { id: 'restricted', name: '课程教学资源库', visibility: 'restricted' },
    { id: 'not-root', name: '课程资料库', visibility: 'public', isRoot: false },
  ]), null);
});

test('space IDs are encoded as a single route segment', () => {
  assert.equal(resolveHomeDestination('courses', [
    { id: 'course/shared', name: '课程资料库', visibility: 'public' },
  ]), '/space/course%2Fshared');
});

test('delivered research and growth pages open even without a configured wiki space', () => {
  assert.equal(resolveHomeDestination('research', []), '/research');
  assert.equal(resolveHomeDestination('growth', []), '/growth');
});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {isPublicPath} from './oauth-guard';

test('Heritage routes now require real iWiki login (no public demo bypass)',()=>{
  for(const path of ['/bluehub','/bluehub/atlas','/bluehub/library','/bluehub/people/u1','/iwiki/bluehub/library/rec-1']) assert.equal(isPublicPath(path),false,path);
});
test('Blue Hub prefix never makes real organization or admin routes public',()=>{
  for(const path of ['/bluehub-admin','/bluehubish','/admin','/student-work','/iwiki/admin','/iwiki/bluehubish']) assert.equal(isPublicPath(path),false,path);
  assert.equal(isPublicPath('/login'),true);
  assert.equal(isPublicPath('/join-org'),true);
  assert.equal(isPublicPath('/oauth/callback'),false);
});

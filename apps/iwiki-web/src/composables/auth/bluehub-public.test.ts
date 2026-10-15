import assert from 'node:assert/strict';
import {test} from 'node:test';
import {isPublicPath} from './oauth-guard';

test('Blue Hub standalone routes skip real-account bootstrap in both mounts',()=>{
  for(const path of ['/bluehub','/bluehub/atlas','/bluehub/people/lin/report','/iwiki/bluehub/library/doc-1']) assert.equal(isPublicPath(path),true,path);
});
test('Blue Hub prefix never makes real organization or admin routes public',()=>{
  for(const path of ['/bluehub-admin','/bluehubish','/admin','/student-work','/iwiki/admin','/iwiki/bluehubish']) assert.equal(isPublicPath(path),false,path);
  assert.equal(isPublicPath('/login'),true);
  assert.equal(isPublicPath('/oauth/callback'),true);
});

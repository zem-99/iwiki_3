import assert from 'node:assert/strict';
import { test } from 'node:test';
import { topicDiscussionForFrame } from './topic-discussion-bridge';

test('sandbox receives discussion content without account IDs, avatars or unexpected credential fields', () => {
 const row={id:'tpc-one',pageId:'research',hash:'#/teacher/wu',title:'导师',quote:'正文',content:'问题',parentId:null,anchorJson:'{"anchor":"paragraph"}',resolved:false,createdAt:'2026-10-07',updatedAt:'2026-10-07',commentType:'question',userId:'private-session-user-id',avatarUrl:'private-avatar',userName:'Private account name',token:'private-session-token'};
 for(const input of [{comments:[row]},{comment:row}]){
  const result=topicDiscussionForFrame(input);const serialized=JSON.stringify(result);
  assert.equal(serialized.includes('private-'),false);assert.equal(serialized.includes('Private account name'),false);
  const comment='comments' in result?result.comments[0]:result.comment;
  assert.equal(comment.userName,'Ch1pmunk');assert.equal(comment.content,'问题');assert.equal(comment.hash,'#/teacher/wu');assert.equal(comment.id,'tpc-one');
 }
});

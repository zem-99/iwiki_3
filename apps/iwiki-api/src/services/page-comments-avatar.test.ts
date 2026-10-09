import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-question-avatar-'));
process.env.IWIKI_DATA_DIR = dataDir;
const { db, initSchema } = await import('../db/init.js');
initSchema();
const { listComments, updateComment } = await import('./page-comments.js');
for (const [id, name, avatar] of [['import-owner','Private name','https://example.org/private.jpg'], ['ch1pmunk','Ch1pmunk','https://example.org/ch1pmunk.jpg'], ['other','Other reader','https://example.org/other.jpg']]) {
  db.prepare('INSERT INTO users(id,name,avatar_url) VALUES(?,?,?)').run(id,name,avatar);
}
db.prepare("INSERT INTO teams(id,name) VALUES ('avatar-team','Team')").run();
db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at) VALUES ('avatar-space','avatar-team','Space','public','2026-10-01')").run();
db.prepare("INSERT INTO pages(id,space_id,title,editor_id,updated_at) VALUES ('avatar-test-page','avatar-space','Page','import-owner','2026-10-01')").run();
for (const [id, user, type, parent] of [['qimp-imported','import-owner','question',null], ['native-question','ch1pmunk','question',null], ['other-question','other','question',null], ['qimp-comment','import-owner','comment',null], ['reply','ch1pmunk','comment','qimp-imported']]) {
  db.prepare('INSERT INTO page_comments(id,page_id,user_id,comment_type,parent_id,content,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(id,'avatar-test-page',user,type,parent,'Content','2026-10-01','2026-10-01');
}
after(() => { db.close(); rmSync(dataDir, { recursive: true, force: true }); });
test('listing and updating Ch1pmunk questions never return the personal avatar while other comments retain theirs', () => {
  const rows = listComments('avatar-test-page').items;
  for (const id of ['qimp-imported', 'native-question']) {
    const question = rows.find(row => row.id === id)!;
    assert.equal(question.userName, 'Ch1pmunk');
    assert.equal(question.avatarUrl, undefined);
    assert.equal(updateComment(id, 'Edited').avatarUrl, undefined);
  }
  assert.equal(rows.find(row => row.id === 'other-question')!.avatarUrl, 'https://example.org/other.jpg');
  assert.equal(rows.find(row => row.id === 'qimp-comment')!.avatarUrl, 'https://example.org/private.jpg');
  assert.equal(rows.find(row => row.id === 'reply')!.avatarUrl, 'https://example.org/ch1pmunk.jpg');
  assert.equal((db.prepare('SELECT avatar_url FROM users WHERE id=?').get('import-owner') as { avatar_url: string }).avatar_url, 'https://example.org/private.jpg');
});

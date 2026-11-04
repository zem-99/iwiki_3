import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { HeritageAccess } from './access.js';
import { HeritageDocuments } from './documents.js';
import { initHeritageSchema } from './schema.js';

function fixture() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('member','成员'),('outsider','外人');");
  initHeritageSchema(db);
  db.exec("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES ('member','member','student-union','union-3','member','2026-10-01'); INSERT INTO heritage_activities(id,organizationId,departmentId,title,content,date,createdBy) VALUES ('activity','student-union','union-3','活动','','2026-10-01','member');");
  const documents = new HeritageDocuments(new HeritageAccess(db, () => false));
  const create = (extra: Record<string, unknown> = {}) => documents.save('member', { membershipId:'member', activityId:'activity', title:'工作记录', content:'工作正文', reflection:'经验正文', visibility:'public', ...extra });
  return {db, documents, create};
}

test('reflection title and body persist independently across edits and history', () => {
  const {db, documents, create} = fixture();
  try {
    const record = create({reflectionTitle:'舞台应急经验'});
    assert.equal(record.reflectionTitle, '舞台应急经验');
    assert.equal(record.reflection, '经验正文');
    const edited = documents.save('member', {title:'工作记录修订',content:'工作正文修订',reflectionTitle:'新的经验标题',reflection:'修订的经验正文',visibility:'public',expectedVersion:1}, record.id);
    assert.equal(edited.reflectionTitle, '新的经验标题');
    assert.equal(edited.reflection, '修订的经验正文');
    const history = documents.history('member', record.id);
    assert.equal(history[0].reflectionTitle, '舞台应急经验');
    assert.equal(history[0].reflection, '经验正文');
    const legacyEdit = documents.save('member', {title:'再次修订工作',content:'正文',reflection:'仍保留复盘标题',visibility:'public',expectedVersion:2}, record.id);
    assert.equal(legacyEdit.reflectionTitle, '新的经验标题', 'old clients must not overwrite a separate reflection title');
  } finally { db.close(); }
});

test('reflection keyword search covers its title and content without exposing private records', () => {
  const {db, documents, create} = fixture();
  try {
    const publicRecord = create({reflectionTitle:'灯光协调', reflection:'应急替代设备'});
    create({reflectionTitle:'灯光私密',reflection:'应急私密',visibility:'private'});
    assert.deepEqual(documents.list('outsider',{search:'灯光'},true,true).map(r=>r.id),[publicRecord.id]);
    assert.deepEqual(documents.list('outsider',{search:'替代设备'},true,true).map(r=>r.id),[publicRecord.id]);
    assert.equal(documents.list('outsider',{search:'私密'},true,true).length,0);
  } finally { db.close(); }
});

test('ordinary library requires uploaded files before pagination while reflections remain file optional', () => {
  const {db, documents, create} = fixture();
  try {
    const uploaded = create();
    db.prepare("UPDATE heritage_records SET createdAt='2020-01-01' WHERE id=?").run(uploaded.id);
    db.prepare("INSERT INTO heritage_files(id,recordId,name,sizeBytes,createdAt) VALUES ('file',?,'方案.pdf',12,'2026-10-01')").run(uploaded.id);
    const textOnly = create({title:'只有文字'});
    const privateFile = create({visibility:'private'});
    db.prepare("INSERT INTO heritage_files(id,recordId,name,sizeBytes,createdAt) VALUES ('private-file',?,'私密.pdf',12,'2026-10-01')").run(privateFile.id);
    assert.deepEqual(documents.list('outsider',{limit:'1'},true).map(r=>r.id),[uploaded.id]);
    assert.equal(documents.list('outsider',{offset:'1',limit:'1'},true).length,0);
    assert.ok(documents.list('outsider',{},true,true).some(r=>r.id===textOnly.id));
    assert.equal(documents.list('member',{}).length,3, 'personal timelines still contain text-only records');
  } finally { db.close(); }
});

test('legacy records and historical snapshots receive a title fallback without changing reflection content', () => {
  const {db, documents, create} = fixture();
  try {
    const old = create({title:'旧工作标题',reflection:'旧复盘正文'});
    db.prepare("INSERT INTO heritage_record_history(id,recordId,editorId,editorName,editedAt,version,title,content,reflection,tags,visibility) VALUES ('history',?,'member','成员','2026-10-01',1,'旧版本标题','','旧版本复盘','[]','public')").run(old.id);
    for (const table of ['heritage_records','heritage_record_history']) {
      if ((db.prepare(`PRAGMA table_info(${table})`).all() as any[]).some(column=>column.name==='reflectionTitle')) db.exec(`ALTER TABLE ${table} DROP COLUMN reflectionTitle`);
    }
    initHeritageSchema(db);
    assert.equal(documents.detail('member', old.id).reflectionTitle,'旧工作标题');
    assert.equal(documents.detail('member', old.id).reflection,'旧复盘正文');
    assert.equal(documents.history('member', old.id)[0].reflectionTitle,'旧版本标题');
    initHeritageSchema(db);
    assert.equal(documents.detail('member', old.id).reflectionTitle,'旧工作标题');
  } finally { db.close(); }
});

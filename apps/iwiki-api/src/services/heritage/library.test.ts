import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { HeritageAccess } from './access.js';
import { HeritageArchive } from './archive.js';
import { initHeritageSchema } from './schema.js';

test('library includes each source document once, without requiring bound accounts or widening document access', () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('admin','管理员'),('teacher','教师'),('member','成员'),('linked','已绑定'),('outsider','外人');");
  initHeritageSchema(db);
  db.prepare('INSERT INTO heritage_teachers VALUES (?,?)').run('teacher','admin');
  db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES ('m','member','student-union','union-3','member','2026-10-01')").run();
  const archive = new HeritageArchive(new HeritageAccess(db, id => id === 'admin'));
  const person = {id:'p1',name:'张同学',organizationId:'student-union',departmentId:'union-3',contextLabel:'文体部'};
  const source = {file:'晚会.docx',sha256:'a'.repeat(64),locator:'人员分工'};
  archive.importBatch('admin',{batchId:'library',people:[person,{...person,id:'p2',name:'李同学'}],entries:['p1','p2'].map((personId,i) => ({id:`e${i}`,personId,title:'筹备晚会',date:null,dateLabel:'2026年',evidenceKind:'planned',content:'负责筹备',sources:[source]}))});
  archive.importDocuments('admin',{batchId:'library',documents:[
    {organizationId:'student-union',departmentId:'union-3',title:'晚会策划',content:'舞台灯光检查',fileKind:'docx',fileName:'晚会.docx',sha256:source.sha256,sizeBytes:12,note:''},
    {organizationId:'turing',departmentId:null,title:'竞赛方案',content:'技术分工',fileKind:'pdf',fileName:'方案.pdf',sha256:'b'.repeat(64),sizeBytes:12,note:''},
  ]});
  try {
    assert.equal(typeof archive.libraryDocuments, 'function', 'source documents need a library query');
    const all = archive.libraryDocuments('teacher',{});
    assert.equal(all.length,2);
    const doc = archive.libraryDocuments('member',{})[0];
    assert.equal(doc.title,'晚会策划');
    assert.equal(doc.citedEntries,2);
    assert.equal(archive.libraryDocuments('member',{}).length,1);
    assert.equal('content' in doc,false);
    assert.equal(archive.libraryDocuments('outsider',{}).length,0);
    assert.equal(archive.libraryDocuments('member',{organizationId:'turing'}).length,0);
    assert.equal(archive.libraryDocuments('admin',{}).length,2);
    assert.equal(archive.libraryDocuments('teacher',{organizationId:'student-union',departmentId:'union-3',search:'灯光',tag:'策划案'}).length,1);
    assert.equal(archive.libraryDocuments('teacher',{search:'不存在'}).length,0);
    assert.equal(archive.libraryDocuments('teacher',{tag:'招新'}).length,0);
    assert.equal(archive.libraryDocuments('teacher',{departmentId:'turing-tech'}).length,0);
    assert.equal(archive.libraryDocuments('teacher',{limit:'1',offset:'1'}).length,1);
    assert.throws(() => archive.libraryDocuments('teacher',{userId:'member'}),/无效字段/);
    assert.throws(() => archive.libraryDocuments('teacher',{limit:'0'}),/分页/);
    // Reviewed historical link fixture; public third-party binding was removed for privacy.
    db.prepare("UPDATE heritage_archived_people SET linkedUserId='linked' WHERE id='p1'").run();
    assert.equal(archive.libraryDocuments('linked',{}).length,0);
    assert.throws(() => archive.documentDetail('linked',doc.id),/加入组织/);
    db.prepare("UPDATE heritage_memberships SET endedAt='2026-10-20' WHERE id='m'").run();
    assert.equal(archive.libraryDocuments('member',{}).length,0);
    assert.throws(() => archive.documentDetail('member',doc.id),/加入组织/);
    assert.equal((db.prepare('SELECT count(*) n FROM heritage_archive_documents').get() as any).n,2);
    assert.equal((db.prepare('SELECT count(*) n FROM heritage_records').get() as any).n,0);
  } finally { db.close(); }
});

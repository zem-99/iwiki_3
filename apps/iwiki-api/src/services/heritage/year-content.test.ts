import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initHeritageSchema } from './schema.js';
import { HeritageAccess } from './access.js';
import { HeritageStructure } from './structure.js';
import { HeritageArchive } from './archive.js';
import { HeritageDocuments } from './documents.js';
import { currentAcademicYear } from './year-structures.js';
const current=currentAcademicYear(),past=current-1;
function fixture() {
  const db=new Database(':memory:');db.pragma('foreign_keys=ON');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT);INSERT INTO users VALUES ('chief','负责人'),('outsider','外人'),('member','部门成员')");
  initHeritageSchema(db);
  db.exec("INSERT INTO heritage_departments(id,organizationId,parentId,name) VALUES ('a','blue-hub',NULL,'A'),('b','blue-hub',NULL,'B'),('x','blue-hub','a','X'); INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES ('chief','chief','blue-hub',NULL,'organization_leader','2024-09-01'),('member','member','blue-hub','a','member','2024-09-01')");
  const access=new HeritageAccess(db),s=new HeritageStructure(access),a=new HeritageArchive(access),d=new HeritageDocuments(access);
  access.structures.read('blue-hub',past);access.structures.read('blue-hub',current);
  s.save('chief',{parentId:'b',expectedVersion:1,academicYear:current},'x');
  return {db,access,s,a,d};
}
function addSources(f:ReturnType<typeof fixture>,year:number) {
  f.db.prepare("INSERT INTO heritage_activities(id,organizationId,departmentId,title,content,date,createdBy) VALUES (?,'blue-hub','x',?,'',?,'chief')").run(`activity-${year}`,`活动${year}`,`${year}-10-01`);
  f.db.prepare("INSERT INTO heritage_archive_documents(id,organizationId,departmentId,title,content,fileKind,fileName,sha256,sizeBytes,createdBy,createdAt,sourceAcademicYear) VALUES (?,'blue-hub','x',?,'','txt','原件.txt',?,1,'chief','2026-10-23',?)").run(`doc-${year}`,`文稿${year}`,`${year}`.padStart(64,'a'),year);
  const person=f.a.savePerson('chief',{organizationId:'blue-hub',departmentId:'x',name:`往届${year}`,termLabel:`${year}—${year+1}学年`}) as any;
  const source={file:`来源${year}.docx`,sha256:`${year}`.padStart(64,'b'),locator:'分工'};
  const duplicate={file:'原件.txt',sha256:`${year}`.padStart(64,'a'),locator:'原件出处'};
  f.db.prepare("INSERT INTO heritage_archived_entries(id,personId,title,date,dateLabel,evidenceKind,content,sources,importedBy,batchId,createdAt) VALUES (?,?,? ,?,'','planned','原文',?,'chief','fixture','2026-10-23')").run(`entry-${year}`,person.id,`旧活动${year}`,`${year}-10-02`,JSON.stringify([source,duplicate]));
}
test('activity overview uses the selected year tree for activities, materialized documents and source footprints',()=>{
  const f=fixture();try {
    addSources(f,past);addSources(f,current);
    const historical=f.d.activityOverview('chief',{organizationId:'blue-hub',departmentId:'a',academicYear:String(past)});
    assert.deepEqual(historical.map(r=>r.title).sort(),[`活动${past}`,`文稿${past}`,`来源${past}`].sort());
    assert.equal(historical.filter(r=>r.archiveDocId).length,1,'materialized source and raw source are deduplicated');
    assert.equal(f.d.activityOverview('chief',{organizationId:'blue-hub',departmentId:'b',academicYear:String(past)}).length,0);
    assert.deepEqual(f.d.activityOverview('chief',{organizationId:'blue-hub',departmentId:'b',academicYear:String(current)}).map(r=>r.title).sort(),[`活动${current}`,`文稿${current}`,`来源${current}`].sort());
    assert.equal(f.d.activityOverview('chief',{organizationId:'blue-hub',departmentId:'a',academicYear:String(current)}).length,0);
    assert.equal(f.d.activityOverview('outsider',{organizationId:'blue-hub',departmentId:'a',academicYear:String(past)}).length,0,'historical structure never grants access');
    assert.equal(f.d.activityOverview('member',{organizationId:'blue-hub',departmentId:'a',academicYear:String(past)}).some(r=>'archivePersonId' in r && r.archivePersonId),false,'raw source footprints retain timeline permission');
    const page=f.d.activityOverview('chief',{organizationId:'blue-hub',departmentId:'a',academicYear:String(past),limit:'1',offset:'1'});
    assert.deepEqual(page,[historical[1]],'pagination is applied after scope, source deduplication and date ordering');
  } finally {f.db.close();}
});
test('library department filters use the current snapshot after a department moves between parents',()=>{
  const f=fixture();try {
    addSources(f,current);
    const old=f.s.save('chief',{organizationId:'blue-hub',parentId:'a',name:'历史子部门',academicYear:past}) as any;
    f.db.prepare("INSERT INTO heritage_archive_documents(id,organizationId,departmentId,title,content,fileKind,fileName,sha256,sizeBytes,createdBy,createdAt,sourceAcademicYear) VALUES ('legacy-doc','blue-hub',?,'历史节点原件','','txt','old.txt',?,1,'chief','2026-10-23',?)").run(old.id,'c'.repeat(64),current);
    assert.equal(f.a.libraryDocuments('chief',{organizationId:'blue-hub',departmentId:'a'}).length,0);
    assert.equal(f.a.libraryDocuments('chief',{organizationId:'blue-hub',departmentId:'b'}).length,1);
  } finally {f.db.close();}
});
test('historical-only departments reject new activity placements',()=>{
  const f=fixture();try {
    const old=f.s.save('chief',{organizationId:'blue-hub',parentId:null,name:'历史部门',academicYear:past}) as any;
    assert.throws(()=>f.d.saveActivity('chief',{organizationId:'blue-hub',departmentId:old.id,title:'无效活动',content:'',date:`${current}-10-01`}),(e:any)=>e.status===400);
    assert.equal((f.db.prepare("SELECT count(*) n FROM heritage_activities").get() as any).n,0);
  } finally {f.db.close();}
});
test('historical-only departments reject roster placements while existing archive cohort edits remain available',()=>{
  const f=fixture();try {
    const old=f.s.save('chief',{organizationId:'blue-hub',parentId:null,name:'历史部门',academicYear:past}) as any;
    f.db.prepare("INSERT INTO heritage_archived_people(id,organizationId,departmentId,name,contextLabel,importedBy,batchId,createdAt) VALUES ('legacy','blue-hub',?,'旧同学','','chief','fixture','2026-10-23')").run(old.id);
    assert.throws(()=>f.a.savePerson('chief',{organizationId:'blue-hub',departmentId:old.id,name:'不应新增'}),(e:any)=>e.status===400);
    const currentPerson=f.a.savePerson('chief',{organizationId:'blue-hub',departmentId:'a',name:'当前同学'}) as any;
    assert.throws(()=>f.a.savePerson('chief',{departmentId:old.id,expectedVersion:1},currentPerson.id),(e:any)=>e.status===400);
    const filled=f.a.savePerson('chief',{admissionYear:2024,expectedVersion:1},'legacy') as any;
    assert.equal(filled.admissionYear,2024);assert.equal(filled.departmentId,old.id);assert.equal(filled.version,2);
    assert.equal((f.db.prepare("SELECT count(*) n FROM heritage_activities").get() as any).n,0);
  } finally {f.db.close();}
});

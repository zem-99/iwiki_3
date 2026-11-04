import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { HeritageAccess } from './access.js';
import { HeritageArchive } from './archive.js';
import { HeritageDocuments } from './documents.js';
import { initHeritageSchema } from './schema.js';
function fixture(){
 const db=new Database(':memory:');db.pragma('foreign_keys = ON');db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('admin','管理员'),('teacher','教师'),('leader','负责人'),('peer','成员'),('outsider','外人');");initHeritageSchema(db);
 db.prepare('INSERT INTO heritage_teachers VALUES (?,?)').run('teacher','admin');
 for(const [user,dep,role] of [['leader',null,'organization_leader'],['peer','union-3','member']]) db.prepare('INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES (?,?,?,?,?,?)').run(user,user,'student-union',dep,role,'2026-10-01');
 const access=new HeritageAccess(db,id=>id==='admin'),archive=new HeritageArchive(access),documents=new HeritageDocuments(access);
 archive.importBatch('admin',{batchId:'time',people:[{id:'p1',name:'甲',organizationId:'student-union',departmentId:'union-3',contextLabel:'2024—2025学年'},{id:'p2',name:'乙',organizationId:'student-union',departmentId:'union-3',contextLabel:'成员'}],entries:['p1','p2'].map((personId,i)=>({id:`e${i}`,personId,title:'旧晚会',date:'2024-06-22',dateLabel:'2024年6月22日（策划日期）',evidenceKind:'planned',content:'计划分工',sources:[{file:'晚会.docx',sha256:'a'.repeat(64),locator:'分工'}]}))});
 archive.importDocuments('admin',{batchId:'time',documents:[['晚会策划','a','student-union','union-3'],['2023年迎新','b','student-union','union-3'],['无年代文件','c','student-union','union-3'],['外组织秘密','d','turing',null]].map(([title,sha,organizationId,departmentId])=>({organizationId,departmentId,title,content:'原文不动',fileKind:'docx',fileName:`${title}.docx`,sha256:sha!.repeat(64),sizeBytes:12,note:''}))});
 return {db,archive,documents};
}
test('library source chronology uses source entries and title; import date is never an event date',()=>{const {db,archive}=fixture();try{
 const docs=archive.libraryDocuments('peer',{});assert.equal(docs.find(d=>d.title==='晚会策划')?.sourceDate,'2024-06-22');assert.equal(docs.find(d=>d.title==='2023年迎新')?.sourceCalendarYear,2023);assert.equal(docs.find(d=>d.title==='2023年迎新')?.sourceAcademicYear,null);assert.equal(docs.find(d=>d.title==='无年代文件')?.sourceTimePrecision,'unknown');
 }finally{db.close();}});
test('overview merges real and historical activities once by source SHA and respects document permissions and branches',()=>{const {db,documents}=fixture();try{
 documents.saveActivity('leader',{organizationId:'student-union',departmentId:'union-3',title:'新活动',content:'内容',date:'2026-10-01'});
 assert.equal(typeof (documents as any).activityOverview,'function');const rows=(documents as any).activityOverview('peer',{organizationId:'student-union'});assert.equal(rows.length,4);assert.equal(rows.filter((r:any)=>r.title==='晚会策划').length,1);assert.equal(rows[0].sourceType,'activity');const old=rows.find((r:any)=>r.title==='晚会策划');assert.equal(old.activityId,null);assert.ok(old.archiveDocId);assert.equal(old.date,'2024-06-22');assert.ok(!JSON.stringify(rows).includes('linkedUser'));
 assert.equal((documents as any).activityOverview('outsider',{}).length,0);assert.equal((documents as any).activityOverview('peer',{departmentId:'union-1'}).length,0);assert.equal((documents as any).activityOverview('peer',{academicYear:'2023'}).length,1);
 db.prepare("UPDATE heritage_memberships SET endedAt='2026-10-21' WHERE userId='peer'").run();assert.equal((documents as any).activityOverview('peer',{}).length,0);
 }finally{db.close();}});
test('responsible leaders can correct date or academic year with versioning, audit history, and original unchanged',()=>{const {db,archive}=fixture();try{
 const doc=archive.libraryDocuments('peer',{}).find(d=>d.title==='晚会策划')!;assert.equal(typeof (archive as any).correctDocumentTime,'function');assert.throws(()=>(archive as any).correctDocumentTime('peer',doc.id,{sourceDate:'2023-09-01',sourceAcademicYear:null,expectedVersion:1}),/负责人/);
 assert.throws(()=>(archive as any).correctDocumentTime('leader',doc.id,{sourceDate:'2023-02-30',sourceAcademicYear:null,expectedVersion:1}),/日期/);
 assert.throws(()=>(archive as any).correctDocumentTime('leader',doc.id,{sourceDate:'2023-09-01',sourceAcademicYear:2023,expectedVersion:1}),/日期.*学年|学年.*日期/);
 const result=(archive as any).correctDocumentTime('leader',doc.id,{sourceDate:null,sourceAcademicYear:2022,expectedVersion:1});assert.equal(result.sourceAcademicYear,2022);assert.equal(result.sourceDate,null);assert.equal(result.content,'原文不动');assert.equal(result.sha256,doc.sha256);assert.equal(result.version,2);assert.equal((db.prepare('SELECT count(*) n FROM heritage_document_time_history').get() as any).n,1);assert.throws(()=>(archive as any).correctDocumentTime('leader',doc.id,{sourceDate:null,sourceAcademicYear:2021,expectedVersion:1}),/更新/);
 }finally{db.close();}});

test('work source dates use the activity date after later edits, and ended appointments lose deletion',()=>{const {db,documents}=fixture();try{
 const activity=documents.saveActivity('leader',{organizationId:'student-union',departmentId:'union-3',title:'2023旧活动',content:'活动原文',date:'2023-08-31'});
 const record=documents.save('peer',{membershipId:'peer',activityId:activity.id,title:'后补工作记录',content:'原始贡献',reflection:'',visibility:'public',tags:[]});
 db.prepare("UPDATE heritage_records SET createdAt='2026-10-21',updatedAt='2026-10-21' WHERE id=?").run(record.id);
 assert.equal(documents.detail('peer',record.id).sourceDate,'2023-08-31');assert.equal(documents.detail('peer',record.id).sourceAcademicYear,2022);assert.equal(documents.detail('peer',record.id).canDelete,true);
 db.prepare("UPDATE heritage_memberships SET endedAt='2026-10-21' WHERE userId='peer'").run();
 assert.equal(documents.detail('peer',record.id).content,'原始贡献');assert.equal(documents.detail('peer',record.id).canDelete,false);
 }finally{db.close();}});
test('overview retains unregistered source files once by SHA and links to an authorized original footprint',()=>{const {db,archive,documents}=fixture();try{
 const source={file:'未登记的2024年晚会.docx',sha256:'e'.repeat(64),locator:'分工'};
 archive.importBatch('admin',{batchId:'missing-doc',people:[],entries:['p1','p2'].map((personId,i)=>({id:`unregistered-${i}`,personId,title:'参与晚会筹备',date:null,dateLabel:'2024年',evidenceKind:'planned',content:'原始工作分工',sources:[source]}))});
 const rows=documents.activityOverview('teacher',{organizationId:'student-union'});const item=rows.find((r:any)=>r.id===`archive:${source.sha256}`) as any;
 assert.ok(item,'a historical source must remain visible before document materialization');assert.equal(item.sourceType,'archive');assert.equal(item.archiveDocId,null);assert.ok(['p1','p2'].includes(item.archivePersonId));assert.ok(item.archiveEntryId.startsWith('unregistered-'));assert.equal(rows.filter((r:any)=>r.id===item.id).length,1);
 assert.equal(documents.activityOverview('peer',{organizationId:'student-union'}).some((r:any)=>r.id===item.id),false,'full original footprints keep their existing access checks');
 assert.equal((db.prepare('SELECT count(*) n FROM heritage_archive_documents').get() as any).n,4);assert.equal((db.prepare('SELECT count(*) n FROM heritage_activities').get() as any).n,0);
 }finally{db.close();}});

test('overview resolves legacy source file names and explicit document ids within the visible organization before deduplication', () => {
 const {db,archive,documents}=fixture();
 try {
  const docs=archive.libraryDocuments('teacher',{organizationId:'student-union'});
  const target=docs.find(doc=>doc.title==='2023年迎新')!;
  const byId=docs.find(doc=>doc.title==='无年代文件')!;
  const sources=[{file:'历史目录/2023年迎新.docx',sha256:'e'.repeat(64),locator:'第1节'},{file:'旧名称.docx',sha256:'f'.repeat(64),locator:'第2节',documentId:byId.id}];
  db.prepare("INSERT INTO heritage_archived_entries(id,personId,title,date,dateLabel,evidenceKind,content,sources,importedBy,batchId,createdAt) VALUES ('legacy-source','p1','历史活动',NULL,'2023年','planned','原始工作',?,'admin','legacy','2026-10-01')").run(JSON.stringify(sources));
  const rows=documents.activityOverview('teacher',{organizationId:'student-union'}) as any[];
  assert.equal(rows.length,3,'a matched source must not add an orphan person-link item beside its document');
  assert.equal(rows.filter(row=>row.archiveDocId===target.id).length,1);
  assert.equal(rows.filter(row=>row.archiveDocId===byId.id).length,1);
  assert.equal(rows.some(row=>row.archiveEntryId==='legacy-source'),false);
  db.prepare("UPDATE heritage_archived_entries SET sources=? WHERE id='legacy-source'").run(JSON.stringify([{file:'外组织秘密.docx',sha256:'e'.repeat(64),locator:'第1节'}]));
  const fallback=(documents.activityOverview('teacher',{organizationId:'student-union'}) as any[]).find(row=>row.archiveEntryId==='legacy-source');
  assert.ok(fallback,'a same-name document in another organization cannot replace the authorized historical entry');
  assert.equal(fallback.archiveDocId,null);
  assert.equal(fallback.archivePersonId,'p1');
 } finally {db.close();}
});

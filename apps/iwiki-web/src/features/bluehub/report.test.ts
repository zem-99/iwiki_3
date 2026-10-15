import test from 'node:test';
import assert from 'node:assert/strict';
import type { Experience, Member, HeritageDocument } from './types';
const member: Member = { id:'lin', name:'吴欢倩', departmentId:'brand', title:'宣传部副部长', college:'设计学院', campus:'南校园', joined:'2027-09-01', bio:'', quote:'', avatarColor:'#2864df', projectIds:[], fictional:true, years:[2028], history:[] };
const record = (id:string, date:string, visibility:Experience['visibility']='public', memberId='lin'): Experience => ({id, memberId, date, visibility, title:`工作${id}`, kind:'项目实践', role:'统筹', content:`独立内容${id}`, result:`实际成果${id}`, reflection:`反思${id}`, documentIds:id==='a'?['proof']:[]});
const records = [record('a','2028-09-01'),record('b','2028-10-15','teacher'),record('secret','2028-10-10','private'),record('old','2028-01-01'),record('other','2028-10-01','public','other')];
const options = { memberId:'lin', from:'2028-09-01', to:'2028-10-15', selectedIds:['a','b','secret','old','other'], role:'student' as const, currentMemberId:'lin' };
test('selection scopes actual dates, member and IDs and excludes private by default', async()=>{
 const {selectReportExperiences}=await import('./report');
 assert.deepEqual(selectReportExperiences(records,options).map(x=>x.id),['a','b']);
 assert.deepEqual(selectReportExperiences(records,{...options,selectedIds:['b']}).map(x=>x.id),['b']);
 assert.deepEqual(selectReportExperiences(records,{...options,selectedIds:[]}),[]);
});
test('explicit private opt-in works only for owner and role switch removes private/teacher records',async()=>{
 const {selectReportExperiences}=await import('./report');
 assert.deepEqual(selectReportExperiences(records,{...options,includePrivate:true}).map(x=>x.id),['a','secret','b']);
 assert.deepEqual(selectReportExperiences(records,{...options,role:'teacher',includePrivate:true}).map(x=>x.id),['a','b']);
 assert.deepEqual(selectReportExperiences(records,{...options,role:'visitor',includePrivate:true}).map(x=>x.id),['a']);
 assert.throws(()=>selectReportExperiences(records,{...options,from:'2028-11-01'}),/日期/);
});
test('generated seven-section report uses selected content, role, plan, linked documents and no unselected claims',async()=>{
 const {generateReport}=await import('./report');
 const doc: HeritageDocument={id:'proof',title:'品牌手册 & 初稿',categoryId:'c',format:'PDF',summary:'实际品牌资料',authorId:'lin',date:'2028-09-01',tags:[],content:[],shared:true,accent:'#2864df'};
 const output=generateReport(member,records,[doc],{...options,selectedIds:['a'],position:'项目负责人',plan:'下一阶段组织两次复盘。'});
 assert.equal((output.match(/^## /gm)||[]).length,7);
 for(const text of ['吴欢倩','2028-09-01','2028-10-15','项目负责人','独立内容a','实际成果a','反思a','品牌手册 & 初稿','下一阶段组织两次复盘。']) assert.ok(output.includes(text),text);
 assert.ok(!output.includes('独立内容b'));assert.ok(!output.includes('secret'));assert.ok(!output.includes('92'));
 assert.throws(()=>generateReport({...member,fictional:false},records,[],options),/参考名单/);
 assert.throws(()=>generateReport(member,records,[],{...options,selectedIds:[]}),/至少/);
});
test('invalid calendar dates cannot silently generate a misleading report period',async()=>{
 const {selectReportExperiences}=await import('./report');
 assert.throws(()=>selectReportExperiences(records,{...options,from:'2028-02-30'}),/日期/);
 assert.throws(()=>selectReportExperiences(records,{...options,to:'2028-15-20'}),/日期/);
});
test('teacher report includes evidence from an explicitly teacher-visible experience without exposing private evidence',async()=>{
 const {generateReport}=await import('./report');
 const teacherRecord={...record('b','2028-10-15','teacher'),documentIds:['teacher-proof']};
 const proof:HeritageDocument={id:'teacher-proof',title:'教师可见的复盘材料',categoryId:'c',format:'PDF',summary:'复盘',authorId:'lin',date:'2028-10-15',experienceId:'b',tags:[],content:[],shared:false,accent:'#2864df'};
 const output=generateReport(member,[...records.filter(x=>x.id!=='b'),teacherRecord],[proof],{...options,role:'teacher'});
 assert.ok(output.includes('教师可见的复盘材料'));
 assert.ok(!output.includes('独立内容secret'));
});

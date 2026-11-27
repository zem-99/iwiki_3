import test from 'node:test';import assert from 'node:assert/strict';
const module=await import('./schedule.js').catch(()=>null);
test('week grouping keeps legacy undated files separate and searches only the chosen teaching period',()=>{
 assert.ok(module,'课时分组必须实现');
 const resources=[{id:'a',year:2026,semester:'秋',week:1,title:'绪论',kind:'课件',originalName:'intro.pptx',note:''},{id:'b',year:2026,semester:'秋',week:null,title:'旧真题',kind:'真题',originalName:'exam.pdf',note:''},{id:'c',year:2025,semester:'秋',week:1,title:'旧绪论',kind:'课件',originalName:'old.pdf',note:''}];
 const groups=module.scheduleGroups(resources as any,[],2026,'秋','','');
 assert.equal(groups.find(g=>g.week===1)?.resources[0].id,'a');assert.equal(groups.find(g=>g.week===null)?.resources[0].id,'b');assert.ok(!groups.some(g=>g.resources.some(r=>r.id==='c')));
 assert.equal(module.scheduleGroups(resources as any,[],2026,'秋','PDF','')[0].resources[0].id,'b');
});
test('uploaded lesson dates are visible without a separately authored lesson record',()=>{
 const groups=module!.scheduleGroups([{id:'r',year:2026,semester:'秋',week:3,lessonDate:'2026-09-15',title:'课件',kind:'课件',originalName:'a.pdf',note:''}] as any,[],2026,'秋','','');
 assert.equal(groups.find(g=>g.week===3)?.lessonDate,'2026-09-15');
});

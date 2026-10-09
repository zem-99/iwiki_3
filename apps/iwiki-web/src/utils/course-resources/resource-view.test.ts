import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Resource } from '@/types/course-resources';
import { courseKindResources, courseOverviewGroups, courseSemesterGroups, parseCourseResourceKind } from './resource-view';
const item=(id:string,year:number,semester:Resource['semester']='秋',sequence=1,createdAt='2026-10-05',kind:Resource['kind']='课件')=>({id,courseId:'c',status:'active',year,semester,sequence,createdAt,kind} as Resource);

test('overview has three fixed types with four real previews and full counts, without term nesting',()=>{
 const resources=[...Array.from({length:6},(_,i)=>item('r'+i,2026,'秋',i+1)),item('exam',2025,'春',1,'2025-02-01','真题')];
 const groups=courseOverviewGroups(resources);
 assert.deepEqual(groups.map(g=>g.label),['课件','真题','其他']);
 assert.deepEqual(groups.map(g=>g.total),[6,1,0]);assert.equal(groups[0].resources.length,4);
 assert.equal(groups[0].resources[0],resources[0]);assert.equal('periods' in groups[0],false);
});
test('focused type exposes every real semester in calendar order and sorts without mutating source',()=>{
 const resources=[item('old',2024),item('second',2026,'秋',2,'2026-10-01'),item('first',2026,'秋',1,'2026-09-01'),item('spring',2026,'春'),item('other-term',2026,'其他'),item('exam',2025,'秋',1,'2025-01-01','真题')];
 const snapshot=JSON.stringify(resources);const groups=courseSemesterGroups(resources,'课件','default');
 assert.deepEqual(groups.map(g=>g.label),['2026 秋','2026 春','2026 其他','2024 秋']);assert.deepEqual(groups.map(g=>g.total),[2,1,1,1]);
 assert.deepEqual(groups[0].resources.map(r=>r.id),['first','second']);
 assert.deepEqual(courseSemesterGroups(resources,'课件','uploaded')[0].resources.map(r=>r.id),['second','first']);
 assert.equal(JSON.stringify(resources),snapshot);
 assert.deepEqual(courseSemesterGroups(resources.filter(r=>r.semester==='春'),'课件','default').map(g=>g.label),['2026 春']);
});
test('focus query accepts only known scalar types and ignores arrays or arbitrary parameters',()=>{
 assert.equal(parseCourseResourceKind('课件'),'课件');assert.equal(parseCourseResourceKind('其他'),'其他');
 assert.equal(parseCourseResourceKind('2026秋'),null);assert.equal(parseCourseResourceKind(['课件']),null);assert.equal(parseCourseResourceKind(undefined),null);
});
test('the view-more preview lists every file of a type in exactly the order and scope of the four cards',()=>{
 const removed=item('removed',2026);removed.status='removed';
 const resources=[...Array.from({length:6},(_,i)=>item('r'+i,2026,'秋',i+1)),item('exam',2025,'春',1,'2025-02-01','真题'),removed];
 const byKind=courseKindResources(resources);const groups=courseOverviewGroups(resources);const preview=groups.find(g=>g.kind==='课件')!;
 assert.deepEqual(byKind.get('课件')!.map(r=>r.id),['r0','r1','r2','r3','r4','r5']);
 assert.equal(byKind.get('课件')!.length,preview.total);
 assert.deepEqual(byKind.get('课件')!.slice(0,4).map(r=>r.id),preview.resources.map(r=>r.id));
 assert.deepEqual(byKind.get('真题')!.map(r=>r.id),['exam']);
 assert.deepEqual(byKind.get('其他'),[]);
 assert.equal(byKind.get('课件')!.some(r=>r.id==='removed'),false,'non-active files must not reach the preview');
});

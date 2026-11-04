import test from 'node:test';
import assert from 'node:assert/strict';
import {searchCoursePages} from './course-search';
test('header course search uses course aliases endpoint and the current grade, and links real documents',async()=>{
 const calls:unknown[]=[];
 const library={id:'lib',rootSpaceId:'root',gradeSpaceIds:{大一:'g1',大二:'g2'}};
 const course={id:'java',name:'Java程序设计',grade:'大二',indexPageId:'index'};
 const pages=await searchCoursePages({getCourseContext:async()=>({library}),searchCourseLibrary:async(...args:unknown[])=>{calls.push(args);return {courses:[course],resources:[{id:'r',courseId:'java',pageId:'rp',title:'PPT',note:'说明'}]};}} as any,'root','g2','程设');
 assert.deepEqual(calls,[['lib','程设','大二']]);
 assert.deepEqual(pages.map(p=>[p.id,p.spaceId,p.title]),[['index','g2','Java程序设计'],['rp','g2','PPT']]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {course,resource} from './test-fixtures.js';
const projection=await import('./projection.js').catch(()=>null);
test('index_is_native_markdown_safe_links_and_stable_group_sorting',()=>{
 assert.ok(projection,'T3 renderer implementation is required');
 const rows=[resource({id:'spring',pageId:'spring',year:2026,semester:'春',title:'Spring',sequence:1}),resource({id:'autumn-2',pageId:'autumn-2',title:'Autumn second',sequence:2}),resource({id:'autumn-1',pageId:'autumn-1',title:'Autumn first',sequence:1}),resource({id:'removed',status:'removed',title:'REMOVED'}),resource({id:'evil',pageId:'evil',title:'[x](javascript:alert(1)) <script>',kind:'其他',teacherId:null,sequence:null}),resource({id:'old',pageId:'old',kind:'其他',teacherId:null,sequence:null,title:'Older',createdAt:'2020-01-01'})];
 const context={documentPaths:Object.fromEntries(rows.map(r=>[r.pageId,`/space/real/page/${r.pageId}`]))};const text=projection.renderCourseIndex({...course,introduction:'<img src=x onerror=alert(1)>'},[{id:'t1',libraryId:'l1',name:'Teacher',pageId:'teacher'}],rows,context);
 assert.match(text,/^# 高等数学/m);assert.match(text,/^## 任教老师/m);assert.match(text,/^## 学习资料/m);for(const kind of ['课件','真题','其他'])assert.match(text,new RegExp('^### '+kind,'m'));assert.ok(text.indexOf('Autumn first')<text.indexOf('Autumn second'));assert.ok(text.indexOf('Autumn second')<text.indexOf('Spring'));assert.ok(text.indexOf('script')<text.indexOf('Older'));
 assert.match(text,/\/space\/real\/page\/autumn-1/);assert.match(text,/\/api\/course-resources\/resources\/autumn-1\/file/);assert.doesNotMatch(text,/<script>|<img|REMOVED/);assert.doesNotMatch(text,/\]\(javascript:/);assert.doesNotMatch(text,/\/page\/teacher/);const malicious=projection.renderCourseIndex(course,[],[resource()],{documentPaths:{resource1:'javascript:alert(1)'}});assert.doesNotMatch(malicious,/javascript:/);
});
test('three_argument_renderer_is_compatible_and_never_invents_space_ids',()=>{assert.ok(projection,'T3 renderer implementation is required');const text=projection.renderCourseIndex(course,[],[resource()]);assert.match(text,/极限/);assert.doesNotMatch(text,/\/space\//);});

test('other_resources_keep_calendar_order_then_contribution_time',()=>{
 assert.ok(projection,'T3 renderer implementation is required');
 const make=(id:string,year:number,semester:'春'|'秋'|'其他',createdAt:string)=>resource({id,pageId:id,title:id,kind:'其他',teacherId:null,sequence:null,year,semester,createdAt});
 const text=projection.renderCourseIndex(course,[],[make('old-autumn',2025,'秋','2026-12-01'),make('new-spring',2026,'春','2026-12-02'),make('new-autumn-old',2026,'秋','2026-01-01'),make('new-other',2026,'其他','2026-12-03'),make('new-autumn-new',2026,'秋','2026-02-01')]);
 const order=['new-autumn-new','new-autumn-old','new-spring','new-other','old-autumn'];
 for(let i=1;i<order.length;i++)assert.ok(text.indexOf(order[i-1])<text.indexOf(order[i]),'calendar first, contribution time within semester');
});

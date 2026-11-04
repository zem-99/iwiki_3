import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
const bundle=await build({stdin:{contents:"export * from './apps/iwiki-web/src/features/bluehub/source-time.ts'; export * from './apps/iwiki-web/src/features/bluehub/academic-year.ts';",resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm'});
const time=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
test('source groups retain calendar-year uncertainty and stable IDs, independent of collection timestamps',()=>{
 const rows=[{id:'b',createdAt:'2026-10-21',sourceDate:null,sourceCalendarYear:2023,sourceTimePrecision:'year'},{id:'a',updatedAt:'2026-10-21',sourceDate:'2024-06-22',sourceAcademicYear:2023},{id:'z',createdAt:'2026-10-21',sourceTimePrecision:'unknown'},{id:'c',sourceDate:'2024-09-01',sourceAcademicYear:2024}];
 assert.deepEqual(time.groupSourceTimes(rows).map(g=>[g.label,g.items.map(x=>x.id)]),[['2024–2025 学年',['c']],['2023–2024 学年',['a']],['2023 年资料（月份未标注）',['b']],['未标年份',['z']]]);
 assert.equal(time.sourceTimeLabel(rows[2]),'未标年份');assert.equal(time.sourceTimeLabel(rows[0]),'2023年（月份未标注）');
 assert.deepEqual(time.groupSourceTimes([{id:'b'},{id:'a'}])[0].items.map(x=>x.id),['a','b']);
});
test('year choices preserve older known years while rejecting invalid years',()=>{
 const options=time.academicYearOptions([1950,2024,NaN,null,1899]);assert.ok(options.includes(1950));assert.ok(options.includes(2024));assert.ok(!options.includes(1899));assert.equal(new Set(options).size,options.length);assert.deepEqual(options,[...options].sort((a,b)=>b-a));
});

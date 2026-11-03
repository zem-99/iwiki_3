import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
const result = await build({ stdin: { contents: "export * from './apps/iwiki-web/src/features/bluehub/department-path.ts'", resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'node' }).catch(() => null);
const helper = result ? await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')) : {};
const departments = [
  {id:'g24',organizationId:'classes',parentId:null,name:'2024级'},
  {id:'g25',organizationId:'classes',parentId:null,name:'2025级'},
  {id:'a',organizationId:'classes',parentId:'g24',name:'一班'},
  {id:'b',organizationId:'classes',parentId:'g25',name:'一班'},
  {id:'c',organizationId:'classes',parentId:'a',name:'学习小组'},
];
test('同名班级通过完整年级路径区分', () => {
  assert.equal(typeof helper.departmentPath,'function');
  assert.equal(helper.departmentPath(departments,'a'),'2024级 / 一班');
  assert.equal(helper.departmentPath(departments,'b'),'2025级 / 一班');
});
test('管理范围包含后代但不包含其他年级或祖先', () => {
  assert.equal(typeof helper.isWithinDepartment,'function');
  assert.equal(helper.isWithinDepartment(departments,'g24','c'),true);
  assert.equal(helper.isWithinDepartment(departments,'a','a'),true);
  assert.equal(helper.isWithinDepartment(departments,'g24','b'),false);
  assert.equal(helper.isWithinDepartment(departments,'c','a'),false);
});
test('异常循环和外组织同名节点不会被当作合法路径', () => {
  assert.equal(typeof helper.departmentPath,'function');
  assert.equal(helper.isWithinDepartment([...departments,{id:'x',organizationId:'other',parentId:'g24',name:'外部'}],'g24','x'),false);
  assert.equal(helper.isWithinDepartment([{id:'x',organizationId:'classes',parentId:'y',name:'甲'},{id:'y',organizationId:'classes',parentId:'x',name:'乙'}],'g24','x'),false);
});

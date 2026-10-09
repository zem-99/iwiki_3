import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

test('organization route supports category selection and normalizes invalid query values', async () => {
  assert.ok(existsSync(resolve('apps/iwiki-web/src/composables/organization-work/organization-route.ts')), 'URL-backed organization category implementation is missing');
  const { normalizeOrganizationQuery, categorySelected, activityTimeline } = await import('./organization-route');
  const catalog = {activityTypes:['讲座'],hosts:[{id:'host',name:'组织',departments:[{id:'department',name:'部门'}]}],methodTypes:[{id:'method',name:'方法'}]};
  assert.deepEqual(normalizeOrganizationQuery({section:'bad',browse:'bad',activityType:'fake',hostId:'fake',departmentId:'fake',year:'xx',unknown:'x'},catalog),{section:'plans',browse:'type'});
  assert.equal(categorySelected(normalizeOrganizationQuery({},catalog)),false);
  assert.equal(categorySelected(normalizeOrganizationQuery({activityType:'讲座'},catalog)),true);
  assert.deepEqual(normalizeOrganizationQuery({section:'methods',methodTypeId:'method',activityType:'讲座',itemId:'i'},catalog),{section:'methods',browse:'type',methodTypeId:'method',itemId:'i'});
  assert.deepEqual(normalizeOrganizationQuery({section:'media',itemId:'item',activityId:'activity'},catalog),{section:'media',browse:'type',itemId:'item'});
  assert.deepEqual(normalizeOrganizationQuery({section:'media',activityId:'activity'},catalog),{section:'media',browse:'type',activityId:'activity'});
  assert.deepEqual(normalizeOrganizationQuery({browse:'host',hostId:'host',departmentId:'department',year:'2026'},catalog),{section:'plans',browse:'host',hostId:'host',departmentId:'department',year:'2026'});
  const groups=activityTimeline([{id:'a',activityDate:'2025-11-01'},{id:'b',activityDate:'2026-01-02'},{id:'c',activityDate:'2026-01-30'}] as any);
  assert.deepEqual(groups.map((g:any)=>[g.month,g.activities.map((a:any)=>a.id)]),[['2026-01',['c','b']],['2025-11',['a']]]);
});

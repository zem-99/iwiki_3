import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { effectScope, ref, nextTick } from 'vue';
const flush=async()=>{await new Promise(r=>setImmediate(r));await nextTick();};
const catalog={activityTypes:['讲座'],hosts:[{id:'h',name:'组织',departments:[]}],methodTypes:[]};
for(const endpoint of ['access','catalog'] as const)test(`reload recovers a transient ${endpoint} failure and loads records`,async()=>{
 const {useOrganizationWork}=await import('./useOrganizationWork');let failed=false;
 const client={access:async()=>({allowed:true,canManage:false}),catalog:async()=>catalog,items:async()=>[{id:'loaded'}]};
 const original=client[endpoint];(client as any)[endpoint]=async()=>{if(!failed){failed=true;throw new Error('连接失败')}return original()};
 const scope=effectScope();const flow=scope.run(()=>useOrganizationWork(ref({section:'plans'}),()=>{},client as any))!;
 try{await flush();assert.equal(flow.ready.value,false);assert.match(flow.error.value,/连接失败/);await flow.reload();assert.equal(flow.ready.value,true);assert.equal(flow.allowed.value,true);assert.equal(flow.error.value,'');assert.equal(flow.items.value[0]?.id,'loaded');}finally{scope.stop()}
});
test('uncertified visitors never request module records or catalogs',async()=>{
 assert.ok(existsSync(resolve('apps/iwiki-web/src/composables/organization-work/useOrganizationWork.ts')),'organization permission controller missing');
 const {useOrganizationWork}=await import('./useOrganizationWork');let reads=0;
 const scope=effectScope();const flow=scope.run(()=>useOrganizationWork(ref({}),()=>{}, {access:async()=>({allowed:false,canManage:false}),catalog:async()=>{reads++;return catalog}} as any))!;
 await flush();assert.equal(flow.allowed.value,false);assert.equal(reads,0);assert.equal(flow.loading.value,false);scope.stop();
});
test('late category reads cannot replace current results and revocation clears loaded content',async()=>{
 assert.ok(existsSync(resolve('apps/iwiki-web/src/composables/organization-work/useOrganizationWork.ts')),'organization category controller missing');
 const {useOrganizationWork}=await import('./useOrganizationWork');const query=ref<any>({activityType:'讲座'});let oldResolve:(v:any)=>void=()=>{};
 const calls:any[]=[];const client={access:async()=>({allowed:true,canManage:false}),catalog:async()=>catalog,items:async(q:any,s:AbortSignal)=>{calls.push({q,s});if(q.section==='plans')return new Promise(r=>oldResolve=r);return [{id:'current'}]},activities:async()=>[],leaders:async()=>[]};
 const scope=effectScope();const flow=scope.run(()=>useOrganizationWork(query,q=>query.value=q,client as any))!;await flush();query.value={section:'notices'};await flush();oldResolve([{id:'stale'}]);await flush();assert.equal(flow.items.value[0].id,'current');assert.equal(calls[0].s.aborted,true);
 client.items=async()=>{throw Object.assign(new Error('已撤销认证'),{status:403})};await flow.reload();assert.equal(flow.allowed.value,false);assert.equal(flow.items.value.length,0);scope.stop();
});

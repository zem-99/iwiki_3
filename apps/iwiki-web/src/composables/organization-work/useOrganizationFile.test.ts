import assert from 'node:assert/strict';import test from 'node:test';import {existsSync} from 'node:fs';import {resolve} from 'node:path';import {effectScope,ref,nextTick} from 'vue';
const flush=async()=>{await new Promise(r=>setImmediate(r));await nextTick()};
test('a new cover recovers when cancelled requests leave server conversions running',async()=>{
 const {useOrganizationFile}=await import('./useOrganizationFile');let serverActive=0;let nextAttempts=0;const previousEnabled=ref(true);const release:Array<()=>void>=[];
 const client={file:async(id:string,_kind:string,signal:AbortSignal)=>{
  if(id==='next'){nextAttempts++;if(serverActive>=2)throw Object.assign(new Error('转换繁忙'),{status:429});return new Blob(['pdf'])}
  serverActive++;release.push(()=>serverActive--);return new Promise<Blob>((_resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('cancelled','AbortError')),{once:true}));
 }};const scope=effectScope();const environment={createObjectURL:()=> 'blob:cover',revokeObjectURL:()=>{}};
 try{scope.run(()=>['old-a','old-b'].map(id=>useOrganizationFile(client as any,ref<any>({id}),previousEnabled,'cover',environment)));await flush();previousEnabled.value=false;await flush();const cover=scope.run(()=>useOrganizationFile(client as any,ref<any>({id:'next'}),true,'cover',environment))!;await flush();release.forEach(f=>f());await new Promise(r=>setTimeout(r,650));await flush();assert.equal(cover.url.value,'blob:cover');assert.equal(cover.error.value,'');assert.equal(nextAttempts,2);}finally{scope.stop()}
});
test('disabling a busy cover cancels its delayed retry',async()=>{
 const {useOrganizationFile}=await import('./useOrganizationFile');let attempts=0;const enabled=ref(true);const scope=effectScope();const cover=scope.run(()=>useOrganizationFile({file:async()=>{attempts++;throw Object.assign(new Error('繁忙'),{status:429})}} as any,ref<any>({id:'busy'}),enabled,'cover'))!;
 try{await flush();enabled.value=false;await new Promise(r=>setTimeout(r,650));assert.equal(attempts,1);assert.equal(cover.loading.value,false);assert.equal(cover.error.value,'');}finally{scope.stop()}
});
test('all cold Office covers load under the two-conversion server limit',async()=>{
 const {useOrganizationFile}=await import('./useOrganizationFile');let active=0;const finish:Array<()=>void>=[];
 const client={file:async()=>{if(active>=2)throw Object.assign(new Error('转换繁忙'),{status:429});active++;return new Promise<Blob>(resolve=>finish.push(()=>{active--;resolve(new Blob(['pdf'],{type:'application/pdf'}))}))}};
 const scope=effectScope();const covers=scope.run(()=>['a','b','c'].map(id=>useOrganizationFile(client as any,ref<any>({id,name:id+'.docx'}),true,'cover',{createObjectURL:()=> 'blob:cover',revokeObjectURL:()=>{}})))!;
 try{await flush();finish.shift()!();await flush();while(finish.length){finish.shift()!();await flush()}assert.ok(covers.every(c=>c.url.value==='blob:cover'),'every cover must eventually load');assert.ok(covers.every(c=>!c.error.value));}finally{scope.stop()}
});
test('navigation cancels queued cover work before it starts',async()=>{
 const {useOrganizationFile}=await import('./useOrganizationFile');const started:string[]=[];const finish:Array<()=>void>=[];const enabled=ref(true);
 const client={file:async(id:string)=>{started.push(id);return new Promise<Blob>(resolve=>finish.push(()=>resolve(new Blob(['pdf']))))}};
 const scope=effectScope();const covers=scope.run(()=>['a','b','c'].map(id=>useOrganizationFile(client as any,ref<any>({id}),enabled,'cover',{createObjectURL:()=> 'blob:cover',revokeObjectURL:()=>{}})))!;
 try{await flush();enabled.value=false;await flush();while(finish.length){finish.shift()!();await flush()}assert.deepEqual(started,['a','b']);assert.ok(covers.every(c=>!c.url.value&&!c.loading.value));}finally{scope.stop()}
});
test('authenticated preview URLs are revoked on file changes and denied access; stale blobs never produce URLs',async()=>{
 assert.ok(existsSync(resolve('apps/iwiki-web/src/composables/organization-work/useOrganizationFile.ts')),'private file preview missing');const {useOrganizationFile}=await import('./useOrganizationFile');let finish:(b:Blob)=>void=()=>{};const created:string[]=[];const revoked:string[]=[];const file=ref<any>({id:'old'});const enabled=ref(true);const calls:any[]=[];const scope=effectScope();const preview=scope.run(()=>useOrganizationFile({file:async(id:string,_kind:string,signal:AbortSignal)=>{calls.push({id,signal});return id==='old'?new Promise<Blob>(r=>finish=r):new Blob(['new'],{type:'image/png'})}} as any,file,enabled,'preview',{createObjectURL:()=>{const url='blob:'+created.length;created.push(url);return url},revokeObjectURL:url=>revoked.push(url)}))!;await flush();file.value={id:'new'};await flush();assert.equal(preview.url.value,'blob:0');finish(new Blob(['old']));await flush();assert.equal(created.length,1);assert.equal(calls[0].signal.aborted,true);enabled.value=false;await flush();assert.equal(preview.url.value,'');assert.deepEqual(revoked,['blob:0']);scope.stop();
});

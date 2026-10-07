import test from 'node:test';
import assert from 'node:assert/strict';
import { effectScope, ref, nextTick } from 'vue';
import type { Resource, DownloadClient } from '../../types/course-resources';
const module=await import('./useCourseOriginalPreview').catch(()=>null);
const resource=(name:string,id='r',version=1)=>({id,version,originalName:name,status:'active',sizeBytes:10} as Resource);
const tick=async()=>{await new Promise(r=>setImmediate(r));await nextTick();};
function fixture(client:Pick<DownloadClient,'requestCourseFile'>,name='file.txt') {
  assert.ok(module,'Authenticated preview composable exists');
  const current=ref<Resource|null>(resource(name)),enabled=ref(true),urls:string[]=[],revoked:string[]=[];
  const scope=effectScope();const preview=scope.run(()=>module.useCourseOriginalPreview(client,current,enabled,{createObjectURL:blob=>{assert.ok(blob instanceof Blob);const url='blob:preview-'+urls.length;urls.push(url);return url;},revokeObjectURL:url=>revoked.push(url)}))!;
  return {current,enabled,urls,revoked,preview,scope};
}
test('authenticated text preview is escaped data and unsupported active formats never fetch',async()=>{
  let calls=0;const f=fixture({requestCourseFile:async()=>{calls++;return {blob:new Blob(['<script>private</script>']),downloadName:'规范.txt'};}});
  try{await tick();assert.equal(f.preview.kind.value,'text');assert.equal(f.preview.text.value,'<script>private</script>');assert.equal(f.preview.url.value,'');
    for(const name of ['active.html','active.svg','slides.pptx']){f.current.value=resource(name);await tick();assert.equal(f.preview.kind.value,'unsupported');}
    assert.equal(calls,1);
  }finally{f.scope.stop();}
});
test('PDF and raster previews use local object URLs and revoke them on replacement, disable and scope disposal',async()=>{
  const f=fixture({requestCourseFile:async()=>({blob:new Blob(['bytes']),downloadName:'规范.pdf'})},'one.pdf');
  try{await tick();assert.equal(f.preview.kind.value,'pdf');assert.equal(f.preview.url.value,'blob:preview-0');assert.equal(f.preview.downloadName.value,'规范.pdf');
    f.current.value=resource('two.png','r2');await tick();assert.equal(f.preview.kind.value,'image');assert.deepEqual(f.revoked,['blob:preview-0']);
    f.enabled.value=false;await tick();assert.equal(f.preview.url.value,'');assert.deepEqual(f.revoked,['blob:preview-0','blob:preview-1']);
    f.enabled.value=true;await tick();assert.equal(f.preview.url.value,'blob:preview-2');
  }finally{f.scope.stop();}
  assert.deepEqual(f.revoked,['blob:preview-0','blob:preview-1','blob:preview-2']);
});
test('late preview replies after navigation or cancellation cannot render or leak blob URLs',async()=>{
  let resolve!:(value:{blob:Blob;downloadName:string})=>void;let signal:AbortSignal|undefined;
  const f=fixture({requestCourseFile:async(_id,s)=>{signal=s;return new Promise(r=>{resolve=r;});}},'old.pdf');
  try{await tick();f.current.value=resource('new.pptx','other');await tick();assert.equal(signal!.aborted,true);
    resolve({blob:new Blob(['old private']),downloadName:'old.pdf'});await tick();assert.equal(f.preview.url.value,'');assert.equal(f.preview.kind.value,'unsupported');assert.equal(f.urls.length,0);
  }finally{f.scope.stop();}
});
test('denied previews show no bytes and retry uses a fresh authorized request',async()=>{
  let count=0;const f=fixture({requestCourseFile:async()=>{if(++count===1)throw {detail:{code:'NOT_FOUND',message:'/private/must-not-leak'}};return {blob:new Blob(['authorized']),downloadName:'text.txt'};}});
  try{await tick();assert.ok(f.preview.error.value);assert.doesNotMatch(f.preview.error.value,/must-not-leak/);assert.equal(f.preview.text.value,'');
    await f.preview.reload();assert.equal(f.preview.text.value,'authorized');assert.equal(count,2);
  }finally{f.scope.stop();}
});

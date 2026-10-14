import {ref,watch,onScopeDispose,toValue,type MaybeRefOrGetter} from 'vue';
import type {OrganizationClient,OrganizationFile} from '@/types/organization-work';
type PendingPreview={signal:AbortSignal;start:()=>void;cancel:()=>void};
const previewQueues=new WeakMap<object,{active:number;pending:PendingPreview[]}>();
function previewDelay(milliseconds:number,signal:AbortSignal):Promise<void>{
 return new Promise((resolve,reject)=>{
  const cancel=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);reject(new DOMException('预览已取消','AbortError'))};
  const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve()},milliseconds);
  if(signal.aborted)cancel();else signal.addEventListener('abort',cancel,{once:true});
 });
}
async function requestPreview(client:Pick<OrganizationClient,'file'>,id:string,kind:'preview'|'cover',signal:AbortSignal):Promise<Blob>{
 for(let attempt=0;;attempt++){
  if(signal.aborted)throw new DOMException('预览已取消','AbortError');
  try{return await client.file(id,kind,signal)}catch(e){
   // HTTP cancellation does not stop a running Office conversion (120s timeout).
   if(signal.aborted||(e as {status?:number})?.status!==429||attempt>=9)throw e;
   await previewDelay(Math.min(500*2**attempt,30_000),signal);
  }
 }
}
// Covers and detail previews share the server's two-conversion allowance.
function queuedPreview(client:Pick<OrganizationClient,'file'>,id:string,kind:'preview'|'cover',signal:AbortSignal):Promise<Blob>{
 let queue=previewQueues.get(client);if(!queue){queue={active:0,pending:[]};previewQueues.set(client,queue)}const state=queue;
 function pump(){while(state.active<2&&state.pending.length){const job=state.pending.shift()!;if(job.signal.aborted)job.cancel();else job.start()}}
 return new Promise((resolve,reject)=>{
  const abort=()=>{const index=state.pending.indexOf(job);if(index!==-1){state.pending.splice(index,1);job.cancel()}};
  const job:PendingPreview={signal,cancel:()=>{signal.removeEventListener('abort',abort);reject(new DOMException('预览已取消','AbortError'))},start:()=>{
   signal.removeEventListener('abort',abort);state.active++;requestPreview(client,id,kind,signal).then(resolve,reject).finally(()=>{state.active--;pump()});
  }};
  if(signal.aborted){job.cancel();return}signal.addEventListener('abort',abort,{once:true});state.pending.push(job);pump();
 });
}
export function useOrganizationFile(client:Pick<OrganizationClient,'file'>,file:MaybeRefOrGetter<OrganizationFile|null>,enabled:MaybeRefOrGetter<boolean>,kind:'original'|'preview'|'cover'='preview',environment:Pick<typeof URL,'createObjectURL'|'revokeObjectURL'>=URL){
 const url=ref(''),mime=ref(''),error=ref(''),loading=ref(false);let current=0,controller:AbortController|null=null;
 function clear(){current++;controller?.abort();controller=null;if(url.value)environment.revokeObjectURL(url.value);url.value='';mime.value='';error.value='';loading.value=false;}
 async function reload(){clear();const value=toValue(file);if(!toValue(enabled)||!value)return;const token=current;controller=new AbortController();const signal=controller.signal;loading.value=true;try{const blob=await (kind==='original'?client.file(value.id,kind,signal):queuedPreview(client,value.id,kind,signal));if(token!==current||signal.aborted)return;mime.value=blob.type;url.value=environment.createObjectURL(blob);}catch(e){if(token===current&&!signal.aborted)error.value=e instanceof Error?e.message:'预览失败，请下载原文件';}finally{if(token===current)loading.value=false;}}
 watch(()=>[toValue(file)?.id,toValue(enabled)],()=>void reload(),{immediate:true,flush:'sync'});onScopeDispose(clear);return {url,mime,error,loading,reload};
}
export async function downloadOrganizationFile(client:Pick<OrganizationClient,'file'>,file:OrganizationFile){const blob=await client.file(file.id,'original');const url=URL.createObjectURL(blob);try{const anchor=document.createElement('a');anchor.href=url;anchor.download=file.name;document.body.append(anchor);anchor.click();anchor.remove();}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}}

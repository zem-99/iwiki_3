import { onScopeDispose, ref, watch } from 'vue';
import type { MilitaryClient, MilitaryResource } from '../../types/military';
import { militaryError } from './useMilitaryResources';

export function useMilitaryPreview(client:MilitaryClient,selected:()=>MilitaryResource) {
  const url=ref(''),mime=ref(''),loading=ref(false),error=ref('');
  let sequence=0,controller:AbortController|undefined;
  function release() { if(url.value)URL.revokeObjectURL(url.value);url.value='';mime.value=''; }
  async function load() {
    const current=++sequence;controller?.abort();const request=controller=new AbortController();release();error.value='';
    const resource=selected();loading.value=resource.previewable;
    if(!resource.previewable){error.value='此文件暂不支持直接预览，请下载原文件。';return;}
    try{const blob=await client.file(resource.id,true,request.signal);if(current!==sequence||request.signal.aborted)return;mime.value=blob.type;url.value=URL.createObjectURL(blob);}
    catch(failure){if(current!==sequence||request.signal.aborted)return;error.value=(failure as {code?:string})?.code==='preview-unavailable'?'暂时无法生成预览，请下载原文件查看。':militaryError(failure);}
    finally{if(current===sequence)loading.value=false;}
  }
  watch(()=>[selected().id,selected().version],()=>void load(),{immediate:true});
  onScopeDispose(()=>{sequence++;controller?.abort();release();});
  return {url,mime,loading,error,load};
}
export async function downloadMilitaryFile(client:MilitaryClient,resource:MilitaryResource,signal:AbortSignal) {
  const blob=await client.file(resource.id,false,signal);if(signal.aborted)return;
  const url=URL.createObjectURL(blob),anchor=document.createElement('a');
  try{anchor.href=url;anchor.download=resource.originalName;document.body.append(anchor);anchor.click();}
  finally{anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),0);}
}

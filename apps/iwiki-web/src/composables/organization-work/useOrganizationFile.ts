import {ref,watch,onScopeDispose,toValue,type MaybeRefOrGetter} from 'vue';
import type {OrganizationClient,OrganizationFile} from '@/types/organization-work';
export function useOrganizationFile(client:Pick<OrganizationClient,'file'>,file:MaybeRefOrGetter<OrganizationFile|null>,enabled:MaybeRefOrGetter<boolean>,kind:'original'|'preview'|'cover'='preview',environment:Pick<typeof URL,'createObjectURL'|'revokeObjectURL'>=URL){
 const url=ref(''),mime=ref(''),error=ref(''),loading=ref(false);let current=0,controller:AbortController|null=null;
 function clear(){current++;controller?.abort();controller=null;if(url.value)environment.revokeObjectURL(url.value);url.value='';mime.value='';error.value='';loading.value=false;}
 async function reload(){clear();const value=toValue(file);if(!toValue(enabled)||!value)return;const token=current;controller=new AbortController();const signal=controller.signal;loading.value=true;try{const blob=await client.file(value.id,kind,signal);if(token!==current||signal.aborted)return;mime.value=blob.type;url.value=environment.createObjectURL(blob);}catch(e){if(token===current&&!signal.aborted)error.value=e instanceof Error?e.message:'预览失败，请下载原文件';}finally{if(token===current)loading.value=false;}}
 watch(()=>[toValue(file)?.id,toValue(enabled)],()=>void reload(),{immediate:true,flush:'sync'});onScopeDispose(clear);return {url,mime,error,loading,reload};
}
export async function downloadOrganizationFile(client:Pick<OrganizationClient,'file'>,file:OrganizationFile){const blob=await client.file(file.id,'original');const url=URL.createObjectURL(blob);try{const anchor=document.createElement('a');anchor.href=url;anchor.download=file.name;document.body.append(anchor);anchor.click();anchor.remove();}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}}

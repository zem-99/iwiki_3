import {computed,ref,toValue,watch,onScopeDispose,type MaybeRefOrGetter} from 'vue';
import type {OrganizationClient,OrganizationCatalog,OrganizationItem,OrganizationActivity,OrganizationActivityDetail,OrganizationLeader} from '@/types/organization-work';
import {normalizeOrganizationQuery} from './organization-route';
export function useOrganizationWork(rawQuery:MaybeRefOrGetter<Record<string,unknown>>,replace:(q:Record<string,string>)=>unknown,client:OrganizationClient){
 const allowed=ref(false),canManage=ref(false),ready=ref(false),loading=ref(true),error=ref('');
 const catalog=ref<OrganizationCatalog>({activityTypes:[],hosts:[],methodTypes:[]});const items=ref<OrganizationItem[]>([]),activities=ref<OrganizationActivity[]>([]),leaders=ref<OrganizationLeader[]>([]),item=ref<OrganizationItem|null>(null),activity=ref<OrganizationActivityDetail|null>(null);
 const query=computed(()=>normalizeOrganizationQuery(toValue(rawQuery),ready.value?catalog.value:undefined));let generation=0,controller:AbortController|null=null;
 function clear(){items.value=[];activities.value=[];leaders.value=[];item.value=null;activity.value=null;}
 function fail(e:unknown){error.value=e instanceof Error?e.message:'加载失败，请重试';if((e as {status?:number})?.status===403||(e as {status?:number})?.status===401){allowed.value=false;clear();}}
 async function reload(){if(disposed)return;const current=++generation;controller?.abort();controller=new AbortController();const signal=controller.signal;clear();error.value='';loading.value=true;
 try {
  if(!ready.value||!allowed.value){
   ready.value=false;const access=await client.access(signal);if(current!==generation||signal.aborted)return;allowed.value=access.allowed;canManage.value=access.canManage;
   if(access.allowed){const result=await client.catalog(signal);if(current!==generation||signal.aborted)return;catalog.value=result;}
   const normalized=normalizeOrganizationQuery(toValue(rawQuery),catalog.value);if(access.allowed&&JSON.stringify(normalized)!==JSON.stringify(toValue(rawQuery)))replace({...normalized});ready.value=true;
  }
  if(!allowed.value)return;const q=query.value;
  const [list,events,responsible,record,event]=await Promise.all([client.items(q,signal),q.section==='media'?client.activities(q,signal):Promise.resolve([]),q.leaders?client.leaders(q,signal):Promise.resolve([]),q.itemId?client.item(q.itemId,signal):Promise.resolve(null),q.activityId?client.activity(q.activityId,signal):Promise.resolve(null)]);if(current!==generation||signal.aborted)return;items.value=list;activities.value=events;leaders.value=responsible;item.value=record;activity.value=event;
 }catch(e){if(current===generation&&!signal.aborted)fail(e);}finally{if(current===generation)loading.value=false;}}
 let disposed=false;watch(()=>JSON.stringify(toValue(rawQuery)),()=>{if(ready.value){const normalized=normalizeOrganizationQuery(toValue(rawQuery),catalog.value);if(JSON.stringify(normalized)!==JSON.stringify(toValue(rawQuery)))replace({...normalized});void reload();}});
 onScopeDispose(()=>{disposed=true;generation++;controller?.abort();});void reload();
 return {allowed,canManage,ready,loading,error,catalog,query,items,activities,leaders,item,activity,reload,fail};
}

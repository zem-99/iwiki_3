import { ref, reactive, watch, onScopeDispose } from 'vue';
import type { MilitaryClient, MilitaryResource, MilitaryResourceDraft, MilitaryUpload, MilitaryKind } from '../../types/military';

const emptyDraft=():MilitaryResourceDraft=>({title:'',kind:'课件',year:null,note:''});
export function militaryError(error:unknown) { return error instanceof Error ? error.message : '请求失败，请重试。'; }
export function useMilitaryResources(client:MilitaryClient,account:()=>string,filters:()=>{kind:string;search:string}) {
  const resources=ref<MilitaryResource[]>([]),loading=ref(false),listError=ref(''),notice=ref('');
  const formOpen=ref(false),editing=ref<MilitaryResource|null>(null),draft=reactive(emptyDraft());
  const file=ref<File|null>(null),receipt=ref<MilitaryUpload|null>(null),saving=ref(false),formError=ref('');
  const pendingDelete=ref<MilitaryResource|null>(null),deleting=ref(false),deleteError=ref('');
  let listSequence=0,formSequence=0,deleteSequence=0;
  let listController:AbortController|undefined,formController:AbortController|undefined,deleteController:AbortController|undefined;
  let registrationDraft:MilitaryResourceDraft|null=null;
  async function load() {
    const sequence=++listSequence;listController?.abort();listController=new AbortController();listError.value='';loading.value=!!account();
    if(!account()){resources.value=[];return;}
    try{const selected=filters();const result=await client.listResources({...(selected.kind?{kind:selected.kind as MilitaryKind}:{}),...(selected.search?{search:selected.search}:{})},listController.signal);if(sequence===listSequence)resources.value=result;}
    catch(error){if(sequence===listSequence&&!listController.signal.aborted)listError.value=militaryError(error);}
    finally{if(sequence===listSequence)loading.value=false;}
  }
  function closeForm() { formSequence++;formController?.abort();saving.value=false;formOpen.value=false;receipt.value=null;registrationDraft=null;file.value=null;editing.value=null;formError.value=''; }
  function openForm(resource?:MilitaryResource) {
    closeForm();if(resource&&!resource.canManage)return;
    editing.value=resource??null;Object.assign(draft,resource ? {title:resource.title,kind:resource.kind,year:resource.year,note:resource.note} : emptyDraft());
    formOpen.value=true;notice.value='';
  }
  function discardReceipt() { if(saving.value)return;receipt.value=null;registrationDraft=null;file.value=null;formError.value=''; }
  function closeDelete() {
    deleteSequence++;
    deleteController?.abort();
    deleteController=undefined;
    pendingDelete.value=null;
    deleting.value=false;
    deleteError.value='';
  }
  function openDelete(resource:MilitaryResource) {
    closeDelete();
    if(!resource.canManage||!account())return;
    pendingDelete.value=resource;
    notice.value='';
  }
  function validate() {
    if(!draft.title.trim()||draft.title.trim().length>200)return '请填写不超过 200 字的资料标题。';
    if(draft.note.length>2000)return '补充说明最多 2000 字。';
    if(draft.year!==null&&(!Number.isInteger(draft.year)||draft.year<1900||draft.year>2100))return '年份应为 1900–2100 之间的整数。';
    if(!editing.value&&!receipt.value&&!file.value)return '请选择要上传的文件。';
    if(file.value&&file.value.size>50*1024*1024)return '单文件最多 50 MiB。';
    return '';
  }
  async function save() {
    if(saving.value||!formOpen.value||!account())return;
    formError.value=validate();if(formError.value)return;
    const sequence=++formSequence,actor=account(),selected=editing.value;
    formController?.abort();const controller=formController=new AbortController();saving.value=true;
    const snapshot:MilitaryResourceDraft={title:draft.title.trim(),kind:draft.kind,year:draft.year,note:draft.note};
    const active=()=>sequence===formSequence&&actor===account()&&!controller.signal.aborted;
    try{
      if(selected)await client.update(selected.id,snapshot,selected.version,controller.signal);
      else {
        if(!receipt.value){const uploaded=await client.upload(file.value!,controller.signal);if(!active())return;receipt.value=uploaded;registrationDraft=snapshot;}
        await client.register(registrationDraft!,receipt.value!.id,controller.signal);
      }
      if(!active())return;
      notice.value=selected?'资料已保存。':'资料已登记；重复登记同一上传凭证不会产生第二条资料。';closeForm();void load();
    }catch(error){if(active())formError.value=militaryError(error);}
    finally{if(sequence===formSequence)saving.value=false;}
  }
  async function remove(resource:MilitaryResource) {
    const selected=pendingDelete.value;
    if(deleting.value||!resource.canManage||!account()||selected?.id!==resource.id||selected.version!==resource.version)return false;
    const sequence=++deleteSequence,actor=account();
    deleteController?.abort();
    const controller=deleteController=new AbortController();
    deleting.value=true;deleteError.value='';
    const active=()=>sequence===deleteSequence&&actor===account()&&!controller.signal.aborted&&pendingDelete.value===selected;
    try{
      await client.remove(selected.id,selected.version,controller.signal);
      if(!active())return false;
      closeDelete();
      notice.value='资料已从资料库移除。';
      void load();
      return true;
    }catch(error){if(active())deleteError.value=militaryError(error);return false;}
    finally{if(active())deleting.value=false;}
  }
  watch(()=>[account(),filters().kind,filters().search],()=>{closeDelete();resources.value=[];void load();},{immediate:true});
  watch(account,()=>{closeForm();closeDelete();notice.value='';},{flush:'sync'});
  onScopeDispose(()=>{listSequence++;formSequence++;deleteSequence++;listController?.abort();formController?.abort();deleteController?.abort();});
  return {resources,loading,listError,notice,formOpen,editing,draft,file,receipt,saving,formError,pendingDelete,deleting,deleteError,load,openForm,closeForm,discardReceipt,save,openDelete,closeDelete,remove};
}

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { militaryApi } from '@/services/military-api';
import { MILITARY_KINDS } from '@/composables/military/military-route';
import { useMilitaryResources } from '@/composables/military/useMilitaryResources';
import { useOrganizationModal } from '@/composables/organization-work/useOrganizationModal';
import MilitaryResourceForm from './MilitaryResourceForm.vue';
import MilitaryPreview from './MilitaryPreview.vue';
import type { MilitaryQuery } from '@/composables/military/military-route';
import type { MilitaryClient, MilitaryResource } from '@/types/military';
const props=defineProps<{accountId:string;selection:MilitaryQuery;client?:MilitaryClient}>();
const router=useRouter();
const client=props.client??militaryApi;
const search=ref(''),appliedSearch=ref('');
const state=useMilitaryResources(client,()=>props.accountId,()=>({kind:props.selection.kind,search:appliedSearch.value}));
const {resources,loading,listError,notice,deleting,deleteError}=state;
const preview=ref<MilitaryResource|null>(null),pendingDelete=ref<MilitaryResource|null>(null);
const previewDialog=ref<HTMLElement|null>(null),deleteDialog=ref<HTMLElement|null>(null);
const previewModal=useOrganizationModal(()=>preview.value!==null,previewDialog,()=>preview.value=null);
const deleteModal=useOrganizationModal(()=>pendingDelete.value!==null,deleteDialog,()=>pendingDelete.value=null);
const heading=computed(()=>props.selection.kind||'军理资料库');
watch(()=>props.accountId,()=>{preview.value=null;pendingDelete.value=null;search.value='';appliedSearch.value='';},{flush:'sync'});
watch(()=>[props.selection.kind,appliedSearch.value],()=>{preview.value=null;pendingDelete.value=null;});
function kindChanged(event:Event){const kind=(event.target as HTMLSelectElement).value;void router.push({path:'/military',query:{section:'resources',...(kind?{kind}:{})}});}
function size(bytes:number){return bytes>=1024*1024?`${(bytes/1024/1024).toFixed(1)} MiB`:bytes>=1024?`${(bytes/1024).toFixed(1)} KiB`:`${bytes} B`;}
function date(value:string){const valueDate=new Date(value);return Number.isNaN(valueDate.getTime())?value:valueDate.toLocaleString('zh-CN');}
async function confirmDelete(){const selected=pendingDelete.value;if(!selected)return;if(await state.remove(selected)){if(pendingDelete.value?.id===selected.id)pendingDelete.value=null;if(preview.value?.id===selected.id)preview.value=null;}}
</script>
<template>
  <section class="military-page" aria-label="军理资料库">
    <header class="military-heading"><div><p class="military-eyebrow">军理学习 / 资料上传</p><h1>{{ heading }}</h1></div><button type="button" class="military-primary" @click="state.openForm()">上传资料</button></header>
    <form class="military-toolbar" @submit.prevent="appliedSearch=search.trim()"><label>资料类型<select aria-label="筛选资料类型" :value="selection.kind" @change="kindChanged"><option value="">全部资料</option><option v-for="kind in MILITARY_KINDS" :key="kind" :value="kind">{{ kind }}</option></select></label><label class="military-search">搜索资料<input v-model="search" aria-label="搜索资料" type="search" maxlength="200" placeholder="标题、说明或文件名"></label><button type="submit">搜索</button></form>
    <p v-if="notice" class="military-muted" role="status">{{ notice }}</p>
    <p v-if="loading" class="military-muted" role="status">正在加载资料…</p>
    <div v-else-if="listError" class="military-empty"><p class="military-error" role="alert">{{ listError }}</p><button type="button" @click="state.load">重试加载</button></div>
    <div v-else-if="!resources.length" class="military-empty">{{ selection.kind||appliedSearch?'当前筛选没有资料，可调整类型或搜索词。':'暂时没有资料。上传你的课件、真题或复习笔记，保留原文件供大家使用。' }}</div>
    <div v-else class="military-resource-list">
      <article v-for="resource in resources" :key="resource.id" class="military-resource"><div><span class="military-resource__kind">{{ resource.kind }}{{ resource.year?` · ${resource.year}`:'' }}</span><h2>{{ resource.title }}</h2><p v-if="resource.note" class="military-resource__note">{{ resource.note }}</p><p class="military-muted">{{ resource.originalName }} · {{ size(resource.sizeBytes) }}</p><p class="military-muted">{{ resource.authorName }} · 上传于 {{ date(resource.createdAt) }}</p></div><div class="military-actions"><button type="button" @click="preview=resource">{{ resource.previewable?'预览 / 下载':'下载原文件' }}</button><button v-if="resource.canManage" type="button" @click="state.openForm(resource)">编辑</button><button v-if="resource.canManage" type="button" @click="pendingDelete=resource">移除</button></div></article>
    </div>
    <p v-if="resources.length>=100" class="military-muted">当前显示前 100 条资料，可用类型和搜索缩小范围。</p>
    <MilitaryResourceForm :state="state"/>
    <Teleport to="body"><div v-if="preview" class="military-modal-mask" @click.self="preview=null"><section ref="previewDialog" class="military-modal military-preview-modal" role="dialog" aria-modal="true" aria-labelledby="military-preview-title" tabindex="-1" @keydown="previewModal.handleKeydown"><header class="military-modal__header"><h2 id="military-preview-title">{{ preview.title }}</h2><button type="button" aria-label="关闭预览" @click="preview=null">关闭</button></header><MilitaryPreview :key="accountId" :resource="preview" :client="client"/></section></div></Teleport>
    <Teleport to="body"><div v-if="pendingDelete" class="military-modal-mask" @click.self="pendingDelete=null"><section ref="deleteDialog" class="military-modal" role="dialog" aria-modal="true" aria-labelledby="military-delete-title" tabindex="-1" @keydown="deleteModal.handleKeydown"><h2 id="military-delete-title">移除资料</h2><p class="military-muted">确认从资料库移除“{{ pendingDelete.title }}”？原件和操作记录会保留，列表中将不再显示。</p><p v-if="deleteError" class="military-error" role="alert">{{ deleteError }}</p><div class="military-actions"><button type="button" class="military-primary" :disabled="deleting" @click="confirmDelete">{{ deleting?'正在移除…':'确认移除' }}</button><button type="button" @click="pendingDelete=null">取消</button></div></section></div></Teleport>
  </section>
</template>
<style scoped>.military-search{flex:1;min-width:130px}.military-search input{width:100%}.military-resource{padding:25px 0;border-bottom:1px solid var(--course-topic-line)}.military-resource__kind{font-size:11px;color:var(--course-topic-blue)}.military-resource h2{font-size:17px;margin:8px 0 12px;font-weight:600;overflow-wrap:anywhere;line-height:1.7}.military-resource__note{font-size:13px;line-height:1.9;color:#61718a;white-space:pre-wrap;overflow-wrap:anywhere}.military-resource .military-muted{margin:7px 0;overflow-wrap:anywhere}.military-resource .military-actions{margin-top:15px}.military-preview-modal{width:min(960px,100%)}@media(max-width:600px){.military-search{width:100%;flex-basis:100%}}</style>

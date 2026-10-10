<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { militaryApi } from '@/services/military-api';
import { MILITARY_KINDS } from '@/composables/military/military-route';
import { useMilitaryResources } from '@/composables/military/useMilitaryResources';
import { useOrganizationModal } from '@/composables/organization-work/useOrganizationModal';
import MilitaryResourceForm from './MilitaryResourceForm.vue';
import MilitaryPreview from './MilitaryPreview.vue';
import MilitaryResourceBook from './MilitaryResourceBook.vue';
import type { MilitaryQuery } from '@/composables/military/military-route';
import type { MilitaryClient, MilitaryResource } from '@/types/military';
const props=defineProps<{accountId:string;selection:MilitaryQuery;client?:MilitaryClient}>();
const client=props.client??militaryApi;
const search=ref(''),appliedSearch=ref('');
const state=useMilitaryResources(client,()=>props.accountId,()=>({kind:props.selection.kind,search:appliedSearch.value}));
const {resources,loading,listError,notice,pendingDelete,deleting,deleteError}=state;
const preview=ref<MilitaryResource|null>(null);
const previewDialog=ref<HTMLElement|null>(null),deleteDialog=ref<HTMLElement|null>(null);
const previewModal=useOrganizationModal(()=>preview.value!==null,previewDialog,()=>preview.value=null);
const deleteModal=useOrganizationModal(()=>pendingDelete.value!==null,deleteDialog,state.closeDelete);
const shelves=computed(()=>MILITARY_KINDS.map(kind=>({kind,books:resources.value.filter(resource=>resource.kind===kind)})).filter(shelf=>shelf.books.length));
watch(()=>props.accountId,()=>{preview.value=null;search.value='';appliedSearch.value='';},{flush:'sync'});
watch(()=>[props.selection.kind,appliedSearch.value],()=>{preview.value=null;});
function size(bytes:number){return bytes>=1024*1024?`${(bytes/1024/1024).toFixed(1)} MiB`:bytes>=1024?`${(bytes/1024).toFixed(1)} KiB`:`${bytes} B`;}
function date(value:string){const valueDate=new Date(value);return Number.isNaN(valueDate.getTime())?value:valueDate.toLocaleString('zh-CN');}
async function confirmDelete(){const selected=pendingDelete.value;if(!selected)return;if(await state.remove(selected)){if(preview.value?.id===selected.id)preview.value=null;}}
</script>
<template>
  <section class="military-page military-library" aria-label="军理资料库">
    <form class="military-toolbar military-library__searchbar" role="search" aria-label="搜索资料" @submit.prevent="appliedSearch=search.trim()">
      <div class="military-search"><input v-model="search" aria-label="搜索资料" type="search" maxlength="200" placeholder="搜索资料：标题、说明或文件名"><button class="military-search__submit" type="submit" aria-label="搜索" title="搜索"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>
      <button type="button" class="military-library__upload" @click="state.openForm()">上传资料</button>
    </form>
    <p v-if="notice" class="military-muted" role="status">{{ notice }}</p>
    <p v-if="loading" class="military-muted" role="status">正在加载资料…</p>
    <div v-else-if="listError" class="military-empty"><p class="military-error" role="alert">{{ listError }}</p><button type="button" @click="state.load">重试加载</button></div>
    <div v-else-if="!resources.length" class="military-empty">{{ selection.kind||appliedSearch?'当前筛选没有资料，可调整搜索词。':'暂时没有资料。上传你的课件、真题或复习笔记，保留原文件供大家使用。' }}</div>
    <div v-else class="military-resource-list military-bookshelves">
      <section v-for="shelf in shelves" :key="shelf.kind" class="military-bookshelf" :aria-label="`${shelf.kind}书架`">
        <header class="military-bookshelf__heading"><h2>{{ shelf.kind }}</h2><span>{{ shelf.books.length }} 本</span></header>
        <div class="military-bookshelf__books">
          <MilitaryResourceBook v-for="resource in shelf.books" :key="resource.id" :resource="resource" @open="preview=$event" @edit="state.openForm($event)" @remove="state.openDelete($event)"/>
        </div>
      </section>
    </div>
    <p v-if="resources.length>=100" class="military-muted">当前显示前 100 条资料，可用搜索缩小范围。</p>
    <MilitaryResourceForm :state="state"/>
    <Teleport to="body"><div v-if="preview" class="military-modal-mask" @click.self="preview=null"><section ref="previewDialog" class="military-modal military-preview-modal" role="dialog" aria-modal="true" aria-labelledby="military-preview-title" tabindex="-1" @keydown="previewModal.handleKeydown"><header class="military-modal__header"><h2 id="military-preview-title">{{ preview.title }}</h2><button type="button" aria-label="关闭预览" @click="preview=null">关闭</button></header><div class="military-preview-details"><p>{{ preview.kind }}{{ preview.year?` · ${preview.year}`:'' }} · {{ size(preview.sizeBytes) }}</p><p>{{ preview.originalName }} · {{ preview.authorName }} · 上传于 {{ date(preview.createdAt) }}</p><p v-if="preview.note" class="military-preview-details__note">{{ preview.note }}</p></div><MilitaryPreview :key="accountId" :resource="preview" :client="client"/></section></div></Teleport>
    <Teleport to="body"><div v-if="pendingDelete" class="military-modal-mask" @click.self="state.closeDelete"><section ref="deleteDialog" class="military-modal" role="dialog" aria-modal="true" aria-labelledby="military-delete-title" tabindex="-1" @keydown="deleteModal.handleKeydown"><h2 id="military-delete-title">移除资料</h2><p class="military-muted">确认从资料库移除“{{ pendingDelete.title }}”？原件和操作记录会保留，列表中将不再显示。</p><p v-if="deleteError" class="military-error" role="alert">{{ deleteError }}</p><div class="military-actions"><button type="button" class="military-primary" :disabled="deleting" @click="confirmDelete">{{ deleting?'正在移除…':'确认移除' }}</button><button type="button" @click="state.closeDelete">取消</button></div></section></div></Teleport>
  </section>
</template>
<style scoped>
.military-library{padding-top:12px;padding-bottom:24px}.military-library .military-library__searchbar{align-items:center;flex-wrap:nowrap;gap:10px;border:0;background:none;padding:0;margin:0 0 18px}.military-search{flex:1;min-width:0;position:relative}.military-search input{width:100%;height:38px;padding:8px 42px 8px 12px}.military-library .military-search__submit{position:absolute;right:4px;top:3px;display:flex;align-items:center;justify-content:center;width:32px;height:32px;padding:7px;border:0;background:transparent;color:var(--course-topic-muted)}.military-search__submit svg{width:17px;height:17px}.military-library .military-library__upload{flex:none;height:36px;padding:6px 8px;border:0;background:transparent;font-size:11px;white-space:nowrap}
.military-bookshelf{margin-bottom:18px}.military-bookshelf__heading{display:flex;align-items:center;gap:12px;margin-bottom:12px;padding-bottom:7px;border-bottom:1px solid var(--course-topic-line)}.military-bookshelf__heading h2{font-size:15px;font-weight:600;margin:0;line-height:1.8}.military-bookshelf__heading>span{font-size:10px;color:var(--course-topic-muted);background:var(--course-topic-wash);border-radius:20px;padding:3px 9px}
.military-bookshelf__books{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));grid-auto-rows:420px;gap:25px 22px;padding:0 9px;background-image:linear-gradient(to bottom,transparent 254px,#f1e7dc 254px,#dfcdbc 257px,#d4bfaa 265px,#bda58d 267px,#3d2d2314 270px,transparent 279px);background-size:100% 445px;background-repeat:repeat-y;border-radius:3px}
.military-preview-modal{width:min(960px,100%)}.military-preview-details{font-size:12px;line-height:1.9;color:var(--course-topic-muted);border-bottom:1px solid var(--course-topic-line);padding:0 0 16px;margin-bottom:18px;overflow-wrap:anywhere}.military-preview-details p{margin:5px 0}.military-preview-details__note{white-space:pre-wrap}
@media(min-width:901px) and (max-width:1150px){.military-bookshelf__books{grid-template-columns:repeat(3,minmax(0,1fr));gap:25px 17px}}@media(min-width:601px) and (max-width:900px){.military-bookshelf__books{grid-template-columns:repeat(3,minmax(0,1fr));grid-auto-rows:440px;background-size:100% 465px}}
@media(max-width:600px){.military-library{padding-top:12px}.military-library .military-library__searchbar{gap:6px;margin-bottom:14px}.military-bookshelf__books{grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:440px;background-size:100% 465px;gap:25px 17px;padding:0 4px}}
@media(max-width:340px){.military-bookshelf__books{grid-template-columns:1fr;padding:0 30px}}
</style>

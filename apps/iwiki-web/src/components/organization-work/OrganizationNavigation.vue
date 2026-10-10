<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref} from 'vue';
import {useRoute} from 'vue-router';
import {organizationApi} from '@/services/organization-work/api';
import {ORGANIZATION_SECTIONS,normalizeOrganizationQuery} from '@/composables/organization-work/organization-route';
import {useOrganizationModal} from '@/composables/organization-work/useOrganizationModal';
import type {OrganizationClient,OrganizationCatalog} from '@/types/organization-work';
const props=defineProps<{open?:boolean;client?:OrganizationClient}>();const emit=defineEmits<{close:[]}>();
function methodCreated(event:Event){const type=(event as CustomEvent<{id:string;name:string}>).detail;if(type?.id&&!catalog.value.methodTypes.some(t=>t.id===type.id))catalog.value.methodTypes.push(type);}
const route=useRoute();const catalog=ref<OrganizationCatalog>({activityTypes:[],hosts:[],methodTypes:[]});const allowed=ref(false);const controller=new AbortController();
const sidebar=ref<HTMLElement|null>(null);const modal=useOrganizationModal(()=>props.open===true,sidebar,()=>emit('close'),{dismissBackdrop:()=>document.querySelector<HTMLElement>('[data-organization-dismiss-backdrop]')});
const query=computed(()=>normalizeOrganizationQuery(route.query,catalog.value));
function link(values:Record<string,string>){return {path:'/student-work',query:{section:query.value.section,browse:query.value.browse,...values}};}
onMounted(async()=>{window.addEventListener('organization-method-type-created',methodCreated);try{const client=props.client||organizationApi;const access=await client.access(controller.signal);if(!access.allowed||controller.signal.aborted)return;catalog.value=await client.catalog(controller.signal);if(!controller.signal.aborted)allowed.value=true;}catch{allowed.value=false;}});onBeforeUnmount(()=>{controller.abort();window.removeEventListener('organization-method-type-created',methodCreated);});
</script>
<template>
 <aside id="organization-navigation" ref="sidebar" class="organization-navigation topic-navigation" :class="{'organization-navigation--open':open,'is-open':open}" tabindex="-1" @keydown="modal.handleKeydown">
  <button class="topic-navigation__close" aria-label="关闭组织工作导航" @click="$emit('close')">×</button>
  <div class="topic-navigation__heading"><span class="topic-navigation__icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="8" cy="8" r="3"/><path d="M2 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M18 15a5 5 0 0 1 4 5"/></svg></span><div><strong>组织工作传承库</strong><small>学生工作知识空间</small></div></div>
  <nav aria-label="组织工作导航">
   <template v-for="section in ORGANIZATION_SECTIONS" :key="section.id">
    <RouterLink :data-section="section.id" :to="{path:'/student-work',query:{section:section.id}}" class="organization-navigation__section" :aria-current="query.section===section.id?'page':undefined" @click="$emit('close')"><svg viewBox="0 0 24 24" aria-hidden="true"><path v-if="section.id==='plans'" d="M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4"/><path v-else-if="section.id==='methods'" d="M4 5h7v15H4zM13 5h7v15h-7z"/><path v-else-if="section.id==='notices'" d="M4 4h16v13H9l-5 4zM8 8h8M8 12h5"/><path v-else d="M3 4h18v16H3zM3 16l5-5 4 4 4-6 5 7"/></svg>{{section.name}}</RouterLink>
    <div v-if="allowed && query.section===section.id && section.id!=='notices'" class="organization-navigation__tree">
     <template v-if="section.id==='methods'"><RouterLink v-for="type in catalog.methodTypes" :key="type.id" :to="link({methodTypeId:type.id})" :aria-current="query.methodTypeId===type.id?'page':undefined" @click="$emit('close')">{{type.name}}</RouterLink></template>
     <template v-else>
      <div class="organization-navigation__switch"><RouterLink :to="link({browse:'type'})" :aria-current="query.browse==='type'?'page':undefined">活动类型</RouterLink><RouterLink :to="link({browse:'host'})" :aria-current="query.browse==='host'?'page':undefined">主办方</RouterLink></div>
      <template v-if="query.browse==='type'"><RouterLink v-for="type in catalog.activityTypes" :key="type" :to="link({activityType:type})" :aria-current="query.activityType===type?'page':undefined" @click="$emit('close')">{{type}}</RouterLink></template>
      <template v-else><div v-for="host in catalog.hosts" :key="host.id"><RouterLink :to="link({browse:'host',hostId:host.id})" :aria-current="query.hostId===host.id&&!query.departmentId?'page':undefined" @click="$emit('close')">{{host.name}}</RouterLink><div v-if="query.hostId===host.id" class="organization-navigation__departments"><RouterLink v-for="department in host.departments" :key="department.id" :to="link({browse:'host',hostId:host.id,departmentId:department.id})" :aria-current="query.departmentId===department.id?'page':undefined" @click="$emit('close')">{{department.name}}</RouterLink></div></div></template>
     </template>
    </div>
   </template>
  </nav>
 </aside>
</template>
<style scoped>
.organization-navigation__tree { padding: 0 0 10px 9px; }
.organization-navigation__tree a { display: block; padding: 7px 9px; border-radius: 6px; font-size: 11px; line-height: 1.7; color: #6c7d94; text-decoration: none; overflow-wrap: anywhere; }
.organization-navigation__tree a:hover { background: #edf2fa; }
.organization-navigation__tree a[aria-current=page] { color: var(--course-topic-blue); background: var(--course-topic-soft); }
.organization-navigation__departments { padding-left: 12px; }
.organization-navigation__switch { display: flex; gap: 4px; margin: 5px 0; }
.organization-navigation__switch a { font-size: 10px; padding: 4px 7px; }
</style>

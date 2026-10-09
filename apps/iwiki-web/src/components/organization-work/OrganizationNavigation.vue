<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref} from 'vue';
import {useRoute} from 'vue-router';
import CourseBrand from '@/components/course-resources/CourseBrand.vue';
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
 <aside id="organization-navigation" ref="sidebar" class="organization-navigation" :class="{'organization-navigation--open':open}" tabindex="-1" @keydown="modal.handleKeydown">
  <div class="organization-navigation__brand"><CourseBrand/><button class="organization-navigation__close" aria-label="关闭组织工作导航" @click="$emit('close')">×</button></div>
  <div class="organization-navigation__title"><strong>组织工作传承库</strong><small>学生工作知识空间</small></div>
  <nav aria-label="组织工作导航">
   <template v-for="section in ORGANIZATION_SECTIONS" :key="section.id">
    <RouterLink :data-section="section.id" :to="{path:'/student-work',query:{section:section.id}}" class="organization-navigation__section" :aria-current="query.section===section.id?'page':undefined" @click="$emit('close')">{{section.name}}</RouterLink>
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
.organization-navigation{display:flex;flex-direction:column;flex:none;width:224px;height:100dvh;position:sticky;top:0;align-self:flex-start;box-sizing:border-box;background:#fafbfd;border-right:1px solid var(--course-topic-line);z-index:41;font-family:var(--course-topic-font);overflow:auto}.organization-navigation__brand{display:flex;align-items:center;flex:none;height:62px;padding:0 25px;border-bottom:1px solid var(--course-topic-line);background:#fff}.organization-navigation__title{padding:27px 25px 22px}.organization-navigation__title strong{display:block;color:var(--course-topic-ink);font-size:13px}.organization-navigation__title small{display:block;color:var(--course-topic-muted);font-size:10px;margin-top:5px}nav{padding:0 17px 24px}.organization-navigation a{display:block;padding:10px;border-radius:6px;color:#6c7d94;text-decoration:none;font-size:12px;line-height:1.7;overflow-wrap:anywhere}.organization-navigation a:hover{background:#edf2fa}.organization-navigation a[aria-current=page]{color:var(--course-topic-blue);background:var(--course-topic-soft)}.organization-navigation__section{font-weight:600;margin:5px 0}.organization-navigation__tree{padding:0 0 10px 9px}.organization-navigation__tree a{padding:7px 9px;font-size:11px}.organization-navigation__departments{padding-left:12px}.organization-navigation__switch{display:flex;gap:4px;margin:5px 0}.organization-navigation__switch a{font-size:10px;padding:4px 7px}.organization-navigation__close{display:none}.organization-navigation :focus-visible{outline:2px solid var(--course-topic-blue);outline-offset:2px}@media(max-width:900px){.organization-navigation{display:none;position:fixed;inset:0 auto 0 0;width:min(224px,85vw);z-index:50;box-shadow:10px 0 35px #243b5917}.organization-navigation--open{display:flex}.organization-navigation__brand{height:53px;padding:0 17px}.organization-navigation__close{display:block;margin-left:auto;border:0;background:none;font-size:24px;color:var(--course-topic-muted)}}
</style>

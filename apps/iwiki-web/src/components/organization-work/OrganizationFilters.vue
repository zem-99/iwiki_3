<script setup lang="ts">
import {computed} from 'vue';
import type {OrganizationCatalog,OrganizationQuery} from '@/types/organization-work';

const props=defineProps<{query:OrganizationQuery;catalog:OrganizationCatalog}>();
const selectedHost=computed(()=>props.catalog.hosts.find(host=>host.id===props.query.hostId));

// Category changes return to the list, reset the other category dimension,
// and keep the timeline's year selection.
function link(values:Record<string,string>){
 return {path:'/student-work',query:{
  section:props.query.section,browse:props.query.browse,
  ...(props.query.section==='media'&&props.query.year?{year:props.query.year}:{}),
  ...values,
 }};
}
</script>

<template>
 <nav v-if="query.section!=='notices'" class="organization-taxonomy" aria-label="资料分类筛选">
  <div v-if="query.section==='methods'" class="organization-taxonomy__row">
   <span class="organization-taxonomy__label">方法类型</span>
   <div class="organization-taxonomy__options">
    <RouterLink :to="link({})" :aria-current="!query.methodTypeId?'page':undefined">全部方法</RouterLink>
    <RouterLink v-for="type in catalog.methodTypes" :key="type.id" :to="link({methodTypeId:type.id})" :aria-current="query.methodTypeId===type.id?'page':undefined">{{type.name}}</RouterLink>
   </div>
  </div>
  <template v-else>
   <div class="organization-taxonomy__modes">
    <RouterLink :to="link({browse:'type'})" :aria-current="query.browse==='type'?'page':undefined">活动类型</RouterLink>
    <RouterLink :to="link({browse:'host'})" :aria-current="query.browse==='host'?'page':undefined">主办方</RouterLink>
   </div>
   <div v-if="query.browse==='type'" class="organization-taxonomy__row">
    <span class="organization-taxonomy__label">类型</span>
    <div class="organization-taxonomy__options">
     <RouterLink :to="link({browse:'type'})" :aria-current="!query.activityType?'page':undefined">全部类型</RouterLink>
     <RouterLink v-for="type in catalog.activityTypes" :key="type" :to="link({browse:'type',activityType:type})" :aria-current="query.activityType===type?'page':undefined">{{type}}</RouterLink>
    </div>
   </div>
   <template v-else>
    <div class="organization-taxonomy__row">
     <span class="organization-taxonomy__label">主办方</span>
     <div class="organization-taxonomy__options">
      <RouterLink :to="link({browse:'host'})" :aria-current="!query.hostId?'page':undefined">全部主办方</RouterLink>
      <RouterLink v-for="host in catalog.hosts" :key="host.id" :to="link({browse:'host',hostId:host.id})" :aria-current="query.hostId===host.id?'page':undefined">{{host.name}}</RouterLink>
     </div>
    </div>
    <div v-if="selectedHost" class="organization-taxonomy__row">
     <span class="organization-taxonomy__label">部门</span>
     <div class="organization-taxonomy__options">
      <RouterLink :to="link({browse:'host',hostId:selectedHost.id})" :aria-current="!query.departmentId?'page':undefined">全部部门</RouterLink>
      <RouterLink v-for="department in selectedHost.departments" :key="department.id" :to="link({browse:'host',hostId:selectedHost.id,departmentId:department.id})" :aria-current="query.departmentId===department.id?'page':undefined">{{department.name}}</RouterLink>
     </div>
    </div>
   </template>
  </template>
 </nav>
</template>

<style scoped>
.organization-taxonomy { display: grid; gap: 14px; padding-bottom: 22px; margin-bottom: 24px; border-bottom: 1px solid var(--course-topic-line); }
.organization-taxonomy__modes { display: flex; flex-wrap: wrap; gap: 6px; }
.organization-taxonomy__modes a { padding: 7px 14px; color: #52657f; font-size: 13px; font-weight: 500; border-radius: 7px; }
.organization-taxonomy__row { display: grid; grid-template-columns: 60px minmax(0,1fr); align-items: start; gap: 8px; }
.organization-taxonomy__label { padding: 6px 0; color: #7b8aa0; font-size: 12px; line-height: 1.7; }
.organization-taxonomy__options { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; }
.organization-taxonomy__options a { padding: 6px 10px; color: #52657f; font-size: 12px; line-height: 1.7; border-radius: 6px; overflow-wrap: anywhere; }
.organization-taxonomy a:hover { background: var(--course-topic-wash); }
.organization-taxonomy a[aria-current=page] { color: var(--course-topic-blue); background: var(--course-topic-soft); }
@media(max-width:480px) { .organization-taxonomy__row { grid-template-columns: 1fr; gap: 2px; } .organization-taxonomy__label { padding: 0 0 3px; } .organization-taxonomy__options { gap: 5px; } }
</style>

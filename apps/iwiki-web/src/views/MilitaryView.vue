<script setup lang="ts">
import { computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { normalizeMilitaryQuery, militaryRouteQuery } from '@/composables/military/military-route';
import MilitaryPractice from '@/components/military/MilitaryPractice.vue';
import MilitaryPracticeCatalog from '@/components/military/MilitaryPracticeCatalog.vue';
import MilitaryResources from '@/components/military/MilitaryResources.vue';
import '@/components/military/military.css';
const route=useRoute(),router=useRouter(),auth=useAuthStore();
const selection=computed(()=>normalizeMilitaryQuery(route.query));
const accountId=computed(()=>auth.user?.id??'');
watch(()=>route.query,query=>{
  const normalized=militaryRouteQuery(normalizeMilitaryQuery(query));
  if(JSON.stringify(Object.entries(query).sort())!==JSON.stringify(Object.entries(normalized).sort()))void router.replace({path:'/military',query:normalized});
},{immediate:true});
</script>
<template>
  <p v-if="!accountId" class="military-page military-muted" role="status">正在读取登录账号…</p>
  <MilitaryPracticeCatalog v-else-if="selection.section==='overview'||(selection.section==='practice'&&!selection.group)" :account-id="accountId" :selection="selection"/>
  <MilitaryPractice v-else-if="selection.section==='practice'" :account-id="accountId" :selection="selection"/>
  <MilitaryResources v-else :account-id="accountId" :selection="selection"/>
</template>

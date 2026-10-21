<script setup lang="ts">
import { ref, watch } from 'vue';
import { heritageApi } from './api';
import { useHeritageSession } from './store';
import type { ArchivedPerson } from './types';
const props = defineProps<{ person: ArchivedPerson }>();
const emit = defineEmits<{ bound: [person: ArchivedPerson] }>();
const session=useHeritageSession();
const open=ref(false),error=ref(''),busy=ref(false);
let generation=0;
watch(()=>[props.person.id,session.state.user.id,props.person.canBind],()=>{generation++;open.value=false;error.value='';busy.value=false;});
async function claim(){
  if(!props.person.canBind || !props.person.version || busy.value)return;
  const current=++generation;busy.value=true;error.value='';
  try {
    const result=await heritageApi.bindProfile(props.person.id,session.state.user.id,props.person.version);
    if(current===generation){open.value=false;emit('bound',result);await session.loadSession();}
  } catch(cause){if(current===generation)error.value=cause instanceof Error?cause.message:'关联失败，请刷新后重试。';}
  finally{if(current===generation)busy.value=false;}
}
</script>
<template>
  <div v-if="person.canBind" class="profile-binding">
    <button v-if="!open" class="bh-button is-soft" @click="open=true">关联我的履历</button>
    <div v-else>
      <p>将「{{person.name}}」的这份履历归入我的个人足迹，保留全部历史记录。</p>
      <div><button class="bh-button" :disabled="busy" @click="open=false">取消</button><button class="bh-button is-primary" :disabled="busy" @click="claim">{{busy?'正在关联…':'确认关联我的履历'}}</button></div>
      <p v-if="error" class="bh-error" role="alert">{{error}}</p>
    </div>
  </div>
</template>
<style scoped>
.profile-binding{margin-top:18px;font-size:13px}.profile-binding>div{display:grid;gap:12px}.profile-binding>div>div{display:flex;gap:10px;flex-wrap:wrap}
</style>

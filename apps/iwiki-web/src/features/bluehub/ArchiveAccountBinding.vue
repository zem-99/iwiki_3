<script setup lang="ts">
import { ref, watch } from 'vue';
import { heritageApi } from './api';
import type { ArchivedPerson } from './types';
const props = defineProps<{ person: ArchivedPerson }>();
const emit = defineEmits<{ bound: [person: ArchivedPerson] }>();
const open = ref(false), query = ref(''), error = ref(''), busy = ref(false);
const accounts = ref<Array<{id: string; name: string}>>([]);
const chosen = ref<{id: string; name: string}>();
let generation = 0;
watch(() => props.person.id, () => { generation++; open.value=false; query.value=''; accounts.value=[]; chosen.value=undefined; error.value=''; busy.value=false; });
async function search() {
  if (query.value.trim().length < 2 || busy.value) return;
  const current=++generation; busy.value=true; error.value=''; chosen.value=undefined; accounts.value=[];
  try { const result=await heritageApi.profileAccounts(props.person.id,query.value.trim()); if(current===generation) accounts.value=result; }
  catch(cause) { if(current===generation) error.value=cause instanceof Error ? cause.message : '账号搜索失败'; }
  finally { if(current===generation) busy.value=false; }
}
async function bind() {
  if(!chosen.value || busy.value || !props.person.version) return;
  const current=++generation; busy.value=true; error.value='';
  try {
    const result=await heritageApi.bindProfile(props.person.id,chosen.value.id,props.person.version);
    if(current===generation) { open.value=false; emit('bound',result); }
  } catch(cause) { if(current===generation) error.value=cause instanceof Error ? cause.message : '绑定失败，请刷新重试'; }
  finally { if(current===generation) busy.value=false; }
}
</script>
<template>
  <div v-if="person.canBind && !person.linkedUserId" class="profile-binding">
    <button v-if="!open" class="bh-button is-soft" @click="open=true">绑定账号</button>
    <form v-else @submit.prevent="search">
      <label class="bh-field">查找要绑定的账号<input v-model="query" class="bh-input" minlength="2" maxlength="100" placeholder="输入昵称或账号ID" :disabled="busy"></label>
      <button class="bh-button" :disabled="busy || query.trim().length<2">搜索账号</button>
      <ul v-if="accounts.length" class="binding-accounts"><li v-for="account in accounts" :key="account.id"><button type="button" :aria-pressed="chosen?.id===account.id" :disabled="busy" @click="chosen=account"><strong>{{ account.name }}</strong><small>{{ account.id }}</small></button></li></ul>
      <p v-if="chosen">将「{{ person.name }}」与「{{ chosen.name }}」连接，保留现有岗位和全部时间轴记录。</p>
      <button v-if="chosen" type="button" class="bh-button is-primary" :disabled="busy" @click="bind">确认绑定</button>
      <button type="button" class="bh-button" :disabled="busy" @click="open=false">取消</button>
      <p v-if="error" class="bh-error" role="alert">{{ error }}</p>
    </form>
  </div>
</template>
<style scoped>
.profile-binding{margin-top:18px;font-size:12px}.profile-binding form{display:grid;gap:10px}.binding-accounts{list-style:none;padding:0;margin:0;display:grid;gap:6px;max-height:210px;overflow:auto}.binding-accounts button{width:100%;text-align:left;background:white;border:1px solid var(--bh-line);padding:9px;border-radius:7px;cursor:pointer}.binding-accounts button[aria-pressed=true]{border-color:var(--bh-blue)}.binding-accounts small{display:block;color:var(--bh-muted);overflow-wrap:anywhere;margin-top:4px}
</style>

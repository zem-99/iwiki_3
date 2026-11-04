<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { OrganizationAccessRequest, OrganizationClient } from '@/types/organization-work';

const props = defineProps<{client: OrganizationClient}>();
const emit = defineEmits<{granted: []}>();
const application = ref<OrganizationAccessRequest|null>(null);
const message = ref(''), error = ref(''), loading = ref(true), busy = ref(false), loaded = ref(false);
async function load() {
  loading.value = true;
  error.value = '';
  try { application.value = await props.client.ownAccessRequest(); loaded.value = true; }
  catch (e) { error.value = e instanceof Error ? e.message : '申请状态加载失败'; }
  finally { loading.value = false; }
}
onMounted(load);
async function submit() {
  if (busy.value || application.value?.status === 'pending') return;
  busy.value = true; error.value = '';
  try { application.value = await props.client.requestAccess(message.value.trim()); }
  catch (e) { error.value = e instanceof Error ? e.message : '申请提交失败，请重试'; }
  finally { busy.value = false; }
}
async function refresh() {
  if (busy.value) return;
  busy.value = true; error.value = '';
  try {
    if ((await props.client.access()).allowed) emit('granted');
    else await load();
  } catch (e) { error.value = e instanceof Error ? e.message : '检查失败，请重试'; }
  finally { busy.value = false; }
}
</script>
<template>
  <div class="organization-access-request">
    <p>组织库需要成员认证。申请由 iWiki 管理员审批，通过后可浏览、上传和维护资料。</p>
    <p v-if="loading" role="status">正在查询申请状态…</p>
    <template v-else-if="loaded">
      <p v-if="application?.status === 'pending'" role="status">申请已提交，等待管理员审批。</p>
      <form v-else @submit.prevent="submit">
        <p v-if="application?.status === 'rejected'">上次申请未通过，可补充说明后重新申请。</p>
        <p v-else-if="application?.status === 'approved'">之前的申请已通过，当前成员权限已失效，可重新申请。</p>
        <label>申请说明（选填）<textarea v-model="message" aria-label="申请说明" maxlength="500" rows="3" placeholder="例如：所属组织、部门及使用需求" :disabled="busy" /></label>
        <button type="submit" class="primary" :disabled="busy">{{busy ? '正在处理…' : '申请访问'}}</button>
      </form>
      <button type="button" :disabled="busy" @click="refresh">检查审批结果</button>
    </template>
    <p v-if="error" role="alert">{{error}} <button v-if="!loaded" type="button" :disabled="loading" @click="load">重新加载申请状态</button></p>
  </div>
</template>
<style scoped>
.organization-access-request{max-width:520px;margin:0 auto;text-align:left}p{line-height:1.7}form{display:grid;gap:14px;margin:20px 0}label{display:grid;gap:8px}textarea{box-sizing:border-box;max-width:100%;width:100%;padding:10px;border:1px solid var(--iwiki-border);border-radius:6px;background:var(--iwiki-card);color:var(--iwiki-fg);font:inherit;resize:vertical}button{justify-self:start}[role=alert]{color:#b52824}
</style>

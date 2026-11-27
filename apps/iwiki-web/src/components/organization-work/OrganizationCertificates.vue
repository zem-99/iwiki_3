<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { organizationApi } from '@/services/organization-work/api';
import type { OrganizationAccessRequest, OrganizationMember, OrganizationClient } from '@/types/organization-work';

const props = defineProps<{client?: OrganizationClient}>();
const client = props.client || organizationApi;
const members = ref<OrganizationMember[]>([]), requests = ref<OrganizationAccessRequest[]>([]);
const query = ref(''), loading = ref(true), saving = ref(''), error = ref('');
const filtered = computed(() => members.value.filter(m => `${m.name} ${m.oauthId || ''} ${m.id}`.includes(query.value.trim())));
const pending = computed(() => requests.value.filter(r => r.status === 'pending'));
const history = computed(() => requests.value.filter(r => r.status !== 'pending'));
const date = (value: string) => new Date(value).toLocaleString('zh-CN');
async function refresh() {
  loading.value = true; error.value = '';
  try { const result = await Promise.all([client.members(), client.accessRequests()]); members.value = result[0]; requests.value = result[1]; }
  catch (e) { error.value = e instanceof Error ? e.message : '加载失败，请重试'; }
  finally { loading.value = false; }
}
onMounted(refresh);
async function change(member: OrganizationMember) {
  if (saving.value) return;
  saving.value = member.id; error.value = '';
  try { await client.certify(member.id, !member.enabled); await refresh(); }
  catch (e) { error.value = e instanceof Error ? e.message : '保存失败'; }
  finally { saving.value = ''; }
}
async function decide(application: OrganizationAccessRequest, decision: 'approve'|'reject') {
  if (saving.value) return;
  saving.value = application.id; error.value = '';
  try {
    const updated = await client.decideAccessRequest(application.id, decision);
    requests.value = requests.value.map(r => r.id === updated.id ? updated : r);
    await refresh();
  } catch (e) { error.value = e instanceof Error ? e.message : '审批失败，请刷新后重试'; }
  finally { saving.value = ''; }
}
</script>
<template>
  <section class="organization-certificates">
    <h2>组织库申请与成员认证</h2>
    <p>认证成员可浏览、上传和维护组织工作资料。申请仅由 iWiki 管理员审批。</p>
    <p v-if="error" role="alert">{{error}}</p>
    <button type="button" :disabled="loading || !!saving" @click="refresh">刷新列表</button>
    <p v-if="loading" role="status">加载中…</p>
    <section aria-label="组织库待审批申请">
      <h3>待审批申请（{{pending.length}}）</h3>
      <p v-if="!loading && !pending.length">暂无待审批申请</p>
      <ul><li v-for="application in pending" :key="application.id" class="application">
        <div><strong>{{application.userName}}</strong><small>账号：{{application.userId}}</small><time :datetime="application.createdAt">{{date(application.createdAt)}}</time><p>{{application.message || '未填写申请说明'}}</p></div>
        <div class="actions"><button type="button" :disabled="!!saving || loading" :aria-label="`通过 ${application.userName} 的申请`" @click="decide(application, 'approve')">通过申请</button><button type="button" :disabled="!!saving || loading" :aria-label="`拒绝 ${application.userName} 的申请`" @click="decide(application, 'reject')">拒绝申请</button></div>
      </li></ul>
    </section>
    <details v-if="history.length"><summary>最近审批记录（{{history.length}}）</summary><ul><li v-for="application in history" :key="application.id"><div><strong>{{application.userName}} · {{application.status === 'approved' ? '已通过' : '未通过'}}</strong><small>账号：{{application.userId}} · 申请于 {{date(application.createdAt)}}</small><small v-if="application.decidedAt">{{date(application.decidedAt)}} · 处理人：{{application.decidedBy}}</small><p>{{application.message}}</p></div></li></ul></details>
    <h3>成员认证</h3>
    <label>查找成员<input v-model="query" type="search" placeholder="姓名或用户 ID"></label>
    <p v-if="!loading && !filtered.length">暂无成员</p>
    <ul><li v-for="member in filtered" :key="member.id"><span><strong>{{member.name}}</strong><small>{{member.oauthId || member.id}}</small></span><span>{{member.enabled ? '已认证' : '未认证'}}</span><button type="button" :disabled="!!saving || loading" :aria-label="`${member.enabled ? '撤销' : '认证'} ${member.name}`" @click="change(member)">{{saving === member.id ? '保存中…' : member.enabled ? '撤销认证' : '认证成员'}}</button></li></ul>
  </section>
</template>
<style scoped>
.organization-certificates{font-size:14px;color:var(--iwiki-fg)}h2{font-size:18px;margin:0 0 12px}h3{font-size:16px;margin:24px 0 12px}p,small,time{color:var(--iwiki-muted)}label{display:flex;align-items:center;gap:12px;flex-wrap:wrap}input{box-sizing:border-box;max-width:100%;padding:8px 12px;border:1px solid var(--iwiki-border);border-radius:5px}ul{padding:0;list-style:none}li{display:flex;gap:18px;align-items:center;flex-wrap:wrap;border-bottom:1px solid var(--iwiki-border);padding:12px 0}li>span:first-child,.application>div:first-child{flex:1;min-width:160px}.application p{white-space:pre-wrap;overflow-wrap:anywhere}.actions{display:flex;flex-wrap:wrap;gap:8px}strong,small,time{display:block;overflow-wrap:anywhere}small,time{margin-top:4px}button{border:1px solid var(--iwiki-border);min-height:44px;padding:8px 12px;background:var(--iwiki-card);border-radius:5px;color:var(--iwiki-primary);cursor:pointer}button:disabled{opacity:.55;cursor:default}summary{cursor:pointer}[role=alert]{color:#b52824}
</style>

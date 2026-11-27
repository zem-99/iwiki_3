<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { HeritageApiError, formatDate, heritageApi, nameColor } from './api';
import { useHeritageSession } from './store';
import { departmentLeaderLabel, departmentPath } from './department-path';
import { ROLE_LABEL } from './types';
import type { Application, Membership, PersonalProfile } from './types';

const session = useHeritageSession();
const route = useRoute();
const profile = ref<PersonalProfile>();
const pending = ref<Application[]>([]);
const loading = ref(false);
const error = ref('');
const notice = ref('');
const actionBusy = ref('');
const nameForm = reactive({ admissionYear: '' as number | '', name: '', editing: false, busy: false });
const leaving = ref<Membership>();
const leaveDialog = ref<HTMLDialogElement>();
let generation = 0;
const view = computed(() => typeof route.query.view === 'string' ? route.query.view : 'home');
const memberships = computed(() => profile.value?.memberships ?? session.state.memberships);
const active = computed(() => memberships.value.filter(item => !item.endedAt));
const historical = computed(() => memberships.value.filter(item => item.endedAt).sort((a,b) => (b.endedAt || '').localeCompare(a.endedAt || '')));
const applications = computed(() => profile.value?.applications ?? session.state.applications);
const displayName = computed(() => profile.value?.realName || session.state.realName || '请填写真实姓名');
const hasManagement = computed(() => session.state.isTeacher || session.state.isPlatformAdmin || session.state.memberships.filter(item => !item.endedAt).some(item => item.role !== 'member'));
const admissionYears = computed(() => [...new Set([...Array.from({length:10},(_,i)=>new Date().getFullYear()-i),...(profile.value?.admissionYear?[profile.value.admissionYear]:[])])].sort((a,b)=>b-a));
const statusLabels = {pending:'待审批',approved:'已通过',rejected:'未通过'};

function position(item: Pick<Membership, 'role' | 'departmentId'> & { positionTitle?: string }) {
  if (item.positionTitle) return item.positionTitle;
  return item.role === 'department_leader' ? departmentLeaderLabel(session.state.departments,item.departmentId) : ROLE_LABEL[item.role];
}
function scopeLabel(item: Pick<Membership, 'organizationId' | 'departmentId'>) {
  return [session.organizationName(item.organizationId),departmentPath(session.state.departments,item.departmentId)].filter(Boolean).join(' / ');
}
async function load() {
  const current = ++generation;
  loading.value = true; error.value = ''; profile.value = undefined; pending.value = [];
  try {
    if (!session.state.loaded) await session.loadSession();
    if (current !== generation) return;
    const [mine, approvals] = await Promise.all([heritageApi.profile(),heritageApi.listApplications()]);
    if (current !== generation) return;
    profile.value = mine; pending.value = approvals; nameForm.name = mine.realName; nameForm.admissionYear = mine.admissionYear ?? "";
    void session.refreshPendingApprovalCount();
  } catch (cause) { if(current===generation) error.value = cause instanceof Error ? cause.message : '个人信息载入失败，请重试。'; }
  finally { if(current===generation) loading.value = false; }
}
async function saveName() {
  if(nameForm.busy) return;
  const name = nameForm.name.trim();
  if(!name || name.length>50) {error.value='请填写真实姓名，长度不超过 50 个字。';return;}
  const current = generation;
  nameForm.busy=true; error.value='';notice.value='';
  try {
    const saved = await heritageApi.saveProfile(name,nameForm.admissionYear===''?null:Number(nameForm.admissionYear));
    if(current!==generation) return;
    profile.value=saved; session.state.realName=saved.realName;session.state.admissionYear=saved.admissionYear??null;nameForm.editing=false;
    notice.value='个人信息已保存。';
  } catch(cause) {if(current===generation)error.value=cause instanceof Error?cause.message:'保存失败，请重试。';}
  finally {nameForm.busy=false;}
}
async function decide(application: Application,decision: 'approved'|'rejected') {
  if(actionBusy.value) return;
  const current = generation;actionBusy.value=application.id;error.value='';notice.value='';
  try {
    await heritageApi.decideApplication(application.id,{decision,expectedVersion:application.version});
    if(current!==generation)return;
    await session.loadSession();
    await load();notice.value=decision==='approved'?'申请已通过，相关权限已同步更新。':'申请已拒绝。';
  } catch(cause) {
    if(current!==generation)return;
    const message=cause instanceof Error?cause.message:'处理失败，请刷新后重试。';
    if(cause instanceof HeritageApiError && cause.status===409) {
      const refreshGeneration=generation+1;
      await load();
      if(refreshGeneration!==generation)return;
    }
    error.value=message;
  }
  finally {actionBusy.value='';}
}
async function askLeave(membership: Membership) {
  leaving.value=membership;
  await nextTick();leaveDialog.value?.showModal();
}
function cancelLeave() {if(!actionBusy.value){leaveDialog.value?.close();leaving.value=undefined;}}
async function requestLeave() {
  if(!leaving.value || actionBusy.value)return;
  const selected=leaving.value;const current=generation;actionBusy.value=selected.id;error.value='';notice.value='';
  try {
    await heritageApi.leaveMembership(selected.id);
    if(current!==generation)return;
    leaveDialog.value?.close();leaving.value=undefined;
    await load();notice.value='退出申请已提交，通过后结束这份任职及其权限。';
  } catch(cause){if(current===generation)error.value=cause instanceof Error?cause.message:'提交失败，请重试。';}
  finally {actionBusy.value='';}
}
watch(()=>[session.state.loaded,session.state.user.id,session.state.isTeacher,session.state.isPlatformAdmin,JSON.stringify(session.state.memberships)],()=>{if(session.state.loaded)void load();},{immediate:true});
onBeforeUnmount(()=>{generation++;leaveDialog.value?.close();});
</script>

<template>
  <div class="profile-page">
    <header class="bh-section-head"><div><h1 class="bh-heading">个人主页</h1><p>管理个人信息、组织任职与申请。</p></div><button class="bh-button" :disabled="loading" @click="load">刷新</button></header>
    <p v-if="error" class="bh-error" role="alert">{{error}}</p>
    <p v-if="notice" class="bh-toast" role="status">{{notice}}</p>
    <p v-if="loading" role="status">正在载入个人信息…</p>
    <template v-else>
      <section class="bh-card profile-identity" aria-label="个人信息">
        <span class="profile-avatar" :style="{background:nameColor(displayName)}">{{profile?.realName?.slice(-2) || '我'}}</span>
        <div class="profile-identity-main"><h2>{{displayName}}</h2><p>{{session.state.isTeacher?'指导教师 · ':''}}{{active.length}} 份当前任职</p>
          <p>入学年级：{{profile?.admissionYear?`${profile.admissionYear}级`:'未填写'}}</p><p class="profile-account">我的登录账号：{{session.state.user.name}}</p>
        </div>
        <RouterLink v-if="hasManagement && session.state.pendingApprovalCount" class="bh-button profile-review-shortcut" :to="{name:'bluehub-profile',query:{view:'review'}}">待审批 <span class="bh-notification-badge" :aria-label="`${session.state.pendingApprovalCount} 条待审批`">{{session.state.pendingApprovalCount}}</span></RouterLink>
        <button v-if="!nameForm.editing" class="bh-button is-soft" @click="nameForm.editing=true">编辑个人信息</button>
        <form v-else class="profile-name-form" @submit.prevent="saveName"><label class="bh-field">真实姓名<input v-model="nameForm.name" class="bh-input" required maxlength="50" autocomplete="name" :disabled="nameForm.busy"></label><label class="bh-field">入学年级<select v-model="nameForm.admissionYear" class="bh-input" aria-label="入学年级" :disabled="nameForm.busy"><option value="">未填写</option><option v-for="year in admissionYears" :key="year" :value="year">{{year}}级</option></select><small>入学年份，与任职学年分别记录。</small></label><div><button type="button" class="bh-button" :disabled="nameForm.busy" @click="nameForm.editing=false">取消</button><button class="bh-button is-primary" :disabled="nameForm.busy">保存个人信息</button></div></form>
      </section>

      <template v-if="view==='home'">
        <nav class="profile-actions" aria-label="个人事务">
          <RouterLink class="bh-card profile-action" :to="{name:'bluehub-join'}"><strong>加入组织或部门 <span>↗</span></strong><p>申请新的任职，保留现有身份。</p></RouterLink>
          <RouterLink class="bh-card profile-action" :to="{name:'bluehub-join',query:{role:'organization_leader'}}"><strong>申请负责人权限 <span>↗</span></strong><p>选择组织、部门或子部门的负责人岗位。</p></RouterLink>
          <RouterLink class="bh-card profile-action" :to="{name:'bluehub-profile',query:{view:'requests'}}"><strong>我的申请 <span>{{applications.filter(a=>a.status==='pending').length || '↗'}}</span></strong><p>查看加入、提权和退出的审批进度。</p></RouterLink>
          <RouterLink class="bh-card profile-action" :to="{name:'bluehub-profile',query:{view:'leave'}}"><strong>申请退出 <span>↗</span></strong><p>选择要结束的任职，向负责人提交申请。</p></RouterLink>
          <RouterLink v-if="hasManagement" class="bh-card profile-action" :to="{name:'bluehub-profile',query:{view:'review'}}"><strong>审批申请 <span v-if="session.state.pendingApprovalCount" class="bh-notification-badge" :aria-label="`${session.state.pendingApprovalCount} 条待审批`">{{session.state.pendingApprovalCount}}</span><span v-else>↗</span></strong><p>处理职责范围内的申请。</p></RouterLink>
        </nav>
        <section class="profile-section"><h2>我的任职</h2><div v-if="!active.length" class="bh-empty">你还没有当前任职，可以先申请加入组织。</div><div v-else class="profile-appointments"><article v-for="item in active" :key="item.id" class="bh-card"><span class="bh-tag">{{position(item)}}</span><h3>{{scopeLabel(item)}}</h3><p>加入时间：{{formatDate(item.startedAt)}}</p><RouterLink class="bh-button is-soft" :to="{name:'bluehub-atlas',params:{orgId:item.organizationId},query:item.departmentId?{department:item.departmentId}:{}}">进入组织</RouterLink> <RouterLink class="bh-button" :to="{name:'bluehub-person',params:{userId:session.state.user.id},query:{org:item.organizationId,membership:item.id}}">我的足迹</RouterLink></article></div></section>
        <section v-if="historical.length" class="profile-section" aria-label="历史任职"><h2>历史任职</h2><div class="profile-appointments"><article v-for="item in historical" :key="item.id" class="bh-card"><span class="bh-tag">已结束 · {{position(item)}}</span><h3>{{scopeLabel(item)}}</h3><p>{{formatDate(item.startedAt)}} — {{formatDate(item.endedAt!)}}</p><RouterLink class="bh-button is-soft" :to="{name:'bluehub-person',params:{userId:session.state.user.id},query:{org:item.organizationId,membership:item.id}}">回看历史足迹</RouterLink></article></div></section>
      </template>

      <template v-else>
        <RouterLink class="profile-back" :to="{name:'bluehub-profile'}">← 返回个人主页</RouterLink>
        <section v-if="view==='leave'" class="profile-section"><h2>申请退出任职</h2><p>退出需要负责人审批，通过后取消这份任职对应的权限，保留历史记录。</p><div v-if="!active.length" class="bh-empty">暂无可以退出的当前任职。</div><article v-for="item in active" :key="item.id" class="bh-card profile-request"><div><h3>{{scopeLabel(item)}}</h3><p>{{position(item)}} · {{formatDate(item.startedAt)}} 加入</p></div><button class="bh-button" :data-leave-membership="item.id" :disabled="Boolean(actionBusy)||applications.some(a=>a.kind==='leave'&&a.membershipId===item.id&&a.status==='pending')" @click="askLeave(item)">{{applications.some(a=>a.kind==='leave'&&a.membershipId===item.id&&a.status==='pending')?'退出审批中':'申请退出'}}</button></article></section>
        <section v-else-if="view==='review'" class="profile-section"><h2>待我审批 <small>{{pending.length}}</small></h2><div v-if="!pending.length" class="bh-empty">暂无需要你审批的申请。</div><article v-for="item in pending" :key="item.id" class="bh-card profile-request"><div><h3>{{item.applicantName || item.name || '未填写姓名'}}</h3><p>{{item.kind==='leave'?'申请退出':'申请加入 / 任职'}} · {{scopeLabel(item)}}</p><p>{{position(item)}} · {{item.admissionYear?`${item.admissionYear}级`:'未填写入学年级'}} · {{formatDate(item.createdAt)}}</p></div><div class="profile-request-actions"><button class="bh-button" :disabled="Boolean(actionBusy)" @click="decide(item,'rejected')">拒绝</button><button class="bh-button is-primary" :disabled="Boolean(actionBusy)" @click="decide(item,'approved')">通过</button></div></article></section>
        <section v-else class="profile-section"><h2>我的申请</h2><div v-if="!applications.length" class="bh-empty">暂无申请记录。</div><article v-for="item in applications" :key="item.id" class="bh-card profile-request"><div><h3>{{scopeLabel(item)}}</h3><p>{{item.kind==='leave'?'退出':'加入 / 任职'}} · {{position(item)}} · {{formatDate(item.createdAt)}}</p></div><span class="bh-tag" :data-status="item.status">{{statusLabels[item.status]}}</span></article></section>
      </template>
    </template>
    <Teleport v-if="leaving" to="body"><dialog ref="leaveDialog" class="profile-confirm" aria-modal="true" aria-labelledby="leave-title" @cancel.prevent="cancelLeave"><h2 id="leave-title">确认申请退出？</h2><p>{{scopeLabel(leaving)}} · {{position(leaving)}}</p><p>审批通过后，这份任职及其负责人权限将被取消。其他任职和历史工作记录会保留。</p><p v-if="error" class="bh-error" role="alert">{{error}}</p><footer><button class="bh-button" :disabled="Boolean(actionBusy)" @click="cancelLeave">取消</button><button class="bh-button is-primary" :disabled="Boolean(actionBusy)" @click="requestLeave">确认申请退出</button></footer></dialog></Teleport>
  </div>
</template>

<style scoped>
.profile-page{max-width:1180px;margin:0 auto}.profile-identity{display:flex;align-items:center;gap:22px;flex-wrap:wrap;margin:25px 0}.profile-avatar{width:68px;height:68px;border-radius:18px;display:grid;place-items:center;color:white;font-size:24px;font-weight:600;flex-shrink:0}.profile-identity-main{flex:1;min-width:160px}.profile-identity h2{font-size:24px}.profile-identity p,.profile-request p,.profile-appointments p,.profile-section>p{font-size:13px;color:var(--bh-muted);margin-top:7px}.profile-account{font-size:12px!important}.profile-actions,.profile-appointments{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:16px}.profile-action{display:block;transition:border-color .15s,background .15s}.profile-action:hover{border-color:var(--bh-blue);background:#f6f9ff}.profile-action strong{display:flex;justify-content:space-between;gap:12px;font-size:16px}.profile-action strong span:not(.bh-notification-badge){color:var(--bh-blue)}.profile-review-shortcut{display:inline-flex;align-items:center;gap:8px}.profile-action p{font-size:13px;color:var(--bh-muted);margin-top:10px}.profile-section{margin-top:30px}.profile-section>h2{font-size:20px;margin-bottom:16px}.profile-section h2 small{font-size:13px;color:var(--bh-muted);margin-left:8px}.profile-appointments h3{font-size:16px;margin-top:12px}.profile-appointments a{margin-top:18px}.profile-request{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-top:12px}.profile-request h3{font-size:16px;overflow-wrap:anywhere}.profile-request-actions,.profile-name-form>div{display:flex;gap:10px}.profile-name-form{display:grid;gap:10px;width:100%}.profile-back{display:inline-block;color:var(--bh-blue)!important;margin-top:14px}.profile-confirm{position:fixed;inset:0;margin:auto;width:min(480px,calc(100vw - 32px));max-height:calc(100dvh - 32px);overflow:auto;border:1px solid #ccd8e5;border-radius:14px;padding:24px;background:white;color:#20324d;box-shadow:0 24px 80px #142b4040;font:14px/1.7 var(--course-topic-font,system-ui)}.profile-confirm::backdrop{background:#142b4060}.profile-confirm p{margin:14px 0}.profile-confirm footer{display:flex;justify-content:flex-end;gap:10px;margin-top:22px}.profile-confirm button{border:1px solid #ccd8e5;background:#fff;padding:10px 16px;border-radius:8px;font:inherit;cursor:pointer}.profile-confirm button.is-primary{background:#2864df;color:white;border-color:#2864df}.profile-confirm button:focus-visible{outline:3px solid #2864df99;outline-offset:3px}.profile-confirm button:disabled{opacity:.5}.profile-request [data-status=pending]{color:#8a6116;background:#fff8ea}.profile-request [data-status=approved]{color:#1c6951;background:#e8f4ee}.profile-request [data-status=rejected]{color:#9e3a30;background:#fff0ed}@media(max-width:600px){.profile-identity{gap:14px}.profile-request{align-items:flex-start;flex-direction:column}.profile-request-actions{align-self:flex-end}}
</style>

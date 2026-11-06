<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { departmentPath } from './department-path';
import { HeritageApiError, heritageApi, formatDate } from './api';
import { useHeritageSession } from './store';
import { ROLE_LABEL } from './types';
import type { Application, Role } from './types';

const session = useHeritageSession();
const route = useRoute();
const gradeId = ref('');

const form = reactive({
  organizationId: '',
  departmentId: '',
  role: 'member' as Role | 'subdepartment_leader',
  positionTitle: '',
  applicantName: '',
  admissionYear: '' as number | '',
  busy: false,
  error: '',
  success: '',
});
const refreshing = ref(false);

const admissionYears = computed(() => [...new Set([...Array.from({length:10},(_,i)=>new Date().getFullYear()-i),...(session.state.admissionYear?[session.state.admissionYear]:[])])].sort((a,b)=>b-a));
const organizations = computed(() => session.state.organizations);
const classPositions = ['班长','团支书','副班长','学习委员','组织委员','文娱委员','体育委员','生活委员'];
const isClasses = computed(() => form.organizationId==='classes' || organizations.value.find(item=>item.id===form.organizationId)?.name==='行政班');
const departments = computed(() => {
  const nodes=session.departmentsOf(form.organizationId);
  const presidium=new Set(nodes.filter(item=>form.organizationId==='student-union'&&(item.id==='union-presidium'||item.name==='主席团')).map(item=>item.id));
  return nodes.filter(item=>!presidium.has(item.id)).map(item=>presidium.has(item.parentId??'')?{...item,parentId:null}:item);
});
const grades = computed(() => departments.value.filter(item=>!item.parentId));
const needsClass = computed(() => isClasses.value);
const applicationRole = computed<Role>(() => isClasses.value ? form.positionTitle ? 'department_leader' : 'member' : form.role==='subdepartment_leader'?'department_leader':form.role);
const approvalHint = computed(() => applicationRole.value==='member' ? '成员申请由对应负责人审批。' : applicationRole.value==='department_leader' ? '部门负责人申请由本组织负责人、指导老师或平台管理员审批。' : '组织负责人申请由指导老师或平台管理员审批。');
const departmentOptions = computed(() => departments.value.filter(item => {
  if(needsClass.value) return item.parentId===gradeId.value;
  if(form.role==='department_leader') return !item.parentId;
  if(form.role==='subdepartment_leader') return Boolean(item.parentId);
  return true;
}));
/** 部门负责人必须选部门；组织负责人不选部门；成员可选组织级。 */
const needsDepartment = computed(() => (form.role === 'department_leader' || form.role === 'subdepartment_leader'));
const departmentOptional = computed(() => form.role === 'member' && !isClasses.value);
watch(()=>form.organizationId,()=>{form.departmentId='';gradeId.value='';form.positionTitle='';});
watch(()=>form.role,()=>{form.departmentId='';gradeId.value='';});
watch(()=>form.positionTitle,()=>{if(isClasses.value){form.departmentId='';gradeId.value='';}});
watch(gradeId,()=>{form.departmentId='';});
watch(()=>session.state.admissionYear,year=>{if(!form.admissionYear&&year)form.admissionYear=year;},{immediate:true});
watch(()=>session.state.realName,name=>{if(!form.applicantName)form.applicantName=name;},{immediate:true});
watch(()=>[route.query.role,route.query.org],()=>{
  if(['member','department_leader','subdepartment_leader','organization_leader'].includes(String(route.query.role))) form.role=String(route.query.role) as typeof form.role;
  if(typeof route.query.org==='string')form.organizationId=route.query.org;
},{immediate:true});
onMounted(()=>void refreshSession());

const myApplications = computed(() => session.state.applications);

async function refreshSession() {
  refreshing.value = true;
  try {
    await session.loadSession();
  } finally {
    refreshing.value = false;
  }
}

async function submit() {
  if (form.busy) return;
  form.error = '';
  form.success = '';
  if (!form.organizationId) {
    form.error = '请选择要加入的组织。';
    return;
  }
  if ((needsDepartment.value || needsClass.value) && !form.departmentId) {
    form.error = needsClass.value ? '请选择班级所属年级和班级。' : '申请部门负责人必须选择具体部门。';
    return;
  }
  if (applicationRole.value !== 'organization_leader' && form.departmentId && !departmentOptions.value.some(item=>item.id===form.departmentId)) {
    form.error = '所选部门已变更，请重新选择。';
    return;
  }
  const name = form.applicantName.trim();
  if (!name || name.length > 50) {
    form.error = !name ? '请填写真实姓名。' : '姓名不能超过 50 个字。';
    return;
  }
  if (!Number.isInteger(form.admissionYear) || Number(form.admissionYear)<1900 || Number(form.admissionYear)>2200) {
    form.error = '请选择入学年级。';
    return;
  }
  form.busy = true;
  try {
    await heritageApi.submitApplication({
      organizationId: form.organizationId,
      departmentId: applicationRole.value === 'organization_leader' || !form.departmentId ? null : form.departmentId,
      role: applicationRole.value,
      positionTitle: form.positionTitle.trim(),
      applicantName: name,
      admissionYear: Number(form.admissionYear),
    });
    form.success = `申请已提交。${approvalHint.value}你可以继续申请其他部门或职务。`;
    form.departmentId = '';
    await refreshSession();
  } catch (cause) {
    form.error = cause instanceof HeritageApiError && cause.status === 409
      ? '你已有相同的待审申请或有效任职，无需重复提交。'
      : cause instanceof Error ? cause.message : '提交失败，请重试。';
  } finally {
    form.busy = false;
  }
}

const statusLabel: Record<Application['status'], string> = {
  pending: '待审批',
  approved: '已通过',
  rejected: '未通过',
};
</script>

<template>
  <div class="join-page">
    <header class="library-heading">
      <div>
        <p class="bh-eyebrow">Join An Organization</p>
        <h1 class="bh-heading">申请加入组织</h1>
        <p class="bh-lead">选择组织和岗位，填写真实姓名和入学年级后提交申请。你可以同时加入多个组织或部门。</p>
      </div>
    </header>

    <div class="join-layout">
      <section class="join-form bh-card" aria-label="申请表单">
        <form @submit.prevent="submit">
          <label class="bh-field">
            选择组织
            <!-- 校验统一交给 submit()：自定义错误信息比浏览器原生气泡更明确 -->
            <select v-model="form.organizationId" class="bh-input">
              <option value="" disabled>选择组织</option>
              <option v-for="org in organizations" :key="org.id" :value="org.id">{{ org.name }}</option>
            </select>
          </label>
          <p v-if="form.organizationId" class="join-org-desc">{{ organizations.find(org => org.id === form.organizationId)?.description }}</p>
          <label class="bh-field">
            申请职务
            <select v-if="isClasses" v-model="form.positionTitle" class="bh-input">
              <option value="">成员</option>
              <option v-for="position in classPositions" :key="position" :value="position">{{position}}</option>
            </select>
            <select v-else v-model="form.role" class="bh-input">
              <option value="member">成员</option>
              <option value="department_leader">部门负责人</option>
              <option value="subdepartment_leader">子部门负责人</option>
              <option value="organization_leader">组织负责人</option>
            </select>
          </label>
          <p class="join-org-desc">{{approvalHint}}</p>
          <label v-if="needsClass" class="bh-field">班级所属年级
            <select v-model="gradeId" class="bh-input" aria-label="班级所属年级" :disabled="!form.organizationId"><option value="" disabled>选择班级所属年级</option><option v-for="grade in grades" :key="grade.id" :value="grade.id">{{grade.name}}</option></select>
          </label>
          <label v-if="needsClass || form.role !== 'organization_leader'" class="bh-field">
            {{needsClass?'班级':(isClasses?'班级所属年级':'部门')}}{{ departmentOptional ? '（可选）' : '' }}
            <select v-model="form.departmentId" class="bh-input" :disabled="!form.organizationId || (needsClass && !gradeId)">
              <option value="" :disabled="!departmentOptional">{{ departmentOptional ? '组织级（不分部门）' : '选择部门' }}</option>
              <option v-for="dept in departmentOptions" :key="dept.id" :value="dept.id">{{ needsClass?dept.name:departmentPath(departments,dept.id) }}</option>
            </select>
          </label>
          <label class="bh-field">
            真实姓名（必填，展示在组织名录）
            <input v-model="form.applicantName" class="bh-input" maxlength="50" required autocomplete="name" placeholder="填写你的真实姓名">
          </label>
          <label class="bh-field">入学年级（必填）
            <select v-model="form.admissionYear" class="bh-input" aria-label="入学年级" required><option value="" disabled>选择入学年级</option><option v-for="year in admissionYears" :key="year" :value="year">{{year}}级</option></select>
            <small>填写入学年份，与任职学年和班级选择分别记录。</small>
          </label>
          <label v-if="!isClasses" class="bh-field">岗位名称（可选）
            <input v-model="form.positionTitle" class="bh-input" maxlength="100" placeholder="例如：主席、副主席、部长">
          </label>
          <p v-if="form.error" class="bh-error" role="alert">{{ form.error }}</p>
          <p v-if="form.success" class="bh-toast" role="status">{{ form.success }}</p>
          <button type="submit" class="bh-button is-primary" :disabled="form.busy">{{ form.busy ? '正在提交…' : '提交申请' }}</button>
        </form>
      </section>

      <section class="join-status" aria-label="我的申请">
        <div class="bh-section-head">
          <div><h2>我的申请</h2><p>审批通过后任职立即生效；同一事务内完成，不会出现半通过状态。</p></div>
          <button class="bh-button is-soft" :disabled="refreshing" @click="refreshSession">{{ refreshing ? '刷新中…' : '刷新' }}</button>
        </div>
        <div v-if="!myApplications.length" class="bh-empty">
          <h2>还没有申请记录</h2>
          <p>提交第一份申请后，这里会显示审批进度。</p>
        </div>
        <ul v-else class="join-list">
          <li v-for="application in myApplications" :key="application.id" :data-status="application.status">
            <div class="join-info">
              <strong>{{ session.organizationName(application.organizationId) }} · {{ application.role === 'organization_leader' ? '组织级' : (application.departmentId ? session.departmentName(application.departmentId) : '组织级') }} {{ application.positionTitle || ROLE_LABEL[application.role] }}</strong>
              <small>申请姓名：{{ application.applicantName || application.name || session.state.user.name }} · {{application.admissionYear?`${application.admissionYear}级`:application.kind==='leave'?'':'未填写入学年级'}} · 提交于 {{ formatDate(application.createdAt) }}</small>
              <small v-if="application.kind!=='leave' && application.status==='pending' && !application.admissionYear">此旧申请需由负责人拒绝后，再填写入学年级重新申请。</small>
            </div>
            <span class="join-status-tag" :data-status="application.status">{{ statusLabel[application.status] }}</span>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
.join-layout{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,6fr);gap:22px;align-items:start}
.join-form form{display:grid;gap:16px}
.join-org-desc{font-size:12px;color:var(--bh-muted);line-height:1.8;margin:-6px 0 0}
.join-form .bh-button{justify-self:start}
.join-status .bh-section-head{margin-bottom:16px}
.join-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.join-list li{display:flex;align-items:center;justify-content:space-between;gap:14px;border:1px solid var(--bh-line);border-radius:10px;padding:14px 16px;flex-wrap:wrap;background:#fff}
.join-info{display:grid;gap:5px;font-size:13px}
.join-info small{font-size:11px;color:var(--bh-muted)}
.join-status-tag{flex-shrink:0;border-radius:12px;padding:4px 11px;font-size:11px;background:#eff3f7;color:var(--bh-muted)}
.join-status-tag[data-status='pending']{background:#fff8ea;color:#8a6116}
.join-status-tag[data-status='approved']{background:#e8f4ee;color:#1c6951}
.join-status-tag[data-status='rejected']{background:#fff0ed;color:#9e3a30}
@media(max-width:900px){.join-layout{grid-template-columns:1fr}}
</style>

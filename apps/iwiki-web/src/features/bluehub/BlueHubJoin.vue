<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { HeritageApiError, heritageApi, formatDate } from './api';
import { useHeritageSession } from './store';
import { ROLE_LABEL } from './types';
import type { Application, Role } from './types';

const session = useHeritageSession();

const form = reactive({
  organizationId: '',
  departmentId: '',
  role: 'member' as Role,
  applicantName: '',
  busy: false,
  error: '',
  success: '',
});
const refreshing = ref(false);

const organizations = computed(() => session.state.organizations);
const departmentOptions = computed(() =>
  form.organizationId ? session.departmentsOf(form.organizationId) : []);
/** 部门负责人必须选部门；组织负责人不选部门；成员可选组织级。 */
const needsDepartment = computed(() => form.role === 'department_leader');
const departmentOptional = computed(() => form.role === 'member');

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
  if (needsDepartment.value && !form.departmentId) {
    form.error = '申请部门负责人必须选择具体部门。';
    return;
  }
  if (form.role === 'organization_leader' && form.departmentId) {
    form.error = '申请组织负责人无需选择部门。';
    return;
  }
  const name = form.applicantName.trim();
  if (name && name.length > 50) {
    form.error = '姓名不能超过 50 个字。';
    return;
  }
  form.busy = true;
  try {
    await heritageApi.submitApplication({
      organizationId: form.organizationId,
      departmentId: form.role === 'organization_leader' || !form.departmentId ? null : form.departmentId,
      role: form.role,
      applicantName: name || undefined,
    });
    form.success = '申请已提交，等待对应负责人审批。你可以继续申请其他部门或职务。';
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
        <p class="bh-lead">五个学生组织平级并列，选择一个组织与岗位提交申请；申请不会立即生效，由对应负责人审批。</p>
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
            <select v-model="form.role" class="bh-input">
              <option value="member">成员</option>
              <option value="department_leader">部门负责人</option>
              <option value="organization_leader">组织负责人</option>
            </select>
          </label>
          <label v-if="form.role !== 'organization_leader'" class="bh-field">
            部门{{ departmentOptional ? '（可选，留空为组织级成员）' : '' }}
            <select v-model="form.departmentId" class="bh-input" :disabled="!form.organizationId">
              <option value="">{{ departmentOptional ? '组织级（不分部门）' : '选择部门' }}</option>
              <option v-for="dept in departmentOptions" :key="dept.id" :value="dept.id">{{ dept.name }}</option>
            </select>
          </label>
          <label class="bh-field">
            真实姓名（选填，展示在组织名录）
            <input v-model="form.applicantName" class="bh-input" maxlength="50" :placeholder="`留空则使用账号名「${session.state.user.name}」`">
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
              <strong>{{ session.organizationName(application.organizationId) }} · {{ application.role === 'organization_leader' ? '组织负责人' : (application.departmentId ? session.departmentName(application.departmentId) : '组织级') }} {{ ROLE_LABEL[application.role] }}</strong>
              <small>申请姓名：{{ application.applicantName || application.name || session.state.user.name }} · 提交于 {{ formatDate(application.createdAt) }}</small>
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

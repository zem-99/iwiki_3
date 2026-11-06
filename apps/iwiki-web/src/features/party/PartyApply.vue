<script setup lang="ts">
/** 申请加入：行政班 + 团支书/普通成员 + 当前政治面貌；老师审批后生效。 */
import { computed, reactive, ref, watch } from 'vue';
import { PartyApiError, formatDate, partyApi } from './api';
import { usePartySession } from './store';
import { POLITICAL_STATUSES } from './types';
import type { PartyApplication, PartyClass } from './types';
import PartyIcon from './PartyIcon.vue';

const session = usePartySession();
const classes = ref<PartyClass[]>([]);
const myApplications = ref<PartyApplication[]>([]);
const loading = ref(false);
const error = ref('');
const form = reactive({
  classId: '',
  memberType: 'member' as 'secretary' | 'member',
  politicalStatus: '共青团员',
  realName: session.state.user.name,
  studentNo: '',
  birthDate: '',
  note: '',
  busy: false,
  error: '',
  success: '',
});

async function load() {
  loading.value = true;
  try {
    const [classList, applications] = await Promise.all([
      partyApi.classes(),
      partyApi.myApplications(),
    ]);
    classes.value = classList;
    myApplications.value = applications;
    if (!form.classId && classList.length) form.classId = classList[0].id;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '载入失败，请重试。';
  } finally {
    loading.value = false;
  }
}
watch(() => session.state.loaded, loaded => {
  if (loaded) void load();
}, { immediate: true });

/** 在读班级优先展示；已毕业年级折叠在最后。 */
const activeClasses = computed(() => classes.value.filter(item => !item.graduated));
const graduatedClasses = computed(() => classes.value.filter(item => item.graduated));

async function submit() {
  if (form.busy) return;
  form.error = '';
  form.success = '';
  if (!form.classId) {
    form.error = '请选择要加入的班级。';
    return;
  }
  if (!form.realName.trim()) {
    form.error = '请填写姓名。';
    return;
  }
  if (!form.studentNo.trim()) {
    form.error = '请填写学号。';
    return;
  }
  if (!form.birthDate) {
    form.error = '请选择出生日期。';
    return;
  }
  form.busy = true;
  try {
    await partyApi.apply({
      classId: form.classId,
      memberType: form.memberType,
      politicalStatus: form.politicalStatus,
      realName: form.realName.trim(),
      studentNo: form.studentNo.trim(),
      birthDate: form.birthDate,
      note: form.note.trim(),
    });
    form.success = '申请已提交，审批通过后即可加入。';
    form.realName = session.state.user.name;
    form.studentNo = '';
    form.birthDate = '';
    form.note = '';
    await load();
    await session.loadSession();
  } catch (cause) {
    form.error = cause instanceof PartyApiError && cause.status === 409
      ? '你已有待审批的申请，或已在班级任职，无需重复提交。'
      : cause instanceof Error ? cause.message : '提交失败，请重试。';
  } finally {
    form.busy = false;
  }
}

const statusLabel: Record<PartyApplication['status'], string> = {
  pending: '待审批',
  approved: '已通过',
  rejected: '未通过',
};
const classLabel = (classId: string) => {
  const klass = classes.value.find(item => item.id === classId);
  return klass ? `${klass.grade}${klass.name}` : '班级';
};
</script>

<template>
  <div class="apply-page">
    <header class="pa-section-head">
      <div>
        <p class="pa-eyebrow">Join</p>
        <h1 class="pa-heading">申请加入</h1>
        <p class="pa-lead">选择所在行政班与职务提交申请；指导老师审批通过后即可记录党团事务、参与班级活动。</p>
      </div>
    </header>

    <p v-if="session.state.pendingApplication" class="pa-toast" role="status">你有一份待审批的申请（{{ classLabel(session.state.pendingApplication.classId) }}），请耐心等待指导老师处理。</p>

    <div class="apply-layout">
      <section class="pa-card apply-form" aria-label="申请表单">
        <form @submit.prevent="submit">
          <label class="pa-field">
            行政班
            <select v-model="form.classId" class="pa-input">
              <option v-if="!activeClasses.length && !graduatedClasses.length" value="" disabled>暂无可申请班级</option>
              <option v-for="klass in activeClasses" :key="klass.id" :value="klass.id">{{ klass.grade }}{{ klass.name }}（{{ klass.memberCount }} 人）</option>
              <option v-if="graduatedClasses.length" disabled>—— 历史班级 ——</option>
              <option v-for="klass in graduatedClasses" :key="klass.id" :value="klass.id">{{ klass.grade }}{{ klass.name }}（已毕业）</option>
            </select>
          </label>
          <label class="pa-field">
            申请职务
            <select v-model="form.memberType" class="pa-input">
              <option value="member">普通成员</option>
              <option value="secretary">团支书</option>
            </select>
          </label>
          <label class="pa-field">
            姓名
            <input v-model="form.realName" class="pa-input" maxlength="40" readonly aria-label="本人真实姓名"></input>
          </label>
          <label class="pa-field">
            学号
            <input v-model="form.studentNo" class="pa-input" maxlength="20" placeholder="如 20230101"></input>
          </label>
          <label class="pa-field">
            出生日期
            <input v-model="form.birthDate" type="date" class="pa-input"></input>
          </label>
          <label class="pa-field">
            当前政治面貌
            <select v-model="form.politicalStatus" class="pa-input">
              <option v-for="status in POLITICAL_STATUSES" :key="status" :value="status">{{ status }}</option>
            </select>
          </label>
          <label class="pa-field">
            备注说明（选填）
            <textarea v-model="form.note" class="pa-input" maxlength="300" placeholder="如担任团支书的经历、入党进度等"></textarea>
          </label>
          <p v-if="form.error" class="pa-error" role="alert">{{ form.error }}</p>
          <p v-if="form.success" class="pa-toast" role="status">{{ form.success }}</p>
          <button type="submit" class="pa-button is-primary" :disabled="form.busy || (!activeClasses.length && !graduatedClasses.length)">{{ form.busy ? '正在提交…' : '提交申请' }}</button>
          <p v-if="!classes.length && !loading" class="member-progress-note">还没有任何班级，等待指导老师建立行政班后再申请。</p>
        </form>
      </section>

      <section class="apply-history" aria-label="我的申请">
        <div class="pa-section-head">
          <div><h2>我的申请</h2><p>审批结果会同步通知到站内消息。</p></div>
        </div>
        <div v-if="!myApplications.length" class="pa-empty"><h2>还没有申请记录</h2><p>提交第一份申请后，这里会显示审批进度。</p></div>
        <ul v-else class="apply-list">
          <li v-for="application in myApplications" :key="application.id" :data-status="application.status">
            <div class="apply-info">
              <strong>{{ classLabel(application.classId) }} · {{ application.memberType === 'secretary' ? '团支书' : '普通成员' }} · {{ application.politicalStatus }}</strong>
              <small>提交于 {{ formatDate(application.createdAt) }}<template v-if="application.decisionNote"> · 意见：{{ application.decisionNote }}</template></small>
            </div>
            <span class="apply-status" :data-status="application.status">{{ statusLabel[application.status] }}</span>
          </li>
        </ul>
      </section>
    </div>

    <p v-if="error" class="pa-error" role="alert"><PartyIcon name="close" :size="14"/> {{ error }} <button class="pa-button is-small" @click="load">重试</button></p>
  </div>
</template>

<style scoped>
.apply-layout{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,6fr);gap:22px;align-items:start}
.apply-form form{display:grid;gap:16px}
.apply-form .pa-button{justify-self:start}
.apply-history .pa-section-head{margin-bottom:16px}
.apply-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.apply-list li{display:flex;align-items:center;justify-content:space-between;gap:14px;border:1px solid var(--pa-line);border-radius:10px;padding:14px 16px;flex-wrap:wrap;background:#fff}
.apply-info{display:grid;gap:5px;font-size:13px}
.apply-info small{font-size:11px;color:var(--pa-muted)}
.apply-status{flex-shrink:0;border-radius:12px;padding:4px 11px;font-size:11px;background:#eff1f3;color:var(--pa-muted)}
.apply-status[data-status='pending']{background:#faf3e4;color:#8a6116}
.apply-status[data-status='approved']{background:#e8f2ea;color:#2c6a33}
.apply-status[data-status='rejected']{background:#fff0ed;color:#9e3a30}
@media(max-width:900px){.apply-layout{grid-template-columns:1fr}}
</style>

<script setup lang="ts">
/**
 * 审批中心：待审记录（团支书=本班成员提交 / 老师=全部）、加入申请（老师）、
 * 培养阶段要求（老师）与党务管理（平台管理员：授予老师、配置活动文档空间）。
 */
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { PartyApiError, formatDate, formatDateTime, partyApi, saveBlob } from './api';
import { usePartySession } from './store';
import { MEMBER_TYPE_LABEL, POLITICAL_STATUSES, RECORD_STATUS_LABEL, RECORD_TYPE_LABEL } from './types';
import type { PartyApplication, PartyRecord, PartyRecordFile, StageConfigRow } from './types';
import PartyIcon from './PartyIcon.vue';

const session = usePartySession();
const router = useRouter();
const tab = ref<'records' | 'applications' | 'stages' | 'admin'>('records');
const route = useRoute();
watch(() => route.query.tab, value => {
  if (value === 'records' || value === 'applications' || value === 'stages' || value === 'admin') tab.value = value;
}, { immediate: true });
const isTeacherRole = computed(() => session.state.role === 'teacher');
const isAdminRole = computed(() => session.state.isPlatformAdmin);
const activeTab = computed(() => {
  if (tab.value === 'applications' && !session.isReviewer.value) return 'records';
  if (tab.value === 'stages' && !isTeacherRole.value) return 'records';
  if (tab.value === 'admin' && !isAdminRole.value) return 'records';
  return tab.value;
});

// ---- 待审记录 ----
const pending = ref<PartyRecord[]>([]);
const pendingLoading = ref(false);
const pendingError = ref('');
const notice = ref('');
async function loadPending() {
  if (!session.isReviewer.value) return;
  pendingLoading.value = true;
  pendingError.value = '';
  try {
    pending.value = await partyApi.pendingQueue();
  } catch (cause) {
    pendingError.value = cause instanceof Error ? cause.message : '待审记录载入失败。';
  } finally {
    pendingLoading.value = false;
  }
}

// ---- 审批对话框（记录 + 申请共用） ----
const decide = reactive({
  open: false,
  kind: 'record' as 'record' | 'application',
  record: null as PartyRecord | null,
  application: null as PartyApplication | null,
  decision: 'approved' as 'approved' | 'rejected',
  note: '',
  busy: false,
  error: '',
});
const decideDialog = ref<HTMLDialogElement>();
watch(() => decide.open, open => {
  const element = decideDialog.value;
  if (!element) return;
  if (open && !element.open) element.showModal();
  else if (!open && element.open) element.close();
}, { flush: 'post' });
onBeforeUnmount(() => { decideDialog.value?.close(); });

function openRecordDecide(record: PartyRecord, decision: 'approved' | 'rejected') {
  decide.kind = 'record';
  decide.record = record;
  decide.application = null;
  decide.decision = decision;
  decide.note = '';
  decide.error = '';
  decide.open = true;
}
function openApplicationDecide(application: PartyApplication, decision: 'approved' | 'rejected') {
  decide.kind = 'application';
  decide.application = application;
  decide.record = null;
  decide.decision = decision;
  decide.note = '';
  decide.error = '';
  decide.open = true;
}
async function submitDecide() {
  if (decide.busy) return;
  decide.error = '';
  if (decide.decision === 'rejected' && !decide.note.trim()) {
    decide.error = '驳回需填写意见。';
    return;
  }
  decide.busy = true;
  try {
    if (decide.kind === 'record' && decide.record) {
      await partyApi.decideRecord(decide.record.id, { decision: decide.decision, reviewNote: decide.note.trim() });
      notice.value = decide.decision === 'approved' ? '记录已通过。' : '记录已驳回。';
      await loadPending();
    } else if (decide.application) {
      await partyApi.decideApplication(decide.application.id, {
        decision: decide.decision,
        decisionNote: decide.note.trim(),
        expectedVersion: decide.application.version,
      });
      notice.value = decide.decision === 'approved' ? '申请已通过，成员已加入班级。' : '申请已驳回。';
      await Promise.all([loadApplications(), session.loadSession()]);
    }
    decide.open = false;
    decideDialog.value?.close();
  } catch (cause) {
    decide.error = cause instanceof PartyApiError && cause.status === 409
      ? '该事项已被处理，请刷新列表。'
      : cause instanceof Error ? cause.message : '审批失败，请重试。';
  } finally {
    decide.busy = false;
  }
}

function openMember(userId: string) {
  void router.push({ name: 'party-member', params: { userId } });
}

// ---- 待审记录附件（2026-11 正式站反馈：附件没有地方查看） ----
const pendingFiles = reactive<Record<string, PartyRecordFile[] | undefined>>({});
const pendingFilesOpen = reactive<Record<string, boolean>>({});
const pendingFilesBusy = ref('');
async function togglePendingFiles(recordId: string) {
  pendingFilesOpen[recordId] = !pendingFilesOpen[recordId];
  if (!pendingFilesOpen[recordId] || pendingFiles[recordId]) return;
  pendingFilesBusy.value = recordId;
  try {
    pendingFiles[recordId] = await partyApi.recordFiles(recordId);
  } catch (cause) {
    pendingError.value = cause instanceof Error ? cause.message : '附件载入失败，请重试。';
  } finally {
    pendingFilesBusy.value = '';
  }
}
async function downloadPendingFile(file: PartyRecordFile) {
  try {
    const { blob, name } = await partyApi.downloadFile(file.id);
    saveBlob(blob, name || file.name);
  } catch (cause) {
    pendingError.value = cause instanceof Error ? cause.message : '附件下载失败，请重试。';
  }
}
const formatSize = (bytes: number) => bytes >= 1024 * 1024
  ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
  : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`;

// ---- 申请审批（老师） ----
const applications = ref<PartyApplication[]>([]);
const applicationsLoading = ref(false);
const applicationsError = ref('');
async function loadApplications() {
  if (!session.isReviewer.value) return;
  applicationsLoading.value = true;
  applicationsError.value = '';
  try {
    applications.value = await partyApi.applications();
  } catch (cause) {
    applicationsError.value = cause instanceof Error ? cause.message : '申请列表载入失败。';
  } finally {
    applicationsLoading.value = false;
  }
}

// ---- 培养阶段要求（老师） ----
const stages = ref<StageConfigRow[]>([]);
const stagesLoading = ref(false);
const stagesError = ref('');
const stageEdits = reactive<Record<string, { studyHours: number | string; volunteerHours: number | string; cultureMonths: number | string }>>({});
async function loadStages() {
  if (!isTeacherRole.value) return;
  stagesLoading.value = true;
  stagesError.value = '';
  try {
    stages.value = await partyApi.stageConfigs();
    for (const row of stages.value) {
      stageEdits[row.stage] = { studyHours: row.studyHours, volunteerHours: row.volunteerHours, cultureMonths: row.cultureMonths };
    }
  } catch (cause) {
    stagesError.value = cause instanceof Error ? cause.message : '培养要求载入失败。';
  } finally {
    stagesLoading.value = false;
  }
}
const savingStage = ref('');
async function saveStage(stage: string) {
  const edit = stageEdits[stage];
  if (!edit) return;
  savingStage.value = stage;
  try {
    await partyApi.updateStageConfig({
      stage,
      studyHours: Number(edit.studyHours),
      volunteerHours: Number(edit.volunteerHours),
      cultureMonths: Number(edit.cultureMonths),
    });
    notice.value = '培养要求已更新。';
    await loadStages();
  } catch (cause) {
    stagesError.value = cause instanceof Error ? cause.message : '保存失败，请重试。';
  } finally {
    savingStage.value = '';
  }
}

// ---- 党务管理（平台管理员） ----
const adminState = reactive({
  q: '',
  results: [] as Array<{ id: string; name: string }>,
  searching: false,
  searchError: '',
  busyId: '',
  spaceId: '' as string,
  spaceName: '' as string,
  spaceOptions: [] as Array<{ id: string; name: string }>,
  spaceOptionsLoading: false,
  spaceSaved: '',
  spaceBusy: false,
  spaceError: '',
});
async function searchUsers() {
  adminState.searching = true;
  adminState.searchError = '';
  try {
    adminState.results = await partyApi.searchAccounts(adminState.q.trim());
  } catch (cause) {
    adminState.searchError = cause instanceof Error ? cause.message : '搜索失败。';
  } finally {
    adminState.searching = false;
  }
}
async function toggleTeacher(userId: string, enabled: boolean) {
  adminState.busyId = userId;
  try {
    await partyApi.grantTeacher(userId, enabled);
    await searchUsers();
  } catch (cause) {
    adminState.searchError = cause instanceof Error ? cause.message : '操作失败。';
  } finally {
    adminState.busyId = '';
  }
}
const spaceLabel = (spaceId: string) =>
  adminState.spaceOptions.find(space => space.id === spaceId)?.name || spaceId;
async function loadSpace() {
  adminState.spaceOptionsLoading = true;
  adminState.spaceError = '';
  try {
    const [current, options] = await Promise.all([
      partyApi.activitySpace(),
      partyApi.activitySpaceOptions(),
    ]);
    adminState.spaceId = current.spaceId ?? '';
    adminState.spaceName = current.spaceName ?? '';
    adminState.spaceOptions = options.spaces;
  } catch (cause) {
    adminState.spaceError = cause instanceof Error ? cause.message : '空间列表载入失败，请重试。';
  } finally {
    adminState.spaceOptionsLoading = false;
  }
}
async function saveSpace() {
  adminState.spaceBusy = true;
  adminState.spaceError = '';
  try {
    await partyApi.setActivitySpace(adminState.spaceId.trim() || null);
    adminState.spaceSaved = adminState.spaceId.trim()
      ? `活动文档空间已配置为「${spaceLabel(adminState.spaceId.trim())}」。`
      : '已清空活动文档空间。';
    adminState.spaceName = adminState.spaceId.trim() ? spaceLabel(adminState.spaceId.trim()) : '';
  } catch (cause) {
    adminState.spaceError = cause instanceof Error ? cause.message : '保存失败，请重试。';
  } finally {
    adminState.spaceBusy = false;
  }
}

watch(activeTab, value => {
  notice.value = '';
  if (value === 'records' && !pending.value.length) void loadPending();
  if (value === 'applications' && !applications.value.length) void loadApplications();
  if (value === 'stages' && !stages.value.length) void loadStages();
  if (value === 'admin' && !adminState.spaceId) void loadSpace();
}, { immediate: true });
</script>

<template>
  <p v-if="!session.isReviewer.value" class="pa-empty">普通成员没有审核权限。</p>
  <div v-else class="review-page">
    <header class="pa-section-head">
      <div>
        <p class="pa-eyebrow">Review</p>
        <h1 class="pa-heading">审批中心</h1>
        <p class="pa-lead">待审记录、加入申请与培养阶段要求集中在此处理。</p>
      </div>
    </header>

    <nav class="pa-tabs" aria-label="审批中心标签">
      <button :class="{ 'is-active': activeTab === 'records' }" @click="tab = 'records'">待审记录</button>
      <button v-if="session.isReviewer.value" :class="{ 'is-active': activeTab === 'applications' }" @click="tab = 'applications'">加入申请</button>
      <button v-if="isTeacherRole" :class="{ 'is-active': activeTab === 'stages' }" @click="tab = 'stages'">培养要求</button>
      <button v-if="isAdminRole" :class="{ 'is-active': activeTab === 'admin' }" @click="tab = 'admin'">党务管理</button>
    </nav>

    <p v-if="notice" class="pa-toast" role="status">{{ notice }}</p>

    <template v-if="activeTab === 'records'">
      <p v-if="pendingLoading" class="pa-empty" role="status">正在载入待审记录…</p>
      <p v-else-if="pendingError" class="pa-error" role="alert">{{ pendingError }} <button class="pa-button is-soft" @click="loadPending">重试</button></p>
      <div v-else-if="!pending.length" class="pa-empty"><h2>没有待审记录</h2><p>成员提交的记录会出现在这里，也可以直接在成员时间线中审批。</p></div>
      <ol v-else class="review-list">
        <li v-for="item in pending" :key="item.id" class="review-item">
          <div class="review-main">
            <span class="pa-tag" :data-type="item.recordType">{{ RECORD_TYPE_LABEL[item.recordType] }}</span>
            <button class="review-title" @click="openMember(item.userId)">{{ item.recordType === 'milestone' ? item.milestoneType : item.title }}<small>{{ item.submitterName }} · {{ item.grade }}{{ item.className }}</small></button>
            <span class="review-date">{{ formatDate(item.occurredAt) }}<template v-if="item.hours !== null"> · {{ item.hours }} {{ item.recordType === 'study' ? '学时' : '小时' }}</template></span>
            <button v-if="item.fileCount > 0" class="file-toggle" :disabled="pendingFilesBusy === item.id" @click="togglePendingFiles(item.id)">
              附件 {{ item.fileCount }} 个{{ pendingFilesOpen[item.id] ? '（收起）' : '（查看）' }}
            </button>
          </div>
          <ul v-if="pendingFilesOpen[item.id]" class="review-files" aria-label="待审记录附件">
            <li v-if="pendingFilesBusy === item.id" class="review-files-empty">正在载入附件…</li>
            <li v-else-if="!pendingFiles[item.id]?.length" class="review-files-empty">暂无附件</li>
            <li v-for="file in pendingFiles[item.id]" :key="file.id">
              <button class="review-file" :title="`下载 ${file.name}`" @click="downloadPendingFile(file)">
                <span>{{ file.name }}</span><small>{{ formatSize(file.sizeBytes) }}</small>
              </button>
            </li>
          </ul>
          <div class="review-actions">
            <button class="pa-button is-small is-primary" @click="openRecordDecide(item, 'approved')">通过</button>
            <button class="pa-button is-small is-danger" @click="openRecordDecide(item, 'rejected')">驳回</button>
          </div>
        </li>
      </ol>
    </template>

    <template v-else-if="activeTab === 'applications'">
      <p v-if="applicationsLoading" class="pa-empty" role="status">正在载入申请…</p>
      <p v-else-if="applicationsError" class="pa-error" role="alert">{{ applicationsError }} <button class="pa-button is-soft" @click="loadApplications">重试</button></p>
      <div v-else-if="!applications.length" class="pa-empty"><h2>没有待审申请</h2><p>新的加入申请（团支书/普通成员）会出现在这里。</p></div>
      <ol v-else class="review-list">
        <li v-for="item in applications" :key="item.id" class="review-item">
          <div class="review-main">
            <span class="pa-tag">{{ MEMBER_TYPE_LABEL[item.memberType] }}</span>
            <button class="review-title" @click="openMember(item.userId)">{{ item.realName || item.applicantName }}<small>{{ item.grade }}{{ item.className }} · {{ item.politicalStatus }}<template v-if="item.studentNo"> · 学号 {{ item.studentNo }}</template><template v-if="item.birthDate"> · 出生 {{ item.birthDate }}</template> · 申请于 {{ formatDate(item.createdAt) }}</small></button>
            <span v-if="item.note" class="review-note">{{ item.note }}</span>
          </div>
          <div class="review-actions">
            <button class="pa-button is-small is-primary" @click="openApplicationDecide(item, 'approved')">通过</button>
            <button class="pa-button is-small is-danger" @click="openApplicationDecide(item, 'rejected')">驳回</button>
          </div>
        </li>
      </ol>
    </template>

    <template v-else-if="activeTab === 'stages'">
      <p v-if="stagesLoading" class="pa-empty" role="status">正在载入培养要求…</p>
      <div v-else class="pa-card stages-card">
        <p class="stages-lead">各政治面貌阶段需要累计的理论学时、志愿时长与培养月数；成员进度条按此计算。统计只计入已通过审核的记录。</p>
        <table class="stages-table">
          <thead><tr><th>阶段</th><th>理论学时</th><th>志愿时长（小时）</th><th>培养月数</th><th></th></tr></thead>
          <tbody>
            <tr v-for="row in stages" :key="row.stage">
              <th scope="row">{{ row.stage }}</th>
              <td><input v-model="stageEdits[row.stage].studyHours" type="number" min="0" max="1000" step="1" class="pa-input stage-input" :aria-label="`${row.stage} 理论学时`"></td>
              <td><input v-model="stageEdits[row.stage].volunteerHours" type="number" min="0" max="1000" step="1" class="pa-input stage-input" :aria-label="`${row.stage} 志愿时长`"></td>
              <td><input v-model="stageEdits[row.stage].cultureMonths" type="number" min="0" max="120" step="1" class="pa-input stage-input" :aria-label="`${row.stage} 培养月数`"></td>
              <td><button class="pa-button is-small" :disabled="savingStage === row.stage" @click="saveStage(row.stage)">{{ savingStage === row.stage ? '保存中…' : '保存' }}</button></td>
            </tr>
          </tbody>
        </table>
        <p v-if="stagesError" class="pa-error" role="alert">{{ stagesError }}</p>
        <p class="member-progress-note">最近更新：<template v-for="row in stages" :key="row.stage">{{ row.stage }} {{ formatDateTime(row.updatedAt) }}；</template></p>
      </div>
    </template>

    <template v-else>
      <div class="admin-grid">
        <section class="pa-card" aria-label="指导老师">
          <h2>党务指导老师</h2>
          <p class="stages-lead">被授予的老师可以查看全部时间线、审批与维护成员资料。</p>
          <form class="admin-search" @submit.prevent="searchUsers">
            <input v-model="adminState.q" class="pa-input" maxlength="100" placeholder="按姓名或 ID 搜索用户">
            <button type="submit" class="pa-button" :disabled="adminState.searching"><PartyIcon name="search" :size="15"/>搜索</button>
          </form>
          <p v-if="adminState.searchError" class="pa-error" role="alert">{{ adminState.searchError }}</p>
          <ul class="admin-users">
            <li v-for="user in adminState.results" :key="user.id">
              <span>{{ user.name }}</span><small>{{ user.id }}</small>
              <button class="pa-button is-small" :disabled="adminState.busyId === user.id" @click="toggleTeacher(user.id, true)">授予</button>
              <button class="pa-button is-small is-danger" :disabled="adminState.busyId === user.id" @click="toggleTeacher(user.id, false)">撤销</button>
            </li>
          </ul>
        </section>
        <section class="pa-card" aria-label="活动文档空间">
          <h2>活动文档空间</h2>
          <p class="stages-lead">团支书创建班级活动时，活动文档会建在这个知识空间里（仅班级成员与老师可见）。从下方选择空间即可，无需手填 ID。</p>
          <p class="space-current">当前空间：<strong v-if="adminState.spaceId">{{ adminState.spaceName || adminState.spaceId }}</strong><span v-else>未配置（创建活动文档会提示先配置）</span></p>
          <label class="pa-field">选择空间
            <select v-model="adminState.spaceId" class="pa-input" :disabled="adminState.spaceOptionsLoading">
              <option value="">未配置</option>
              <option v-for="space in adminState.spaceOptions" :key="space.id" :value="space.id">{{ space.name }}</option>
            </select>
          </label>
          <p v-if="adminState.spaceOptionsLoading" class="pa-empty" role="status">正在载入空间列表…</p>
          <p v-if="adminState.spaceSaved" class="pa-toast" role="status">{{ adminState.spaceSaved }}</p>
          <p v-if="adminState.spaceError" class="pa-error" role="alert">{{ adminState.spaceError }}</p>
          <button class="pa-button is-primary" :disabled="adminState.spaceBusy" @click="saveSpace">{{ adminState.spaceBusy ? '保存中…' : '保存配置' }}</button>
        </section>
      </div>
    </template>

    <dialog ref="decideDialog" @close="decide.open = false">
      <div class="pa-dialog-head">
        <h2>{{ decide.decision === 'approved' ? '通过' : '驳回' }}{{ decide.kind === 'record' ? '记录' : '申请' }}</h2>
        <button class="pa-button is-small" aria-label="关闭" @click="decide.open = false; decideDialog?.close()"><PartyIcon name="close" :size="15"/></button>
      </div>
      <form class="pa-dialog-body" @submit.prevent="submitDecide">
        <p class="decide-target">
          <template v-if="decide.kind === 'record'">{{ decide.record?.recordType === 'milestone' ? decide.record?.milestoneType : decide.record?.title }} · {{ decide.record?.submitterName }}</template>
          <template v-else>{{ decide.application?.applicantName }} · {{ decide.application?.grade }}{{ decide.application?.className }} · {{ decide.application?.politicalStatus }}</template>
        </p>
        <label v-if="decide.decision === 'rejected'" class="pa-field">驳回意见（必填）<textarea v-model="decide.note" class="pa-input" maxlength="300" placeholder="说明原因，对方会收到通知"></textarea></label>
        <p v-else class="member-progress-note">{{ decide.kind === 'application' ? '通过后成员立即加入对应班级。' : '通过后立即生效；时间节点通过会自动推进政治面貌。' }}</p>
        <p v-if="decide.error" class="pa-error" role="alert">{{ decide.error }}</p>
      </form>
      <div class="pa-dialog-foot">
        <button type="button" class="pa-button" @click="decide.open = false; decideDialog?.close()">取消</button>
        <button type="button" class="pa-button" :class="decide.decision === 'approved' ? 'is-primary' : 'is-danger'" :disabled="decide.busy" @click="submitDecide">{{ decide.busy ? '正在提交…' : '确认' }}</button>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.review-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.review-item{display:flex;gap:14px;align-items:center;justify-content:space-between;border:1px solid var(--pa-line);border-radius:11px;padding:14px 16px;background:#fff;flex-wrap:wrap}
.review-main{display:flex;gap:10px;align-items:center;flex-wrap:wrap;min-width:0}
.file-toggle{border:0;background:none;padding:0;font:inherit;font-size:11px;color:var(--pa-red);cursor:pointer}
.file-toggle:hover{text-decoration:underline}
.review-files{flex-basis:100%;list-style:none;margin:0;padding:0;display:grid;gap:4px;width:100%}
.review-files-empty{font-size:11px;color:var(--pa-muted)}
.review-file{display:flex;gap:6px;align-items:center;width:100%;border:1px solid var(--pa-line);background:#fff;border-radius:6px;padding:5px 8px;font-size:11px;text-align:left;cursor:pointer}
.review-file:hover{border-color:var(--pa-red)}
.review-file span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.review-file small{color:var(--pa-muted);flex-shrink:0}
.review-title{border:0;background:none;text-align:left;font-size:14px;font-weight:600;display:grid;gap:2px;padding:0}
.review-title:hover{color:var(--pa-red)}
.review-title small{font-size:11px;color:var(--pa-muted);font-weight:400}
.review-date{font-size:12px;color:var(--pa-muted)}
.review-note{font-size:12px;color:var(--pa-muted);max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.review-actions{display:flex;gap:8px;flex-shrink:0}
.stages-card{display:grid;gap:16px}
.stages-lead{font-size:12px;color:var(--pa-muted);line-height:1.8}
.stages-table{width:100%;border-collapse:collapse;font-size:13px}
.stages-table th,.stages-table td{border-bottom:1px solid var(--pa-line);padding:10px 8px;text-align:left}
.stages-table thead th{font-size:11px;color:var(--pa-muted);font-weight:500}
.stages-table tbody th{font-weight:600;white-space:nowrap}
.stage-input{min-height:38px;max-width:120px}
.admin-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;align-items:start}
.admin-grid h2{font-size:16px;font-weight:600;margin-bottom:6px}
.admin-search{display:flex;gap:10px;margin:12px 0}
.space-current{font-size:13px;margin:10px 0 0}
.space-current strong{font-weight:600}
.admin-users{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.admin-users li{display:flex;gap:10px;align-items:center;border:1px solid var(--pa-line);border-radius:8px;padding:9px 12px;font-size:13px}
.admin-users li span{font-weight:600}
.admin-users li small{flex:1;color:var(--pa-muted);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.decide-target{font-size:13px;font-weight:600}
/* 待审记录按类型区分标签颜色，与成员足迹一致：时间节点=党务红（默认）、学时=蓝、志愿=绿。 */
.review-main .pa-tag[data-type='study']{background:#e7f0fa;color:#2b5fa8}
.review-main .pa-tag[data-type='volunteer']{background:#e8f2ea;color:#2c6a33}
@media(max-width:900px){.admin-grid{grid-template-columns:1fr}}
</style>

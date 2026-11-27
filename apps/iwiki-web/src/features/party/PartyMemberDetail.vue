<script setup lang="ts">
/**
 * 成员党团足迹：资料头 + 培养进度 + 时间线（提交/编辑/审批）+ Word 导出。
 * 「我的足迹」与组织图谱点开的成员详情共用本页，权限由后端判定、前端按返回的
 * canDecide/canManage 标志渲染操作按钮。
 */
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { PartyApiError, formatDate, formatDateTime, nameColor, partyApi, saveBlob } from './api';
import { usePartySession } from './store';
import { MILESTONE_TYPES, MEMBER_TYPE_LABEL, POLITICAL_STATUSES, RECORD_STATUS_LABEL, RECORD_TYPE_LABEL, STATUS_COLOR } from './types';
import type { MemberProfile, MemberStats, PartyRecord, PartyRecordFile, RecordTimeline } from './types';
import PartyIcon from './PartyIcon.vue';
import PartyRecordDialog from './components/PartyRecordDialog.vue';

const session = usePartySession();
const route = useRoute();
const router = useRouter();
const userId = computed(() => String(route.params.userId || session.state.user.id || ''));
const isSelf = computed(() => userId.value === session.state.user.id);

const profile = ref<MemberProfile>();
const timeline = ref<RecordTimeline>();
const stats = ref<MemberStats>();
const loading = ref(false);
const error = ref('');
const errorStatus = ref(0);
const notice = ref('');
const statusFilter = ref<'all' | 'pending' | 'approved' | 'rejected'>('all');

const canEditMember = computed(() => session.state.role === 'teacher');
const canRemoveMember = computed(() => session.state.role === 'teacher' ||
  (session.state.role === 'secretary' && !!session.state.membership && profile.value?.class.id === session.state.membership.classId));
const removingMember = ref(false);
async function removeMember() {
  const p = profile.value;
  if (!p || removingMember.value || !window.confirm(`确认将${p.name}移出班级？`)) return;
  removingMember.value = true;
  try {
    await partyApi.updateMember(p.userId, { ended: true, expectedVersion: p.version });
    await session.loadSession();
    await router.push({ name: 'party-organization' });
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '移除失败，请重试。'; }
  finally { removingMember.value = false; }
}
const canExport = computed(() => !!timeline.value);

const visibleItems = computed(() =>
  (timeline.value?.items ?? []).filter(item => statusFilter.value === 'all' || item.status === statusFilter.value));

async function load() {
  const target = userId.value;
  if (!target) return;
  loading.value = true;
  error.value = '';
  errorStatus.value = 0;
  try {
    [profile.value, timeline.value, stats.value] = await Promise.all([
      partyApi.profile(target),
      partyApi.timeline(target),
      partyApi.stats(target),
    ]);
  } catch (cause) {
    errorStatus.value = cause instanceof PartyApiError ? cause.status : 0;
    error.value = cause instanceof Error ? cause.message : '足迹载入失败。';
  } finally {
    loading.value = false;
  }
  // 从党团组织页点“编辑”进入时直接打开资料弹窗（老师/团支书维护成员资料入口）。
  if (route.query.edit === '1' && profile.value && canEditMember.value && !memberForm.open) {
    openMemberForm();
  }
}
watch([userId, () => session.state.loaded], () => {
  if (session.state.loaded) void load();
}, { immediate: true });

function goBack() {
  if (router.options.history.state.back) {
    router.back();
    return;
  }
  void router.push({ name: 'party-organization' });
}

// ---- 附件查看（2026-11 正式站反馈：上传的附件没有地方查看） ----
const filesByRecord = reactive<Record<string, PartyRecordFile[] | undefined>>({});
const filesOpen = reactive<Record<string, boolean>>({});
const filesBusy = ref('');
async function toggleRecordFiles(recordId: string) {
  filesOpen[recordId] = !filesOpen[recordId];
  if (!filesOpen[recordId] || filesByRecord[recordId]) return;
  filesBusy.value = recordId;
  try {
    filesByRecord[recordId] = await partyApi.recordFiles(recordId);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '附件载入失败，请重试。';
  } finally {
    filesBusy.value = '';
  }
}
async function downloadRecordFile(file: PartyRecordFile) {
  try {
    const { blob, name } = await partyApi.downloadFile(file.id);
    saveBlob(blob, name || file.name);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '附件下载失败，请重试。';
  }
}
const formatSize = (bytes: number) => bytes >= 1024 * 1024
  ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
  : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`;

// ---- 记录编辑器 ----
const editor = reactive({ open: false, record: null as PartyRecord | null });
function openCreate() {
  editor.record = null;
  editor.open = true;
}
function openEdit(record: PartyRecord) {
  editor.record = record;
  editor.open = true;
}
async function onSaved() {
  notice.value = '记录已保存。';
  await load();
}

// ---- 审批 ----
const decide = reactive({ open: false, record: null as PartyRecord | null, decision: 'approved' as 'approved' | 'rejected', note: '', busy: false, error: '' });
function openDecide(record: PartyRecord, decision: 'approved' | 'rejected') {
  decide.record = record;
  decide.decision = decision;
  decide.note = '';
  decide.error = '';
  decide.open = true;
  decideDialog.value?.showModal();
}
const decideDialog = ref<HTMLDialogElement>();
watch(() => decide.open, open => {
  const element = decideDialog.value;
  if (!element) return;
  if (open && !element.open) element.showModal();
  else if (!open && element.open) element.close();
}, { flush: 'post' });
onBeforeUnmount(() => { decideDialog.value?.close(); });
async function submitDecide() {
  if (!decide.record || decide.busy) return;
  decide.error = '';
  if (decide.decision === 'rejected' && !decide.note.trim()) {
    decide.error = '驳回需填写意见。';
    return;
  }
  decide.busy = true;
  try {
    await partyApi.decideRecord(decide.record.id, { decision: decide.decision, reviewNote: decide.note.trim() });
    decideDialog.value?.close();
    decide.open = false;
    notice.value = decide.decision === 'approved' ? '已通过审核。' : '已驳回。';
    await load();
  } catch (cause) {
    decide.error = cause instanceof Error ? cause.message : '审批失败，请重试。';
  } finally {
    decide.busy = false;
  }
}

async function removeRecord(record: PartyRecord) {
  if (!window.confirm(`删除这条${RECORD_TYPE_LABEL[record.recordType]}记录？删除后不可恢复。`)) return;
  try {
    await partyApi.deleteRecord(record.id, record.version);
    notice.value = '记录已删除。';
    await load();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '删除失败。';
  }
}

// ---- 资料编辑（老师/团支书） ----
const memberForm = reactive({
  open: false,
  busy: false,
  error: '',
  politicalStatus: '',
  studentNo: '',
  birthDate: '',
  verdict: '' as '' | '符合' | '不符合',
});
const isTeacherRole = computed(() => session.state.role === 'teacher');
function openMemberForm() {
  const p = profile.value;
  if (!p) return;
  memberForm.politicalStatus = p.politicalStatus;
  memberForm.studentNo = p.studentNo;
  memberForm.birthDate = p.birthDate ?? '';
  memberForm.verdict = (p.verdict ?? '') as '' | '符合' | '不符合';
  memberForm.error = '';
  memberForm.open = true;
  memberDialog.value?.showModal();
}
const memberDialog = ref<HTMLDialogElement>();
watch(() => memberForm.open, open => {
  const element = memberDialog.value;
  if (!element) return;
  if (open && !element.open) element.showModal();
  else if (!open && element.open) element.close();
}, { flush: 'post' });
onBeforeUnmount(() => { memberDialog.value?.close(); });
async function submitMember() {
  const p = profile.value;
  if (!p || memberForm.busy) return;
  memberForm.error = '';
  memberForm.busy = true;
  try {
    const body = {
      politicalStatus: memberForm.politicalStatus,
      expectedVersion: p.version,
      ...(isTeacherRole.value ? {
        studentNo: memberForm.studentNo.trim(),
        birthDate: memberForm.birthDate,
        verdict: memberForm.verdict === '' ? null : memberForm.verdict,
      } : {}),
    };
    await partyApi.updateMember(p.userId, body);
    memberDialog.value?.close();
    memberForm.open = false;
    notice.value = '成员资料已更新。';
    await load();
  } catch (cause) {
    memberForm.error = cause instanceof PartyApiError && cause.status === 409
      ? '资料已被他人更新，请关闭后重试。'
      : cause instanceof Error ? cause.message : '保存失败，请重试。';
  } finally {
    memberForm.busy = false;
  }
}

// ---- Word 导出 ----
const exporting = ref('');
async function downloadExport(kind: 'register-table' | 'proof-materials') {
  if (exporting.value) return;
  exporting.value = kind;
  try {
    const { blob, name } = await partyApi.downloadExport(userId.value, kind);
    saveBlob(blob, name);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '导出失败，请重试。';
  } finally {
    exporting.value = '';
  }
}

const progressBars = computed(() => {
  const progress = stats.value?.progress;
  if (!progress?.configured) return [];
  const bars: Array<{ key: string; label: string; value: number; target: number; unit: string }> = [];
  if (progress.study) bars.push({ key: 'study', label: '理论学时', value: progress.study.value, target: progress.study.target, unit: '学时' });
  if (progress.volunteer) bars.push({ key: 'volunteer', label: '志愿时长', value: progress.volunteer.value, target: progress.volunteer.target, unit: '小时' });
  if (progress.culture) bars.push({
    key: 'culture',
    label: '培养考察',
    value: progress.culture.months ?? 0,
    target: progress.culture.targetMonths,
    unit: '个月',
  });
  return bars;
});
const milestoneDone = (type: string) => stats.value?.milestones[type] ?? null;
</script>

<template>
  <div class="member-page">
    <p v-if="loading && !timeline" class="pa-empty" role="status">正在载入党团足迹…</p>
    <div v-else-if="error && !timeline" class="pa-empty">
      <h2>{{ errorStatus === 403 ? '没有查看该成员足迹的权限' : '足迹暂时无法载入' }}</h2>
      <p>{{ error }}</p>
      <button class="pa-button is-soft" @click="goBack">返回</button>
    </div>
    <template v-else-if="profile && timeline">
      <header class="member-head pa-card">
        <div class="member-id">
          <span class="pa-avatar" :style="{ background: nameColor(profile.name) + '22', color: nameColor(profile.name) }">{{ profile.name.slice(-2, -1) || '党' }}</span>
          <div class="member-title">
            <h1>{{ profile.name }}<small>{{ isSelf ? '（我）' : '' }}</small></h1>
            <p>{{ profile.class.grade }}{{ profile.class.name }} · {{ MEMBER_TYPE_LABEL[profile.memberType] }} · 加入于 {{ formatDate(profile.startedAt) }}</p>
          </div>
          <span class="member-status" :style="{ '--c': STATUS_COLOR[profile.politicalStatus] }">{{ profile.politicalStatus }}</span>
        </div>
        <dl class="member-facts">
          <div><dt>学号</dt><dd>{{ profile.studentNo || '—' }}</dd></div>
          <div><dt>出生年月</dt><dd>{{ profile.birthDate || '—' }}</dd></div>
          <div><dt>团支书</dt><dd>{{ profile.secretary?.name ?? '—' }}</dd></div>
          <div><dt>培养评价</dt><dd>{{ profile.verdict ?? '待评价' }}</dd></div>
        </dl>
        <div class="member-actions">
          <button v-if="canEditMember" class="pa-button" @click="openMemberForm">编辑资料</button>
          <button v-if="canRemoveMember" class="pa-button is-danger" :disabled="removingMember" @click="removeMember">移出班级</button>
          <button v-if="canExport" class="pa-button" :disabled="exporting === 'register-table'" @click="downloadExport('register-table')"><PartyIcon name="download" :size="15"/>{{ exporting === 'register-table' ? '导出中…' : '学时登记表' }}</button>
          <button v-if="canExport" class="pa-button" :disabled="exporting === 'proof-materials'" @click="downloadExport('proof-materials')"><PartyIcon name="download" :size="15"/>{{ exporting === 'proof-materials' ? '导出中…' : '证明材料汇编' }}</button>
        </div>
      </header>

      <p v-if="notice" class="pa-toast" role="status">{{ notice }}</p>
      <p v-if="error" class="pa-error" role="alert">{{ error }}</p>

      <section class="member-progress pa-card" aria-label="培养进度">
        <div class="milestone-strip">
          <div v-for="type in MILESTONE_TYPES" :key="type" class="milestone" :class="{ 'is-done': milestoneDone(type) }">
            <i/><span>{{ type }}</span><small>{{ formatDate(milestoneDone(type)) || '未完成' }}</small>
          </div>
        </div>
        <div v-if="progressBars.length" class="bars">
          <div v-for="bar in progressBars" :key="bar.key" class="bar">
            <span class="bar-label">{{ bar.label }}</span>
            <span class="bar-track"><i :style="{ width: `${Math.min(100, Math.round(bar.value / Math.max(1, bar.target) * 100))}%` }"/></span>
            <span class="bar-value">{{ bar.value }} / {{ bar.target }} {{ bar.unit }}</span>
          </div>
        </div>
        <p v-else class="member-progress-note">本阶段暂无量化培养要求。</p>
      </section>

      <section aria-label="党团事务记录">
        <div class="pa-section-head">
          <div>
            <h2>党团事务记录</h2>
            <p>共 {{ timeline.items.length }} 条 · 待审 {{ stats?.pendingCount ?? 0 }} · 已通过 {{ stats?.approvedCount ?? 0 }} · 理论 {{ stats?.studyHours ?? 0 }} 学时 · 志愿 {{ stats?.volunteerHours ?? 0 }} 小时</p>
          </div>
          <div class="member-head-actions">
            <select v-model="statusFilter" class="pa-input member-filter" aria-label="按状态筛选">
              <option value="all">全部状态</option>
              <option value="pending">待审核</option>
              <option value="approved">已通过</option>
              <option value="rejected">已驳回</option>
            </select>
            <button class="pa-button is-primary" @click="openCreate"><PartyIcon name="plus" :size="15"/>新增记录</button>
          </div>
        </div>

        <div v-if="!visibleItems.length" class="pa-empty"><h2>还没有记录</h2><p>提交第一条党团事务记录后，这里会形成个人足迹。</p></div>
        <ol v-else class="timeline">
          <li v-for="item in visibleItems" :key="item.id" class="timeline-item" :data-status="item.status" :data-type="item.recordType">
            <div class="timeline-head">
              <span class="timeline-kind" :data-type="item.recordType">{{ RECORD_TYPE_LABEL[item.recordType] }}</span>
              <strong>{{ item.recordType === 'milestone' ? item.milestoneType : item.title }}</strong>
              <span class="timeline-status" :data-status="item.status">{{ RECORD_STATUS_LABEL[item.status] }}</span>
              <span class="timeline-date"><PartyIcon name="clock" :size="13"/>{{ formatDate(item.occurredAt) }}</span>
            </div>
            <dl v-if="item.recordType !== 'milestone'" class="timeline-facts">
              <div v-if="item.recordType === 'study'"><dt>地点</dt><dd>{{ item.location || '—' }}</dd></div>
              <div v-if="item.recordType === 'volunteer'"><dt>组织单位</dt><dd>{{ item.orgName || '—' }}</dd></div>
              <div><dt>{{ item.recordType === 'study' ? '学时' : '时长' }}</dt><dd>{{ item.hours ?? '—' }}</dd></div>
              <div><dt>证明人</dt><dd>{{ item.witness || '—' }}</dd></div>
            </dl>
            <p v-if="item.content" class="timeline-content">{{ item.content }}</p>
            <div class="timeline-meta">
              <small>提交人 {{ item.submitterName }} · 更新于 {{ formatDateTime(item.updatedAt) }} ·
                <button v-if="item.fileCount > 0" class="file-toggle" :disabled="filesBusy === item.id" @click="toggleRecordFiles(item.id)">
                  附件 {{ item.fileCount }} 个{{ filesOpen[item.id] ? '（收起）' : '（查看）' }}
                </button>
                <template v-else>附件 0 个</template>
              </small>
              <small v-if="item.status === 'rejected' && item.reviewNote" class="timeline-note">驳回意见：{{ item.reviewNote }}</small>
            </div>
            <ul v-if="filesOpen[item.id]" class="record-files" aria-label="记录附件">
              <li v-if="filesBusy === item.id" class="record-files-empty">正在载入附件…</li>
              <li v-else-if="!filesByRecord[item.id]?.length" class="record-files-empty">暂无附件</li>
              <li v-for="file in filesByRecord[item.id]" :key="file.id">
                <button class="record-file" :title="`下载 ${file.name}`" @click="downloadRecordFile(file)">
                  <PartyIcon name="download" :size="13"/>
                  <span>{{ file.name }}</span>
                  <small>{{ formatSize(file.sizeBytes) }}</small>
                </button>
              </li>
            </ul>
            <div v-if="item.canDecide || item.canManage" class="timeline-actions">
              <button v-if="session.isReviewer.value && item.canDecide" class="pa-button is-small is-primary" @click="openDecide(item, 'approved')">通过</button>
              <button v-if="session.isReviewer.value && item.canDecide" class="pa-button is-small is-danger" @click="openDecide(item, 'rejected')">驳回</button>
              <button v-if="item.canManage" class="pa-button is-small" @click="openEdit(item)">编辑</button>
              <button v-if="item.canManage && (isTeacherRole || !isSelf || item.status === 'pending')" class="pa-button is-small is-danger" @click="removeRecord(item)">删除</button>
            </div>
          </li>
        </ol>
      </section>
    </template>

    <PartyRecordDialog :record="editor.record" :open="editor.open" :owner-user-id="userId" @close="editor.open = false" @saved="onSaved" />

    <dialog ref="decideDialog" @close="decide.open = false">
      <div class="pa-dialog-head">
        <h2>{{ decide.decision === 'approved' ? '通过审核' : '驳回记录' }}</h2>
        <button class="pa-button is-small" aria-label="关闭" @click="decide.open = false; decideDialog?.close()"><PartyIcon name="close" :size="15"/></button>
      </div>
      <form class="pa-dialog-body" @submit.prevent="submitDecide">
        <p class="decide-target">{{ decide.record?.recordType === 'milestone' ? decide.record?.milestoneType : decide.record?.title }}</p>
        <label v-if="decide.decision === 'rejected'" class="pa-field">驳回意见（必填）<textarea v-model="decide.note" class="pa-input" maxlength="300" placeholder="说明驳回原因，成员会收到通知"></textarea></label>
        <p v-else class="member-progress-note">通过后立即生效{{ decide.record?.recordType === 'milestone' ? '，时间节点通过会自动推进政治面貌' : '' }}。</p>
        <p v-if="decide.error" class="pa-error" role="alert">{{ decide.error }}</p>
      </form>
      <div class="pa-dialog-foot">
        <button type="button" class="pa-button" @click="decide.open = false; decideDialog?.close()">取消</button>
        <button type="button" class="pa-button" :class="decide.decision === 'approved' ? 'is-primary' : 'is-danger'" :disabled="decide.busy" @click="submitDecide">{{ decide.busy ? '正在提交…' : '确认' }}</button>
      </div>
    </dialog>

    <dialog ref="memberDialog" @close="memberForm.open = false">
      <div class="pa-dialog-head">
        <h2>编辑成员资料</h2>
        <button class="pa-button is-small" aria-label="关闭" @click="memberForm.open = false; memberDialog?.close()"><PartyIcon name="close" :size="15"/></button>
      </div>
      <form class="pa-dialog-body" @submit.prevent="submitMember">
        <label class="pa-field">政治面貌
          <select v-model="memberForm.politicalStatus" class="pa-input">
            <option v-for="status in POLITICAL_STATUSES" :key="status" :value="status">{{ status }}</option>
          </select>
        </label>
        <template v-if="isTeacherRole">
          <label class="pa-field">学号<input v-model="memberForm.studentNo" class="pa-input" maxlength="50"></label>
          <label class="pa-field">出生年月<input v-model="memberForm.birthDate" class="pa-input" placeholder="如 2004-06"></label>
          <label class="pa-field">培养评价
            <select v-model="memberForm.verdict" class="pa-input">
              <option value="">待评价</option>
              <option value="符合">符合</option>
              <option value="不符合">不符合</option>
            </select>
          </label>
        </template>
        <p class="member-progress-note">普通成员的政治面貌应随时间节点审核自动推进；此处仅用于纠错修订。</p>
        <p v-if="memberForm.error" class="pa-error" role="alert">{{ memberForm.error }}</p>
      </form>
      <div class="pa-dialog-foot">
        <button type="button" class="pa-button" @click="memberForm.open = false; memberDialog?.close()">取消</button>
        <button type="button" class="pa-button is-primary" :disabled="memberForm.busy" @click="submitMember">{{ memberForm.busy ? '正在保存…' : '保存' }}</button>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.member-head{display:grid;gap:18px}
.member-id{display:flex;gap:16px;align-items:center;flex-wrap:wrap}
.member-title h1{font-size:24px;font-weight:600}
.member-title h1 small{font-size:13px;color:var(--pa-muted);font-weight:400;margin-left:6px}
.member-title p{color:var(--pa-muted);font-size:12px;margin-top:4px}
.member-status{margin-left:auto;border:1px solid var(--c,#999);color:var(--c,#999);border-radius:14px;padding:5px 13px;font-size:12px;font-weight:600;flex-shrink:0}
.member-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin:0}
.member-facts dt{font-size:11px;color:var(--pa-muted)}
.member-facts dd{margin:2px 0 0;font-size:13px;font-weight:500}
.member-actions{display:flex;gap:10px;flex-wrap:wrap}
.member-progress{display:grid;gap:18px}
.milestone-strip{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}
.milestone{display:grid;gap:4px;justify-items:center;text-align:center;font-size:12px;color:var(--pa-muted);padding:10px 6px;border:1px solid var(--pa-line);border-radius:9px;background:#fff}
.milestone i{width:10px;height:10px;border-radius:50%;background:#e4d5d0}
.milestone span{line-height:1.4}
.milestone small{font-size:10px}
.milestone.is-done{border-color:#e0c9c5;background:var(--pa-soft)}
.milestone.is-done i{background:var(--pa-red)}
.milestone.is-done span{color:var(--pa-ink);font-weight:600}
.bars{display:grid;gap:10px}
.bar{display:grid;grid-template-columns:86px 1fr 150px;gap:12px;align-items:center;font-size:12px}
.bar-track{height:9px;border-radius:5px;background:#f0e4e0;overflow:hidden;display:block}
.bar-track i{display:block;height:100%;background:var(--pa-red);border-radius:5px;transition:width .3s}
.bar-value{color:var(--pa-muted);text-align:right}
.member-progress-note{font-size:12px;color:var(--pa-muted)}
.member-head-actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.member-filter{min-height:44px;width:auto}
.timeline{list-style:none;margin:0;padding:0;display:grid;gap:12px}
.timeline-item{border:1px solid var(--pa-line);border-radius:11px;padding:16px 18px;background:#fff;display:grid;gap:10px}
.timeline-item[data-status='approved']{border-left:3px solid #2c6a33}
.timeline-item[data-status='pending']{border-left:3px solid #c9a15e}
.timeline-item[data-status='rejected']{border-left:3px solid #9e3a30}
.timeline-head{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.timeline-kind{font-size:11px;background:var(--pa-soft);color:var(--pa-red);border-radius:5px;padding:3px 8px;flex-shrink:0}
/* 三类记录按类型区分颜色（2026-11 测试反馈）：时间节点=党务红（默认）、学时活动=蓝、志愿活动=绿。 */
.timeline-kind[data-type='study']{background:#e7f0fa;color:#2b5fa8}
.timeline-kind[data-type='volunteer']{background:#e8f2ea;color:#2c6a33}
.timeline-item[data-type='study']{background:#f8fbfe}
.timeline-item[data-type='volunteer']{background:#f8fcf8}
.timeline-head strong{font-size:14px}
.timeline-status{font-size:11px;border-radius:5px;padding:3px 8px;background:#f1f2f4;color:var(--pa-muted)}
.timeline-status[data-status='approved']{background:#e8f2ea;color:#2c6a33}
.timeline-status[data-status='pending']{background:#faf3e4;color:#8a6116}
.timeline-status[data-status='rejected']{background:#fff0ed;color:#9e3a30}
.timeline-date{margin-left:auto;font-size:12px;color:var(--pa-muted);display:inline-flex;gap:5px;align-items:center}
.timeline-facts{display:flex;gap:18px;flex-wrap:wrap;margin:0;font-size:12px}
.timeline-facts dt{color:var(--pa-muted);display:inline}
.timeline-facts dd{display:inline;margin:0;font-weight:500}
.timeline-content{font-size:13px;color:var(--pa-ink);white-space:pre-wrap;overflow-wrap:anywhere}
.timeline-meta{display:grid;gap:4px}
.timeline-meta small{font-size:11px;color:var(--pa-muted)}
.timeline-note{color:#9e3a30}
.file-toggle{border:0;background:none;padding:0;font:inherit;font-size:11px;color:var(--pa-red);cursor:pointer}
.file-toggle:hover{text-decoration:underline}
.record-files{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:4px}
.record-files-empty{font-size:11px;color:var(--pa-muted)}
.record-file{display:flex;gap:6px;align-items:center;width:100%;border:1px solid var(--pa-line);background:#fff;border-radius:6px;padding:5px 8px;font-size:11px;text-align:left;cursor:pointer}
.record-file:hover{border-color:var(--pa-red)}
.record-file span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.record-file small{color:var(--pa-muted);flex-shrink:0}
.timeline-actions{display:flex;gap:8px;flex-wrap:wrap;border-top:1px dashed var(--pa-line);padding-top:10px}
.decide-target{font-size:13px;font-weight:600}
@media(max-width:800px){.milestone-strip{grid-template-columns:repeat(2,1fr)}.bar{grid-template-columns:74px 1fr;grid-template-rows:auto auto}.bar-value{grid-column:2;text-align:left}}
</style>

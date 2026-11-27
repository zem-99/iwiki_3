<script setup lang="ts">
/**
 * 团支书「材料报送」5 步向导（PRD 2.1）。
 *
 * 已落地：Step1 会议信息（含 2/3 出席校验）、Step2 勾选推优对象与票数、
 * 草稿全程自动保存、Step5 打包提交与回执（提交时按「甲」方案写 A 线状态）。
 * Step3/4 的表格生成与在线预览依赖 C 线文档引擎，接入前统一显示「敬请期待」。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { partyApi } from './api';
import type { ReportContext, ReportFileRow, ReportHistoryItem, ReportMember, ReportSubmission } from './types';

const context = ref<ReportContext | null>(null);
const loading = ref(true);
const error = ref('');
const notice = ref('');
const saving = ref(false);
const submitting = ref(false);
const submission = ref<ReportSubmission | null>(null);
const step = ref(1);
const receipt = ref<{ receiptNo: string; appliedStage: number } | null>(null);
/** 提交说明（随材料一起带给老师，PRD 2.1 Step5） */
const submitNote = ref('');

const form = reactive({
  classId: '',
  term: '',
  branchName: '',
  meetingAt: '',
  meetingPlace: '',
  memberTotal: 0,
  attendCount: 0,
  newsText: '',
});
/** userId → { selected, votes, applyMode } */
const picks = reactive(new Map<string, { selected: boolean; votes: number; applyMode: 'confirm' | 'proxy' }>());

const steps = ['填写会议信息', '选择推优团员并填票数', '生成会议登记表', '生成个人推优表', '打包提交'];

const members = computed<ReportMember[]>(() => context.value?.members ?? []);
const selectedMembers = computed(() => members.value.filter((m) => picks.get(m.userId)?.selected));
const quorumNeed = computed(() => Math.ceil((form.memberTotal * 2) / 3));
const quorumOk = computed(() => form.memberTotal > 0 && form.attendCount >= quorumNeed.value && form.attendCount <= form.memberTotal);
const locked = computed(() => submission.value?.status === 'archived' || submission.value?.status === 'submitted');
const engineReady = computed(() => Boolean(submission.value?.engineReady ?? context.value?.submission?.engineReady));

function fill(data: ReportContext) {
  context.value = data;
  form.classId = data.classId;
  form.term = data.term;
  form.branchName = data.branchName;
  const existing = data.submission;
  submission.value = existing;
  form.meetingAt = existing?.meetingAt ?? '';
  form.meetingPlace = existing?.meetingPlace ?? '';
  form.memberTotal = existing?.memberTotal || data.memberTotal;
  form.attendCount = existing?.attendCount ?? 0;
  form.newsText = existing?.newsText ?? '';
  if (existing?.branchName) form.branchName = existing.branchName;
  picks.clear();
  for (const member of data.members) {
    const chosen = existing?.members?.find((m) => m.userId === member.userId);
    picks.set(member.userId, {
      selected: Boolean(chosen) || member.selected,
      votes: chosen?.votes ?? member.votes ?? 0,
      applyMode: (chosen?.applyMode as 'confirm' | 'proxy') ?? member.applyMode,
    });
  }
  if (existing?.status === 'submitted' || existing?.status === 'archived') step.value = 5;
  // 记录指纹：值没变就不触发自动保存
  snapshot = formSignature();
}

async function load(classId?: string, term?: string) {
  loading.value = true;
  error.value = '';
  try {
    fill(await partyApi.reportContext({ classId: classId || undefined, term: term || undefined }));
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '报送信息加载失败';
  } finally {
    loading.value = false;
  }
}

/** 草稿自动保存：改动 700ms 后落库，避免误退出丢数据（PRD 2.1 ps3）。 */
let timer: ReturnType<typeof setTimeout> | null = null;
let armed = false;
/** 载入时的表单指纹：值没变就不写库，避免「只是打开页面」也生成/覆盖草稿（退回原因会被冲掉） */
let snapshot = '';

function formSignature() {
  return JSON.stringify({
    branchName: form.branchName,
    meetingAt: form.meetingAt,
    meetingPlace: form.meetingPlace,
    memberTotal: form.memberTotal,
    attendCount: form.attendCount,
    newsText: form.newsText,
    picks: [...picks.entries()]
      .map(([user, entry]) => [user, entry.selected ? 1 : 0, entry.votes])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  });
}

function scheduleSave() {
  if (!armed || locked.value || !form.classId) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void save(), 700);
}
async function save() {
  if (!form.classId) return;
  if (formSignature() === snapshot) return;
  saving.value = true;
  try {
    const { submission: saved } = await partyApi.saveReportDraft({
      classId: form.classId,
      term: form.term,
      branchName: form.branchName || undefined,
      meetingAt: form.meetingAt || undefined,
      meetingPlace: form.meetingPlace || undefined,
      memberTotal: form.memberTotal,
      attendCount: form.attendCount,
      newsText: form.newsText,
      members: selectedMembers.value.map((m) => ({
        userId: m.userId,
        votes: picks.get(m.userId)?.votes ?? 0,
        applyMode: picks.get(m.userId)?.applyMode ?? m.applyMode,
      })),
      expectedVersion: submission.value?.version,
    });
    submission.value = saved;
    snapshot = formSignature();
    notice.value = `草稿已自动保存 · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '草稿保存失败';
  } finally {
    saving.value = false;
  }
}

watch(() => [form.branchName, form.meetingAt, form.meetingPlace, form.memberTotal, form.attendCount, form.newsText], scheduleSave);
watch(() => [...picks.entries()].map(([k, v]) => `${k}:${v.selected ? 1 : 0}:${v.votes}`).join('|'), scheduleSave);

function toggleMember(member: ReportMember) {
  if (locked.value) return;
  const entry = picks.get(member.userId);
  if (!entry) return;
  if (!entry.selected && !member.eligible) {
    error.value = `${member.name} 当前政治面貌为「${member.politicalStatus}」，不在本次推优范围内`;
    return;
  }
  entry.selected = !entry.selected;
  if (entry.selected && !entry.votes) entry.votes = 0;
}

/** 与后端 isPassedByVotes 同口径：票数必须超过出席人数的一半 */
function passedOf(member: ReportMember): boolean | null {
  if (!form.attendCount) return null;
  const votes = picks.get(member.userId)?.votes ?? 0;
  return votes * 2 > form.attendCount;
}
const passedMembers = computed(() => selectedMembers.value.filter((m) => passedOf(m) === true));
/** 是否已勾选：未勾选的人票数仍留在表单里，但不算「过半」 */
function isPicked(member: ReportMember) {
  return Boolean(picks.get(member.userId)?.selected);
}
/** Step1 → Step2 的轻校验：三项必填齐了才放行（提交时还会做 2/3 的强校验） */
const stepOneReady = computed(() => Boolean(form.meetingAt && form.meetingPlace.trim() && form.attendCount > 0));

/* ---------------- 五步闯关：过一关才解锁下一关（PRD 2.1 逐关填报） ----------------
 * 1 会议信息：三项必填 + 出席达 2/3（会议有效），否则后面全是无效材料；
 * 2 选人填票：至少勾 1 人，且每人票数都填了（默认 0 视为没填）；
 * 3 会议登记表：新闻稿是表格第 2 页的内容，空着等于表格不完整；
 * 4 个人推优表：至少一人票数过半，否则第 5 步提交必被拒。
 * 已提交 / 已归档批次是只读回看，不再设关卡（回执在最后一步）。
 */
const stepOneDone = computed(() => stepOneReady.value && quorumOk.value);
const stepTwoDone = computed(() => selectedMembers.value.length > 0
  && selectedMembers.value.every(m => (picks.get(m.userId)?.votes ?? 0) > 0));
const stepThreeDone = computed(() => form.newsText.trim().length > 0);
const stepFourDone = computed(() => passedMembers.value.length > 0);
const unlockedStep = computed(() => {
  if (locked.value) return steps.length;
  if (!stepOneDone.value) return 1;
  if (!stepTwoDone.value) return 2;
  if (!stepThreeDone.value) return 3;
  if (!stepFourDone.value) return 4;
  return 5;
});
const canEnter = (n: number) => n <= unlockedStep.value;
/** 条件被改坏（例如回头取消勾选）时自动退回当前允许的最远一步，不留「越关」状态 */
watch(unlockedStep, (n) => { if (step.value > n) step.value = n; });

function setVotes(member: ReportMember, value: string) {
  const entry = picks.get(member.userId);
  if (!entry) return;
  const parsed = Number(value.replace(/[^\d]/g, '')) || 0;
  entry.votes = Math.min(parsed, form.attendCount || parsed);
}

async function submit() {
  if (submitting.value) return;
  if (!selectedMembers.value.length) {
    error.value = '请至少勾选 1 人';
    return;
  }
  if (!quorumOk.value) {
    error.value = `出席人数不足三分之二（至少 ${quorumNeed.value} 人）`;
    return;
  }
  if (!context.value?.signature.hasSignature) {
    error.value = '请先上传电子签名';
    return;
  }
  if (!passedMembers.value.length) {
    error.value = '没有票数过半的推优对象，请核对票数';
    return;
  }
  submitting.value = true;
  error.value = '';
  try {
    if (timer) clearTimeout(timer);
    if (!submission.value) await save();
    if (!submission.value) {
      error.value = '请先填写会议信息';
      return;
    }
    const result = await partyApi.submitReport(submission.value.id, submitNote.value.trim());
    submission.value = result.submission;
    receipt.value = { receiptNo: result.receiptNo, appliedStage: result.appliedStage };
    step.value = 5;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '提交失败';
  } finally {
    submitting.value = false;
  }
}

function statusTag(status: string) {
  return { draft: '草稿', submitted: '已提交', returned: '已退回', archived: '已归档' }[status] ?? status;
}

/* ---------------- 附件：出席团员签字照 / 会议照片 ---------------- */
const files = computed<ReportFileRow[]>(() => submission.value?.files ?? []);
const thumbs = reactive(new Map<string, string>());
const uploading = ref<'' | 'signature-sheet' | 'meeting-photo'>('');

async function loadThumbs() {
  for (const file of files.value) {
    if (thumbs.has(file.id)) continue;
    if (file.kind !== 'signature-sheet' && file.kind !== 'meeting-photo') continue;
    try {
      const blob = await partyApi.reportFileBlob(file.id);
      thumbs.set(file.id, URL.createObjectURL(blob));
    } catch {
      /* 缩略图失败不影响主流程 */
    }
  }
}

async function uploadFiles(kind: 'signature-sheet' | 'meeting-photo', event: Event) {
  const input = event.target as HTMLInputElement;
  const picked = [...(input.files ?? [])];
  input.value = '';
  if (!picked.length) return;
  error.value = '';
  uploading.value = kind;
  try {
    // 先确保有草稿批次可挂附件
    if (!submission.value) {
      if (timer) clearTimeout(timer);
      await save();
    }
    if (!submission.value) throw new Error('请先保存草稿');
    for (const file of picked) {
      if (!/^image\/(png|jpe?g)$/.test(file.type)) {
        error.value = `「${file.name}」不是 PNG/JPG 图片，已跳过`;
        continue;
      }
      if (file.size > 20 * 1024 * 1024) {
        error.value = `「${file.name}」超过 20MB，已跳过`;
        continue;
      }
      const saved = await partyApi.uploadReportFile(submission.value.id, kind, file);
      submission.value.files = [...(submission.value.files ?? []), saved];
      thumbs.set(saved.id, URL.createObjectURL(file));
    }
    notice.value = '已上传';
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '附件上传失败';
  } finally {
    uploading.value = '';
  }
}

async function removeFile(file: ReportFileRow) {
  if (!window.confirm(`删除附件「${file.name}」？`)) return;
  try {
    await partyApi.deleteReportFile(file.id);
    if (submission.value) submission.value.files = (submission.value.files ?? []).filter((f) => f.id !== file.id);
    const url = thumbs.get(file.id);
    if (url) URL.revokeObjectURL(url);
    thumbs.delete(file.id);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '删除失败';
  }
}

function kindFiles(kind: 'signature-sheet' | 'meeting-photo') {
  return files.value.filter((file) => file.kind === kind);
}

/* ---------------- 统一命名（PRD 2.1 ps2） ----------------
 * 服务端在 DTO 里给出 names；批次还没落库时按同一规则在本地推导，保证界面名字一致。
 */
const COLLEGE = '软件工程学院';
function termOfForm() {
  return form.term || context.value?.term || '';
}
function branchLabel() {
  return form.branchName || `${context.value?.classLabel ?? ''}${COLLEGE}团支部`;
}
function meetingName(_classLabel?: string) {
  return submission.value?.names?.meeting
    ?? `${branchLabel()}推优入党会议登记表${termOfForm() ? `_${termOfForm()}` : ''}.docx`;
}
function personalName(userId: string, studentName: string) {
  const fromServer = submission.value?.personalDocs?.find((item) => item.userId === userId)?.fileName;
  if (fromServer) return fromServer;
  const base = branchLabel().replace(/团支部$/, '团组织');
  return `${base}${studentName}入党积极分子推优登记表${termOfForm() ? `_${termOfForm()}` : ''}.docx`;
}
function zipName() {
  const classLabel = context.value?.classLabel ?? '';
  return submission.value?.names?.zip
    ?? `${classLabel}推优材料${termOfForm() ? `_${termOfForm()}` : ''}.zip`;
}

/* ---------------- 报送记录（含已归档批次） ---------------- */
const history = ref<ReportHistoryItem[]>([]);
const historyOpen = ref(false);
async function loadHistory() {
  if (!context.value) return;
  try {
    history.value = (await partyApi.reportHistory({ classId: context.value.classId })).items;
  } catch {
    history.value = [];
  }
}
function toggleHistory() {
  historyOpen.value = !historyOpen.value;
  if (historyOpen.value) void loadHistory();
}

onMounted(async () => {
  await load();
  armed = true;
  await loadThumbs();
});
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
  for (const url of thumbs.values()) URL.revokeObjectURL(url);
  thumbs.clear();
});
</script>

<template>
  <section class="rp">
    <header class="rp-head">
      <div>
        <p class="rp-eyebrow">Material Submission</p>
        <h1 class="rp-title">材料报送</h1>
        <p class="rp-sub">推优大会结束后填报，提交至党务老师归档。</p>
      </div>
      <div class="rp-meta">
        <label v-if="context && context.classes.length > 1" class="rp-select">
          <select class="pa-input" :value="context.classId" :disabled="locked" @change="load(($event.target as HTMLSelectElement).value, form.term)">
            <option v-for="klass in context.classes" :key="klass.id" :value="klass.id">{{ klass.label }}</option>
          </select>
        </label>
        <span v-else-if="context">{{ context.classLabel }}</span>
        <label v-if="context" class="rp-select">
          <select v-model="form.term" class="pa-input" :disabled="locked" @change="load(form.classId, form.term)">
            <option v-for="term in context.termOptions" :key="term" :value="term">{{ term }}</option>
          </select>
        </label>
        <span v-if="saving" class="rp-saving">保存中…</span>
      </div>
    </header>

    <p v-if="error" class="pa-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="pa-toast" role="status">{{ notice }}</p>
    <p v-if="submission?.status === 'returned' && submission.returnReason" class="pa-error" role="alert">
      材料被退回：{{ submission.returnReason }}
    </p>

    <div v-if="loading" class="pa-empty"><h2>正在加载…</h2></div>
    <template v-else-if="context">
      <ol class="rp-steps">
        <li
          v-for="(label, index) in steps"
          :key="label"
          :class="{ 'is-active': step === index + 1, 'is-done': step > index + 1, 'is-locked': !canEnter(index + 1) }"
        >
          <button
            type="button"
            :disabled="!canEnter(index + 1)"
            :title="canEnter(index + 1) ? undefined : `先完成第 ${index} 步`"
            @click="step = index + 1"
          >
            <span class="rp-step-no">{{ step > index + 1 ? '✓' : index + 1 }}</span>
            <span class="rp-step-label">{{ label }}</span>
          </button>
        </li>
      </ol>

      <!-- Step 1 会议信息 -->
      <div v-show="step === 1" class="rp-card">
        <div class="rp-card-head"><h3>推优会议信息</h3></div>
        <div class="rp-form">
          <div class="rp-row">
            <span class="rp-label">团支部名称</span>
            <input v-model="form.branchName" class="pa-input" maxlength="80" :disabled="locked" />
            <span class="rp-chip">自动生成 · 可修改</span>
          </div>
          <div class="rp-row">
            <span class="rp-label">团支部团员总数</span>
            <input v-model.number="form.memberTotal" class="pa-input" type="number" min="0" :disabled="locked" />
            <span class="rp-chip">自动读取 · 可修改</span>
          </div>
          <div class="rp-row">
            <span class="rp-label">推优时间</span>
            <input v-model="form.meetingAt" class="pa-input" type="date" :disabled="locked" />
            <span />
          </div>
          <div class="rp-row">
            <span class="rp-label">推优地点</span>
            <input v-model="form.meetingPlace" class="pa-input" placeholder="如：软件学院楼 302 会议室" :disabled="locked" />
            <span />
          </div>
          <div class="rp-row">
            <span class="rp-label">出席团员大会人数</span>
            <div class="rp-attend">
              <input v-model.number="form.attendCount" class="pa-input" type="number" min="0" :disabled="locked" />
              <small v-if="!form.attendCount" class="rp-note">应到 {{ form.memberTotal }} 人，至少 {{ quorumNeed }} 人</small>
              <small v-else-if="quorumOk" class="rp-note is-ok">已超过团员总数的三分之二，会议有效</small>
              <small v-else class="rp-note is-bad">不足三分之二（至少 {{ quorumNeed }} 人），会议无效</small>
            </div>
          </div>
        </div>
        <div class="rp-actions">
          <span v-if="!stepOneDone" class="rp-hint">
            {{ stepOneReady ? '出席人数不足三分之二，无法继续' : '请填写推优时间、地点与出席人数' }}
          </span>
          <button class="pa-button is-primary" type="button" :disabled="!stepOneDone" @click="step = 2">
            下一步 · 选择推优团员
          </button>
        </div>
      </div>

      <!-- Step 2 选人填票 -->
      <div v-show="step === 2" class="rp-card">
        <div class="rp-card-head">
          <h3>选择推优团员并填写票数</h3>
          <div class="rp-chips">
            <span class="rp-chip is-red">已勾选 {{ selectedMembers.length }} 人</span>
            <span class="rp-chip">团员总数 {{ form.memberTotal }}</span>
          </div>
        </div>
        <p class="rp-tip">已线上申请的勾选后自动确认，未申请的勾选后代发。</p>

        <div class="rp-table-wrap">
          <table class="rp-table">
            <thead>
              <tr>
                <th class="rp-col-pick"><span class="pa-sr-only">勾选</span></th>
                <th>姓名</th>
                <th>学号</th>
                <th>政治面貌</th>
                <th>线上申请状态</th>
                <th>同意推优票数</th>
                <th>结果</th>
                <th>个人推优表</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="member in members"
                :key="member.userId"
                :class="{ 'is-picked': picks.get(member.userId)?.selected, 'is-off': !member.eligible && !picks.get(member.userId)?.selected }"
              >
                <td class="rp-col-pick">
                  <input
                    type="checkbox"
                    :checked="picks.get(member.userId)?.selected"
                    :disabled="locked || (!member.eligible && !picks.get(member.userId)?.selected)"
                    @change="toggleMember(member)"
                  />
                </td>
                <td class="rp-strong">
                  {{ member.name }}<span v-if="member.isSecretary" class="rp-mini">团支书</span>
                </td>
                <td class="rp-muted">{{ member.studentNo || '—' }}</td>
                <td class="rp-muted">{{ member.politicalStatus }}</td>
                <td>
                  <span class="rp-chip" :class="member.applyMode === 'confirm' ? 'is-green' : 'is-orange'">
                    {{ member.applyMode === 'confirm' ? '已申请 · 一键确认' : '未申请 · 代发' }}
                  </span>
                </td>
                <td>
                  <input
                    v-if="picks.get(member.userId)?.selected"
                    class="rp-votes"
                    inputmode="numeric"
                    :value="picks.get(member.userId)?.votes ?? 0"
                    :disabled="locked"
                    @input="setVotes(member, ($event.target as HTMLInputElement).value)"
                  />
                  <span v-else class="rp-muted">—</span>
                </td>
                <td>
                  <template v-if="isPicked(member)">
                    <span v-if="passedOf(member) === true" class="rp-note is-ok">过半</span>
                    <span v-else-if="passedOf(member) === false" class="rp-note is-bad">未过半</span>
                    <span v-else class="rp-muted">—</span>
                  </template>
                  <span v-else class="rp-muted">—</span>
                </td>
                <td class="rp-muted">{{ isPicked(member) && passedOf(member) === true ? '待生成' : '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="rp-summary">
          <span>已勾选 <b>{{ selectedMembers.length }}</b> 人 · 票数过半 <b>{{ passedMembers.length }}</b> 人</span>
          <span class="rp-muted">出席 {{ form.attendCount }} / {{ form.memberTotal }} 人</span>
        </div>

        <div class="rp-actions">
          <span v-if="!stepTwoDone" class="rp-hint">请至少勾选 1 人并填入票数</span>
          <button class="pa-button" type="button" @click="step = 1">上一步</button>
          <button class="pa-button is-primary" type="button" :disabled="!stepTwoDone" @click="step = 3">
            下一步 · 生成会议登记表
          </button>
        </div>
      </div>

      <!-- Step 3 会议登记表 -->
      <div v-show="step === 3" class="rp-card">
        <div class="rp-card-head">
          <h3>推优入党会议登记表</h3>
          <span class="rp-chip">{{ engineReady ? '可生成' : '待生成' }}</span>
        </div>
        <p class="rp-tip">{{ meetingName() }}</p>

        <div class="rp-form">
          <div class="rp-row rp-row--top">
            <span class="rp-label">新闻稿 / 会议纪要</span>
            <textarea v-model="form.newsText" class="pa-input rp-textarea" rows="5" placeholder="约 200 字，用于表格第 2 页" :disabled="locked"></textarea>
            <span />
          </div>
        </div>

        <div class="rp-uploads">
          <section
            v-for="zone in ([
              { kind: 'signature-sheet' as const, title: '出席团员签字', hint: '手写签名拍照，可多张' },
              { kind: 'meeting-photo' as const, title: '会议现场照片', hint: '横竖混排均可' },
            ])"
            :key="zone.kind"
            class="rp-upload"
          >
            <header>
              <div>
                <strong>{{ zone.title }}</strong>
                <small>{{ zone.hint }}</small>
              </div>
              <label class="pa-button is-small" :class="{ 'is-disabled': locked }">
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  multiple
                  hidden
                  :disabled="locked || uploading === zone.kind"
                  @change="uploadFiles(zone.kind, $event)"
                />
                {{ uploading === zone.kind ? '上传中…' : '上传图片' }}
              </label>
            </header>
            <ul v-if="kindFiles(zone.kind).length" class="rp-thumbs">
              <li v-for="file in kindFiles(zone.kind)" :key="file.id">
                <img v-if="thumbs.get(file.id)" :src="thumbs.get(file.id)" :alt="file.name" />
                <span v-else class="rp-thumb-ph">图片</span>
                <button v-if="!locked" type="button" class="rp-thumb-del" :aria-label="`删除 ${file.name}`" @click="removeFile(file)">×</button>
              </li>
            </ul>
            <p v-else class="rp-upload-empty">未上传</p>
          </section>
        </div>

        <div class="rp-actions">
          <button class="pa-button" type="button" @click="step = 2">上一步</button>
          <button class="pa-button is-primary" type="button" :disabled="!stepThreeDone" @click="step = 4">
            下一步 · 生成个人推优表
          </button>
        </div>
      </div>

      <!-- Step 4 个人推优表 -->
      <div v-show="step === 4" class="rp-card">
        <div class="rp-card-head">
          <h3>入党积极分子推优登记表</h3>
          <span class="rp-chip">共 {{ passedMembers.length }} 份</span>
        </div>
        <p class="rp-tip">仅票数过半的推优对象生成个人表。</p>

        <div class="rp-table-wrap">
          <table class="rp-table">
            <thead>
              <tr><th>文件名称</th><th>票数</th><th>状态</th><th class="rp-col-act">操作</th></tr>
            </thead>
            <tbody>
              <tr v-for="member in passedMembers" :key="member.userId">
                <td class="rp-file">{{ personalName(member.userId, member.name) }}</td>
                <td class="rp-muted">{{ picks.get(member.userId)?.votes ?? 0 }} · 过半</td>
                <td><span class="rp-chip">{{ engineReady ? '已生成' : '待生成' }}</span></td>
                <td class="rp-col-act">
                  <button class="rp-link" type="button" disabled>预览</button>
                  <button class="rp-link" type="button" disabled>下载</button>
                </td>
              </tr>
              <tr v-if="!passedMembers.length">
                <td colspan="4" class="rp-muted">还没有票数过半的推优对象</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="rp-actions">
          <span v-if="!stepFourDone" class="rp-hint">至少一人票数过半才能提交</span>
          <button class="pa-button" type="button" @click="step = 3">上一步</button>
          <button class="pa-button is-primary" type="button" :disabled="!stepFourDone" @click="step = 5">
            下一步 · 打包提交
          </button>
        </div>
      </div>

      <!-- Step 5 打包提交 -->
      <template v-if="step === 5">
        <div v-if="receipt || submission?.status === 'submitted' || submission?.status === 'archived'" class="rp-success">
          <span class="rp-success-icon" aria-hidden="true">✓</span>
          <h2>提交成功</h2>
          <p class="rp-sub">
            推优材料已送达党务老师，等待审核归档。<template v-if="receipt">本次确认 {{ receipt.appliedStage }} 名同学的入党积极分子节点。</template>
          </p>
          <dl class="rp-info">
            <div><dt>材料包</dt><dd>{{ zipName() }}</dd></div>
            <div><dt>文件数</dt><dd>{{ 1 + (submission?.members?.filter((m) => m.passed !== 0).length ?? passedMembers.length) }} 个（汇总表 1 份 + 个人表 {{ submission?.members?.filter((m) => m.passed !== 0).length ?? passedMembers.length }} 份）</dd></div>
            <div><dt>提交时间</dt><dd>{{ (submission?.submittedAt ?? '').slice(0, 16).replace('T', ' ') || '—' }}</dd></div>
            <div><dt>回执编号</dt><dd>{{ submission?.receiptNo ?? '—' }}</dd></div>
            <div><dt>状态</dt><dd>{{ statusTag(submission?.status ?? 'submitted') }}</dd></div>
            <div v-if="submission?.submitNote"><dt>提交说明</dt><dd>{{ submission.submitNote }}</dd></div>
          </dl>
          <p class="rp-foot-note">回执编号可在下方「报送记录」查询。</p>
        </div>

        <template v-else>
          <div class="rp-card">
            <div class="rp-card-head">
              <h3>材料包</h3>
              <div class="rp-chips">
                <span class="rp-chip">{{ 1 + passedMembers.length }} 个文件</span>
              </div>
            </div>
            <div class="rp-table-wrap">
              <table class="rp-table">
                <thead>
                  <tr><th>文件名称</th><th>类型</th><th>状态</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <td class="rp-file">{{ meetingName() }}</td>
                    <td class="rp-muted">汇总表（2 页）</td>
                    <td><span class="rp-chip">待生成</span></td>
                  </tr>
                  <tr v-for="member in passedMembers" :key="member.userId">
                    <td class="rp-file">{{ personalName(member.userId, member.name) }}</td>
                    <td class="rp-muted">个人表</td>
                    <td><span class="rp-chip">待生成</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p class="rp-foot-note">系统自动打包 · 接收人：党务老师</p>
            <div class="rp-actions">
              <button class="pa-button" type="button" @click="step = 4">上一步</button>
              <button
                class="pa-button is-primary"
                type="button"
                :disabled="submitting || !quorumOk || !passedMembers.length"
                @click="submit"
              >
                {{ submitting ? '提交中…' : '提交党务老师' }}
              </button>
            </div>
          </div>

          <div class="rp-card">
            <div class="rp-card-head"><h3>提交信息</h3></div>
            <dl class="rp-info rp-info--plain">
              <div><dt>所属团支部</dt><dd>{{ form.branchName }}</dd></div>
              <div><dt>接收人</dt><dd>党务老师</dd></div>
            </dl>
            <label class="rp-field">
              <span class="pa-sr-only">提交说明</span>
              <textarea
                v-model="submitNote"
                class="pa-input rp-textarea"
                rows="3"
                maxlength="500"
                placeholder="提交说明（选填，如：本次推优 3 人，材料已核对）"
              ></textarea>
            </label>
            <p v-if="context && !context.signature.hasSignature" class="rp-note is-bad rp-block-note">
              未上传电子签名，会议登记表无法盖章。<RouterLink :to="{ name: 'party-signature' }" class="rp-link">去上传</RouterLink>
            </p>
            <p class="rp-foot-note">提交后不可修改；老师可在线预览、下载归档，退回补正会通知你重新提交。</p>
          </div>
        </template>
      </template>

      <section class="rp-history">
        <button class="rp-history-toggle" type="button" :aria-expanded="historyOpen" @click="toggleHistory">
          <span>报送记录</span>
          <span class="rp-muted">{{ historyOpen ? '收起' : '展开' }}</span>
        </button>
        <ul v-if="historyOpen" class="rp-history-list">
          <li v-for="item in history" :key="item.id">
            <span class="rp-strong">{{ item.term }}</span>
            <span class="rp-chip" :class="item.status === 'archived' ? 'is-green' : item.status === 'returned' ? 'is-orange' : ''">{{ statusTag(item.status) }}</span>
            <span class="rp-muted">{{ item.memberCount }} 人 · {{ item.fileCount }} 份附件</span>
            <span class="rp-muted">{{ item.receiptNo ?? '—' }}</span>
            <span class="rp-muted">{{ (item.submittedAt ?? '').slice(0, 10) }}</span>
          </li>
          <li v-if="!history?.length" class="rp-muted">暂无记录</li>
        </ul>
      </section>
    </template>
    <div v-else class="pa-empty">
      <h2>无法进入材料报送</h2>
      <p>{{ error || '只有团支书可以填报本班材料。' }}</p>
    </div>
  </section>
</template>

<style scoped>
.rp{max-width:1060px}
.rp-head{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;margin-bottom:20px;flex-wrap:wrap}
.rp-eyebrow{margin:0 0 8px;font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:#9aa0a6;font-weight:600}
.rp-title{margin:0;font-size:28px;font-weight:700;letter-spacing:-.01em}
.rp-sub{margin:6px 0 0;font-size:13px;color:#6b7280;line-height:1.7}
.rp-meta{display:flex;align-items:center;gap:10px;font-size:12px;color:#6b7280;padding-top:6px}
.rp-select .pa-input{min-height:34px;padding:6px 10px;width:auto;min-width:120px;font-size:12px;border-color:#e3e3e3}
.rp-saving{color:var(--pa-red);font-size:11px}

.rp-steps{display:flex;align-items:center;list-style:none;margin:0 0 18px;padding:0;gap:0;overflow-x:auto}
.rp-steps li{display:flex;align-items:center;gap:8px;flex:1 1 auto;min-width:0}
.rp-steps li:not(:last-child)::after{content:"";flex:1 1 40px;min-width:28px;height:0;border-top:1px dashed #d9d9d9;margin:0 14px}
.rp-steps button{display:flex;align-items:center;gap:8px;border:0;background:none;padding:4px 0;color:#9aa0a6;font-size:12px;white-space:nowrap}
.rp-steps button:disabled{cursor:not-allowed}
.rp-step-no{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;background:#f1f1f1;color:#9aa0a6;font-size:11px;font-weight:600;flex:none}
.rp-steps li.is-active button{color:var(--pa-red);font-weight:600}
.rp-steps li.is-active .rp-step-no{background:var(--pa-red);color:#fff}
.rp-steps li.is-done button{color:#3f7a4a}
.rp-steps li.is-done .rp-step-no{background:#eaf5ea;color:#2c8a3e}
.rp-steps li.is-locked button{opacity:.7}

.rp-card{background:#fff;border:1px solid #ececec;border-radius:12px;padding:22px 24px;margin-bottom:14px;box-shadow:0 1px 2px #00000005}
.rp-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.rp-card-head h3{margin:0;font-size:15px;font-weight:600}
.rp-chips{display:flex;gap:8px;flex-wrap:wrap}
.rp-tip{margin:8px 0 0;font-size:12px;color:#8b8f95;line-height:1.7;overflow-wrap:anywhere}
.rp-chip{display:inline-flex;align-items:center;padding:2px 8px;border-radius:5px;background:#f4f4f5;color:#6b7280;font-size:11px;white-space:nowrap;line-height:1.6}
.rp-chip.is-red{background:#fdecea;color:#b02f37}
.rp-chip.is-green{background:#eaf5ea;color:#2c8a3e}
.rp-chip.is-orange{background:#fdf3e6;color:#9a5a1e}

.rp-form{display:grid;gap:14px;margin-top:18px}
.rp-row{display:grid;grid-template-columns:136px minmax(0,1fr) 128px;gap:14px;align-items:center}
.rp-row--top{align-items:start}
.rp-row--top .rp-label{padding-top:10px}
.rp-label{font-size:13px;color:#5f6368}
.rp-attend{grid-column:2 / -1;display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.rp-attend .pa-input{max-width:260px}
.rp-field{display:block;margin-top:16px}
.rp-textarea{resize:vertical;line-height:1.8;min-height:auto}

.rp-actions{display:flex;align-items:center;justify-content:flex-end;gap:10px;margin-top:20px;flex-wrap:wrap}
.rp-hint{margin-right:auto;font-size:12px;color:#a06a63}
.rp-note{font-size:12px}
.rp-note.is-ok{color:#2c8a3e}
.rp-note.is-bad{color:#c0392b}
.rp-block-note{margin:12px 0 0}
.rp-foot-note{margin:12px 0 0;font-size:11px;color:#a1a5aa;line-height:1.7}
.rp-muted{color:#8b8f95}
.rp-strong{font-weight:600}

.rp-table-wrap{overflow-x:auto;margin-top:14px}
.rp-table{width:100%;border-collapse:collapse;font-size:13px;min-width:640px}
.rp-table th{font-size:12px;font-weight:500;color:#8b8f95;text-align:left;padding:0 10px 10px;border-bottom:1px solid #eee;white-space:nowrap}
.rp-table td{padding:11px 10px;border-bottom:1px solid #f4f4f4;vertical-align:middle}
.rp-table tr:last-child td{border-bottom:0}
.rp-table tr.is-picked td{background:#fffbfa}
.rp-table tr.is-off td{opacity:.55}
.rp-col-pick{width:34px;padding-left:0!important}
.rp-col-act{width:110px;text-align:right;white-space:nowrap}
.rp-file{font-size:12px;overflow-wrap:anywhere;max-width:420px}
.rp-mini{margin-left:6px;font-size:10px;color:var(--pa-red)}
.rp-votes{width:74px;border:1px solid #e0d6d2;border-radius:6px;padding:6px 8px;min-height:32px;text-align:center;background:#fff;font:inherit}
.rp-link{border:0;background:none;color:var(--pa-red);font-size:12px;padding:0 6px;cursor:pointer}
.rp-link:disabled{color:#c9c9c9;cursor:not-allowed}

.rp-summary{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:14px;padding:10px 14px;border-radius:8px;background:#f7faf5;border:1px solid #e6f0e2;font-size:12px;color:#4a6b4f;flex-wrap:wrap}
.rp-summary b{font-weight:600}

.rp-uploads{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:18px}
.rp-upload{border:1px dashed #e0e0e0;border-radius:10px;padding:14px;background:#fcfcfc}
.rp-upload header{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:10px}
.rp-upload header strong{display:block;font-size:13px;font-weight:600}
.rp-upload header small{display:block;margin-top:3px;font-size:11px;color:#8b8f95}
.rp-upload .pa-button{cursor:pointer;flex:none}
.rp-upload .pa-button.is-disabled{opacity:.5;pointer-events:none}
.rp-thumbs{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:8px}
.rp-thumbs li{position:relative;border:1px solid #eee;border-radius:6px;overflow:hidden;background:#fff}
.rp-thumbs img{display:block;width:100%;height:64px;object-fit:cover}
.rp-thumb-ph{display:grid;place-items:center;height:64px;font-size:11px;color:#a1a5aa}
.rp-thumb-del{position:absolute;top:3px;right:3px;width:18px;height:18px;border-radius:50%;border:0;background:#00000066;color:#fff;font-size:12px;line-height:1;cursor:pointer}
.rp-upload-empty{margin:0;font-size:11px;color:#a1a5aa}

.rp-success{background:#fff;border:1px solid #ececec;border-radius:12px;padding:36px 24px 30px;text-align:center;margin-bottom:14px;box-shadow:0 1px 2px #00000005}
.rp-success-icon{display:inline-flex;align-items:center;justify-content:center;width:46px;height:46px;border-radius:50%;background:#eaf5ea;color:#2c8a3e;font-size:22px;margin-bottom:12px}
.rp-success h2{margin:0;font-size:20px;font-weight:700}
.rp-info{max-width:540px;margin:20px auto 0;padding:14px 18px;border-radius:8px;background:#fafafa;display:grid;gap:8px;text-align:left;font-size:12px}
.rp-info div{display:flex;gap:14px;align-items:flex-start}
.rp-info dt{flex:0 0 76px;color:#8b8f95;margin:0}
.rp-info dd{margin:0;color:#3c4043;overflow-wrap:anywhere}
.rp-info--plain{max-width:none;background:none;padding:0;margin-top:14px}
.rp-success .rp-foot-note{margin-top:16px}

.rp-history{margin-top:18px}
.rp-history-toggle{display:flex;align-items:center;gap:10px;width:100%;padding:6px 0;border:0;background:none;font-size:12px;color:#6b7280;cursor:pointer}
.rp-history-toggle .rp-muted{margin-left:auto;font-size:11px}
.rp-history-list{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:6px}
.rp-history-list li{display:flex;align-items:center;gap:12px;padding:9px 12px;border:1px solid #eee;border-radius:8px;background:#fff;font-size:12px;flex-wrap:wrap}

@media (max-width:720px){
  .rp-row{grid-template-columns:1fr;gap:8px}
  .rp-attend{grid-column:1 / -1}
  .rp-uploads{grid-template-columns:1fr}
  .rp-actions{justify-content:stretch}
  .rp-actions .pa-button{flex:1}
}
</style>

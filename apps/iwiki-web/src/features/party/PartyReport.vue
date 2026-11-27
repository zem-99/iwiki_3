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
const locked = computed(() => submission.value?.status === 'archived' || (submission.value?.status === 'submitted' && !receipt.value));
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
/** Step1 → Step2 的轻校验：三项必填齐了才放行（提交时还会做 2/3 的强校验） */
const stepOneReady = computed(() => Boolean(form.meetingAt && form.meetingPlace.trim() && form.attendCount > 0));

function setVotes(member: ReportMember, value: string) {
  const entry = picks.get(member.userId);
  if (!entry) return;
  const parsed = Number(value.replace(/[^\d]/g, '')) || 0;
  entry.votes = Math.min(parsed, form.attendCount || parsed);
}

async function submit() {
  if (submitting.value) return;
  if (!selectedMembers.value.length) {
    error.value = '请至少勾选一名推优对象';
    return;
  }
  if (!quorumOk.value) {
    error.value = `出席人数不足团员总数的 2/3（应到 ${form.memberTotal} 人，至少 ${quorumNeed.value} 人）`;
    return;
  }
  if (!context.value?.signature.hasSignature) {
    error.value = '请先在「电子签名」上传你的签名——会议登记表需要自动盖章后才能提交';
    return;
  }
  if (!passedMembers.value.length) {
    error.value = '没有任何推优对象票数过半，无法生成个人推优表，请核对票数';
    return;
  }
  submitting.value = true;
  error.value = '';
  try {
    if (timer) clearTimeout(timer);
    if (!submission.value) await save();
    if (!submission.value) {
      error.value = '请先填写会议信息与推优对象后再提交';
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
    notice.value = '附件已上传（原图已保存，白底化 / 排版待文档引擎接入）';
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
  <section class="pa-report">
    <header class="pa-section-head">
      <div>
        <h2>材料报送</h2>
        <p>推优大会结束后填报，提交后党务老师在材料汇总里归档。</p>
      </div>
      <span v-if="submission" class="pa-tag">{{ statusTag(submission.status) }}<template v-if="submission.receiptNo"> · {{ submission.receiptNo }}</template></span>
    </header>

    <p v-if="error" class="pa-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="pa-toast" role="status">{{ notice }}</p>
    <p v-if="submission?.status === 'returned' && submission.returnReason" class="pa-error" role="alert">
      材料被党务老师退回：{{ submission.returnReason }}。修改后可重新提交。
    </p>

    <div v-if="loading" class="pa-empty"><h2>正在加载报送信息…</h2></div>
    <template v-else-if="context">
      <div class="pa-report__meta">
        <label v-if="context.classes.length > 1" class="pa-report__term">
          班级
          <select class="pa-input" :value="context.classId" :disabled="locked" @change="load(($event.target as HTMLSelectElement).value, form.term)">
            <option v-for="klass in context.classes" :key="klass.id" :value="klass.id">{{ klass.label }}</option>
          </select>
        </label>
        <span v-else>{{ context.classLabel }}</span>
        <label class="pa-report__term">
          学期
          <select v-model="form.term" class="pa-input" :disabled="locked" @change="load(form.classId, form.term)">
            <option v-for="term in context.termOptions" :key="term" :value="term">{{ term }}</option>
          </select>
        </label>
        <span v-if="saving" class="pa-report__saving">保存中…</span>
      </div>

      <ol class="pa-steps">
        <li v-for="(label, index) in steps" :key="label" :class="{ 'is-active': step === index + 1, 'is-done': step > index + 1 }">
          <button type="button" @click="step = index + 1"><i>{{ index + 1 }}</i><span>{{ label }}</span></button>
        </li>
      </ol>

      <!-- Step 1 -->
      <div v-show="step === 1" class="pa-card pa-report__pane">
        <h3>推优会议信息</h3>
        <div class="pa-report__grid">
          <label class="pa-field">
            团支部名称
            <input v-model="form.branchName" class="pa-input" maxlength="80" :disabled="locked" />
            <small>自动生成，可手动修改（用于表格标题与文件命名）</small>
          </label>
          <label class="pa-field">
            团员总数
            <input v-model.number="form.memberTotal" class="pa-input" type="number" min="0" :disabled="locked" />
            <small>自动读取，可手动修改</small>
          </label>
          <label class="pa-field">推优时间<input v-model="form.meetingAt" class="pa-input" type="date" :disabled="locked" /></label>
          <label class="pa-field">推优地点<input v-model="form.meetingPlace" class="pa-input" placeholder="如：教学楼 A301" :disabled="locked" /></label>
          <label class="pa-field">
            出席团员大会人数
            <input v-model.number="form.attendCount" class="pa-input" type="number" min="0" :disabled="locked" />
            <small :class="{ 'is-bad': form.attendCount > 0 && !quorumOk }">
              应到 {{ form.memberTotal }} 人，至少出席 {{ quorumNeed }} 人（总数的 2/3）才有效
            </small>
          </label>
        </div>
        <footer class="pa-report__foot">
          <button class="pa-button is-primary" type="button" :disabled="!stepOneReady" @click="step = 2">
            下一步：选择推优团员
          </button>
          <span v-if="!stepOneReady" class="pa-report__count">请先填写推优时间、地点、出席人数</span>
        </footer>
      </div>

      <!-- Step 2 -->
      <div v-show="step === 2" class="pa-card pa-report__pane">
        <h3>选择推优团员并填票数</h3>
        <p class="pa-report__hint">绿标同学已线上申请，勾选后提交时自动确认；橙标同学未申请，勾选即为代发。</p>
        <ul class="pa-members">
          <li v-for="member in members" :key="member.userId" :class="{ 'is-selected': picks.get(member.userId)?.selected, 'is-disabled': !member.eligible && !picks.get(member.userId)?.selected }">
            <label class="pa-members__pick">
              <input
                type="checkbox"
                :checked="picks.get(member.userId)?.selected"
                :disabled="locked || (!member.eligible && !picks.get(member.userId)?.selected)"
                @change="toggleMember(member)"
              />
              <span class="pa-members__name">{{ member.name }}<small v-if="member.isSecretary">团支书</small></span>
            </label>
            <span class="pa-members__no">{{ member.studentNo || '—' }}</span>
            <span class="pa-members__status">{{ member.politicalStatus }}</span>
            <span v-if="picks.get(member.userId)?.selected" class="pa-members__mode">
              <b v-if="member.applyMode === 'confirm'" class="is-confirm">已申请 · 将一键确认</b>
              <b v-else class="is-proxy">未申请 · 勾选后代发</b>
              <b v-if="passedOf(member) === true" class="is-pass">票数过半</b>
              <b v-else-if="passedOf(member) === false" class="is-fail">未过半 · 不生成个人表</b>
            </span>
            <label v-if="picks.get(member.userId)?.selected" class="pa-members__votes">
              票数
              <input
                class="pa-input"
                inputmode="numeric"
                :value="picks.get(member.userId)?.votes ?? 0"
                :disabled="locked"
                @input="setVotes(member, ($event.target as HTMLInputElement).value)"
              />
            </label>
          </li>
        </ul>
        <footer class="pa-report__foot">
          <button class="pa-button" type="button" @click="step = 1">上一步</button>
          <button class="pa-button is-primary" type="button" @click="step = 3">下一步：会议登记表</button>
          <span class="pa-report__count">已选 {{ selectedMembers.length }} 人</span>
        </footer>
      </div>

      <!-- Step 3 -->
      <div v-show="step === 3" class="pa-card pa-report__pane">
        <h3>推优入党会议登记表</h3>
        <p class="pa-report__hint">表格两页，可改新闻稿文字、上传出席团员签字与会议照片（不改变表格结构）。</p>
        <label class="pa-field">
          新闻稿 / 会议纪要
          <textarea v-model="form.newsText" class="pa-input" rows="6" placeholder="填写本次推优大会的简要情况（约 200 字）" :disabled="locked"></textarea>
        </label>

        <div class="pa-uploads">
          <section v-for="zone in ([
            { kind: 'signature-sheet' as const, title: '出席团员签字', hint: '手写签名拍照，可一张长图或多张；系统将自动去底变纯白' },
            { kind: 'meeting-photo' as const, title: '会议现场照片', hint: '多张横竖混排，系统按表格栏位等比例缩放、不裁切' },
          ])" :key="zone.kind" class="pa-upload">
            <header>
              <div>
                <strong>{{ zone.title }}</strong>
                <small>{{ zone.hint }}</small>
              </div>
              <label class="pa-button is-small is-soft" :class="{ 'is-disabled': locked }">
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
            <ul v-if="kindFiles(zone.kind).length" class="pa-upload__grid">
              <li v-for="file in kindFiles(zone.kind)" :key="file.id">
                <img v-if="thumbs.get(file.id)" :src="thumbs.get(file.id)" :alt="file.name" />
                <span v-else class="pa-upload__ph">图片</span>
                <div class="pa-upload__bar">
                  <span class="pa-upload__name" :title="file.name">{{ file.name }}</span>
                  <span v-if="file.processing" class="pa-upload__tag">待白底化 / 排版</span>
                </div>
                <button v-if="!locked" class="pa-upload__del" type="button" :aria-label="`删除 ${file.name}`" @click="removeFile(file)">×</button>
              </li>
            </ul>
            <p v-else class="pa-upload__empty">还没有上传（生成表格时该栏会留空）</p>
          </section>
        </div>

        <div class="pa-soon" role="status">
          <strong>在线生成与预览</strong>
          <p>{{ engineReady ? '文档引擎已接入。' : '文档渲染、白底化与排版正在接入中，敬请期待。' }}</p>
          <button class="pa-button is-soft" type="button" disabled>生成会议登记表</button>
        </div>
        <footer class="pa-report__foot">
          <button class="pa-button" type="button" @click="step = 2">上一步</button>
          <button class="pa-button is-primary" type="button" @click="step = 4">下一步：个人推优表</button>
        </footer>
      </div>

      <!-- Step 4 -->
      <div v-show="step === 4" class="pa-card pa-report__pane">
        <h3>个人推优登记表</h3>
        <p class="pa-report__hint">为每位被勾选的同学各生成一份，自动填入基本信息、固定意见与签名。</p>
        <ul class="pa-report__list">
          <li v-for="member in passedMembers" :key="member.userId">
            <span class="pa-report__file">{{ personalName(member.userId, member.name) }}</span>
            <span class="pa-report__muted">票数 {{ picks.get(member.userId)?.votes ?? 0 }} · 过半</span>
            <button class="pa-button is-small" type="button" disabled>预览</button>
            <button class="pa-button is-small" type="button" disabled>下载</button>
          </li>
          <li v-if="!passedMembers.length" class="pa-report__muted">还没有票数过半的推优对象，个人表不会生成。</li>
        </ul>
        <p v-if="selectedMembers.length > passedMembers.length" class="pa-report__hint">
          有 {{ selectedMembers.length - passedMembers.length }} 人票数未过半，按 PRD 不生成个人推优表，也不推进入党积极分子状态。
        </p>
        <p class="pa-report__hint">{{ engineReady ? '' : '个人表生成待文档引擎接入，敬请期待。' }}</p>
        <footer class="pa-report__foot">
          <button class="pa-button" type="button" @click="step = 3">上一步</button>
          <button class="pa-button is-primary" type="button" @click="step = 5">下一步：打包提交</button>
        </footer>
      </div>

      <!-- Step 5 -->
      <div v-show="step === 5" class="pa-card pa-report__pane">
        <h3>打包提交</h3>
        <template v-if="receipt || submission?.status === 'submitted' || submission?.status === 'archived'">
          <p class="pa-toast" role="status">
            已提交<template v-if="submission?.receiptNo">，回执编号 <strong>{{ submission.receiptNo }}</strong></template>。
            <template v-if="receipt">本次提交确认了 {{ receipt.appliedStage }} 名同学的入党积极分子节点。</template>
          </p>
          <dl class="pa-report__receipt">
            <div><dt>班级</dt><dd>{{ context.classLabel }}</dd></div>
            <div><dt>推优对象</dt><dd>{{ (submission?.members ?? selectedMembers).length }} 人</dd></div>
            <div><dt>材料包</dt><dd>{{ zipName() }}</dd></div>
            <div><dt>附件</dt><dd>{{ (submission?.files ?? []).length }} 份</dd></div>
            <div><dt>提交时间</dt><dd>{{ (submission?.submittedAt ?? '').slice(0, 16).replace('T', ' ') || '—' }}</dd></div>
            <div><dt>回执编号</dt><dd>{{ submission?.receiptNo ?? '—' }}</dd></div>
            <div><dt>状态</dt><dd>{{ statusTag(submission?.status ?? 'submitted') }}</dd></div>
          </dl>
          <p v-if="submission?.status === 'archived'" class="pa-report__hint">党务老师已归档本批次材料。</p>
          <p v-else class="pa-report__hint">等待党务老师在「材料汇总」归档。</p>
        </template>
        <template v-else>
          <p class="pa-report__hint">提交后材料进入老师端汇总；提交时会把勾选为「已申请」且票数过半的同学确认为入党积极分子。</p>
          <p v-if="context && !context.signature.hasSignature" class="pa-error" role="alert">
            还没有上传电子签名，会议登记表无法盖章。
            <RouterLink :to="{ name: 'party-signature' }">去上传签名</RouterLink>
          </p>
          <ul class="pa-report__list">
            <li>
              <span class="pa-report__file">{{ context ? meetingName(context.classLabel) : '会议登记表' }}</span>
              <span class="pa-report__muted">待文档引擎接入</span>
            </li>
            <li>
              <span>附件</span>
              <span class="pa-report__muted">
                签字照 {{ kindFiles('signature-sheet').length }} 张 · 会议照片 {{ kindFiles('meeting-photo').length }} 张
              </span>
            </li>
            <li v-for="member in passedMembers" :key="member.userId">
              <span class="pa-report__file">{{ personalName(member.userId, member.name) }}</span>
              <span class="pa-report__muted">待文档引擎接入</span>
            </li>
          </ul>
          <label class="pa-field">
            提交说明
            <textarea v-model="submitNote" class="pa-input" rows="3" maxlength="500" placeholder="给党务老师的说明（选填，最多 500 字）"></textarea>
          </label>
          <footer class="pa-report__foot">
            <button class="pa-button" type="button" @click="step = 4">上一步</button>
            <button class="pa-button is-primary" type="button" :disabled="submitting || !quorumOk || !passedMembers.length" @click="submit">
              {{ submitting ? '提交中…' : '提交给党务老师' }}
            </button>
          </footer>
        </template>
      </div>

      <!-- 报送记录：本班历次批次（含已归档），PRD 2.1 ps3 的「进度可查」 -->
      <section class="pa-report__history">
        <button class="pa-report__history-toggle" type="button" :aria-expanded="historyOpen" @click="toggleHistory">
          <span>报送记录</span>
          <span class="pa-report__muted">{{ historyOpen ? '收起' : '展开' }}</span>
        </button>
        <ul v-if="historyOpen" class="pa-report__list">
          <li v-for="item in history" :key="item.id">
            <span>{{ item.term }}</span>
            <span class="pa-report__muted">{{ statusTag(item.status) }}</span>
            <span class="pa-report__muted">{{ item.memberCount }} 人 · {{ item.fileCount }} 份附件</span>
            <span v-if="item.receiptNo" class="pa-tag">{{ item.receiptNo }}</span>
            <span class="pa-report__muted">{{ (item.submittedAt ?? '').slice(0, 10) }}</span>
          </li>
          <li v-if="!history?.length" class="pa-report__muted">还没有历史批次。</li>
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
.pa-report__meta{display:flex;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:18px;font-size:13px;color:var(--pa-muted)}
.pa-report__term{display:flex;align-items:center;gap:8px}
.pa-report__term .pa-input{width:auto;min-height:36px;padding:6px 10px}
.pa-report__saving{color:var(--pa-red)}
.pa-steps{display:flex;gap:6px;flex-wrap:wrap;list-style:none;margin:0 0 18px;padding:0}
.pa-steps li{flex:1 1 120px}
.pa-steps button{display:flex;align-items:center;gap:8px;width:100%;padding:10px 12px;border:1px solid var(--pa-line);border-radius:9px;background:#fff;color:var(--pa-muted);font:inherit;font-size:12px;cursor:pointer;text-align:left}
.pa-steps i{display:grid;place-items:center;width:20px;height:20px;border-radius:50%;background:#efe4e1;color:#8a5a50;font-style:normal;font-size:11px;flex:none}
.pa-steps li.is-active button{border-color:var(--pa-red);color:var(--pa-ink);box-shadow:0 4px 12px #b02f3714}
.pa-steps li.is-active i{background:var(--pa-red);color:#fff}
.pa-steps li.is-done i{background:#f3d9d4;color:var(--pa-red-deep)}
.pa-report__pane h3{margin:0 0 16px;font-size:16px;font-weight:600}
.pa-report__grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px 18px}
.pa-report__grid small{color:var(--pa-muted);font-size:11px}
.pa-report__grid small.is-bad{color:#b02f37}
.pa-report__hint{margin:0 0 12px;font-size:12px;line-height:1.9;color:var(--pa-muted)}
.pa-report__foot{display:flex;align-items:center;gap:10px;margin-top:20px;flex-wrap:wrap}
.pa-report__count{margin-left:auto;font-size:12px;color:var(--pa-muted)}
.pa-members{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;max-height:52vh;overflow:auto}
.pa-members li{display:grid;grid-template-columns:minmax(120px,1.2fr) 100px 96px minmax(150px,1fr) 110px;align-items:center;gap:10px;padding:9px 12px;border:1px solid var(--pa-line);border-radius:9px;background:#fff;font-size:13px}
.pa-members li.is-selected{border-color:var(--pa-red);background:#fffaf9}
.pa-members li.is-disabled{opacity:.55}
.pa-members__pick{display:flex;align-items:center;gap:8px}
.pa-members__name small{margin-left:6px;font-size:10px;color:var(--pa-red)}
.pa-members__no,.pa-members__status{font-size:12px;color:var(--pa-muted)}
.pa-members__mode b{display:inline-block;padding:2px 8px;border-radius:5px;font-size:11px;font-weight:600}
.pa-members__mode .is-confirm{background:#eef7ed;color:#2c6a33}
.pa-members__mode .is-proxy{background:#fdf1e6;color:#9a5a1e}
.pa-members__mode .is-pass{background:#eef7ed;color:#2c6a33}
.pa-members__mode .is-fail{background:#f4f1f0;color:#8a6a63}
.pa-members__votes{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--pa-muted)}
.pa-members__votes .pa-input{width:64px;min-height:32px;padding:4px 8px;text-align:center}
.pa-report__list{list-style:none;margin:0 0 12px;padding:0;display:flex;flex-direction:column;gap:8px}
.pa-report__list li{display:flex;align-items:center;gap:10px;padding:9px 12px;border:1px solid var(--pa-line);border-radius:9px;font-size:13px;background:#fff}
.pa-report__muted{color:var(--pa-muted);font-size:12px}
.pa-report__file{min-width:0;overflow-wrap:anywhere;font-size:13px}
.pa-report__list li .pa-button{margin-left:auto}
.pa-report__list li .pa-button + .pa-button{margin-left:0}
.pa-report__receipt{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin:0 0 12px}
.pa-report__receipt dt{font-size:11px;color:var(--pa-muted)}
.pa-report__receipt dd{margin:4px 0 0;font-size:13px}
.pa-soon{margin:16px 0;padding:18px;border:1px dashed var(--pa-line);border-radius:10px;background:#fffdfc;text-align:center}
.pa-soon strong{display:block;font-size:13px;margin-bottom:6px}
.pa-soon p{margin:0 0 12px;font-size:12px;color:var(--pa-muted)}
.pa-uploads{display:grid;gap:14px;margin:16px 0}
.pa-upload{border:1px solid var(--pa-line);border-radius:10px;background:#fff;padding:14px}
.pa-upload header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:10px}
.pa-upload header strong{display:block;font-size:13px}
.pa-upload header small{display:block;margin-top:4px;font-size:11px;color:var(--pa-muted);line-height:1.7}
.pa-upload .pa-button{cursor:pointer;flex:none}
.pa-upload .pa-button.is-disabled{opacity:.55;pointer-events:none}
.pa-upload__grid{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:10px}
.pa-upload__grid li{position:relative;border:1px solid var(--pa-line);border-radius:8px;overflow:hidden;background:#fdfbfa}
.pa-upload__grid img{display:block;width:100%;height:96px;object-fit:cover}
.pa-upload__ph{display:grid;place-items:center;height:96px;font-size:12px;color:var(--pa-muted)}
.pa-upload__bar{display:flex;align-items:center;gap:6px;padding:6px 8px;font-size:11px;background:#fff}
.pa-upload__name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--pa-muted)}
.pa-upload__tag{flex:none;padding:1px 6px;border-radius:4px;background:#fdf1e6;color:#9a5a1e;font-size:10px}
.pa-upload__del{position:absolute;top:4px;right:4px;width:22px;height:22px;border-radius:50%;border:0;background:#00000080;color:#fff;font-size:14px;line-height:1;cursor:pointer}
.pa-upload__empty{margin:0;font-size:12px;color:var(--pa-muted)}
.pa-report__history{margin-top:18px;border-top:1px dashed var(--pa-line);padding-top:12px}
.pa-report__history-toggle{display:flex;align-items:center;gap:10px;width:100%;padding:4px 0;border:0;background:none;font:inherit;font-size:13px;color:var(--pa-ink);cursor:pointer}
.pa-report__history-toggle .pa-report__muted{margin-left:auto}
@media (max-width:720px){.pa-members li{grid-template-columns:1fr 1fr;row-gap:8px}}
</style>

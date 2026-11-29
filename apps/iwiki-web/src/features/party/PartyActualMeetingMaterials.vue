<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { partyApi, saveBlob, type MaterialRelease, type MeetingCandidateInput,
  type MaterialEditorDraft, type MeetingMaterialInput, type MeetingSignatureSelection } from './api';
import { usePartySession } from './store';
import type { MemberCard } from './types';
import PartyMaterialPdfPreview from './PartyMaterialPdfPreview.vue';

const props = defineProps<{ photos: string[]; attendance?: MeetingSignatureSelection['attendance']; busy: boolean }>();
const session = usePartySession();
const open = ref(false);
const error = ref('');
const action = ref(false);
const releases = ref<MaterialRelease[]>([]);
const members = ref<MemberCard[]>([]);
const reviewers = ref<Array<{ id: string; name: string }>>([]);
const editorReady = ref(false);
const draftStatus = ref('');
const draftError = ref(false);
const form = ref({ meetingId: '', reviewerId: '', meetingDate: '', time: '', location: '', news: '', totalMembers: 0, attendance: 0 });
type Candidate = MeetingCandidateInput & { profile: Record<string, string> };
const candidates = ref<Candidate[]>([]);
const selected = ref('');
const preview = ref<{ pdf: Blob; name: string; releaseId: string; revision: string }>();
const classId = computed(() => session.state.membership?.classId ?? '');
const choices = computed(() => members.value.filter(member =>
  member.studentNo && !candidates.value.some(candidate => candidate.userId === member.userId)));
const working = computed(() => releases.value.some(release => release.state === 'building' || release.state === 'archiving'));
const invalidQuorum = computed(() => form.value.totalMembers > 0 && form.value.attendance > 0 &&
  form.value.attendance * 3 <= form.value.totalMembers * 2);
const labels: Record<MaterialRelease['state'], string> = {
  building: '正在生成草稿', failed: '生成失败', draft: '待老师确认', archiving: '正在生成归档件',
  archived: '已归档', revoked: '已撤回',
};
const profiles = [
  ['sex', '性别'], ['ethnicity', '民族'], ['major', '专业'], ['birthMonth', '出生年月'],
  ['education', '文化程度'], ['nativePlace', '籍贯'], ['leaguePosition', '团内职务'],
] as const;
let latest: { key: string; id: string } | undefined;
let sequence = 0;
let panelGeneration = 0;
let pendingEditor: { classId: string; request: ReturnType<typeof fetchEditor> } | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let draftTimer: ReturnType<typeof setTimeout> | undefined;
let draftVersion = 0;
let saved = '';
let saving = false;
let editorClass = '';

function draft() {
  return JSON.stringify({ form: form.value, candidates: candidates.value });
}

async function saveDraft() {
  clearTimeout(draftTimer);
  if (saving || !editorReady.value || editorClass !== classId.value) return;
  const snapshot = draft();
  if (snapshot === saved) return;
  saving = true;
  draftError.value = false;
  draftStatus.value = '正在保存草稿…';
  try {
    const result = await partyApi.saveMaterialEditor(editorClass, draftVersion, JSON.parse(snapshot) as MaterialEditorDraft);
    draftVersion = result.version;
    saved = snapshot;
    draftStatus.value = '草稿已保存';
  } catch (failure) {
    draftError.value = true;
    draftStatus.value = message(failure);
  } finally {
    saving = false;
  }
  if (!draftError.value && snapshot !== draft()) void saveDraft();
}

watch([form, candidates], () => {
  if (!editorReady.value || draft() === saved) return;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => void saveDraft(), 400);
}, { deep: true });

function message(failure: unknown) {
  return failure instanceof Error ? failure.message : '操作未完成，请重试。';
}

function clearPreview() {
  preview.value = undefined;
}

async function refresh() {
  const run = ++sequence;
  try {
    const rows = await partyApi.materialReleases();
    if (run !== sequence) return;
    releases.value = rows;
    const viewed = preview.value;
    if (viewed && !rows.some(row => row.id === viewed.releaseId && row.revision === viewed.revision)) clearPreview();
  } catch (failure) {
    if (run === sequence) error.value = message(failure);
  }
}

function fetchEditor(targetClass: string) {
  return Promise.all([
    partyApi.organization(), partyApi.materialReviewers(), partyApi.materialEditor(targetClass),
  ]);
}

function loadEditor(targetClass: string) {
  if (pendingEditor?.classId === targetClass) return pendingEditor.request;
  const request = fetchEditor(targetClass).finally(() => {
    if (pendingEditor?.request === request) pendingEditor = undefined;
  });
  pendingEditor = { classId: targetClass, request };
  return request;
}

async function toggle(event: Event) {
  const generation = ++panelGeneration;
  open.value = (event.target as HTMLDetailsElement).open;
  clearInterval(timer);
  timer = undefined;
  if (!open.value) {
    sequence++;
    clearPreview();
    return;
  }
  error.value = '';
  if (session.state.role === 'secretary' && !editorReady.value) {
    const selectedClass = classId.value;
    try {
      const [organization, options, existing] = await loadEditor(selectedClass);
      if (generation !== panelGeneration || selectedClass !== classId.value) return;
      members.value = organization.grades.flatMap(grade => grade.classes).find(item => item.id === selectedClass)?.members ?? [];
      reviewers.value = options;
      if (existing.data) {
        form.value = existing.data.form;
        candidates.value = existing.data.candidates;
        draftStatus.value = '已恢复草稿，照片需重新选择。';
      }
      draftVersion = existing.version;
      saved = draft();
      editorClass = selectedClass;
      await nextTick();
      if (generation !== panelGeneration) return;
      editorReady.value = true;
    } catch (failure) {
      if (generation !== panelGeneration) return;
      error.value = message(failure);
    }
  }
  void refresh();
  timer = setInterval(() => { if (open.value && working.value && !action.value) void refresh(); }, 2500);
}

function addCandidate() {
  if (!selected.value || !choices.value.some(member => member.userId === selected.value)) return;
  candidates.value.push({ userId: selected.value, applicationDate: '', votes: 0, passed: false, profile: {} });
  selected.value = '';
}

function person(userId: string) {
  return members.value.find(member => member.userId === userId)?.name ?? userId;
}

async function work(operation: () => Promise<unknown>) {
  if (action.value) return;
  action.value = true;
  error.value = '';
  try {
    await operation();
    await refresh();
  } catch (failure) {
    error.value = message(failure);
  } finally {
    action.value = false;
  }
}

function submit() {
  if (!props.attendance?.length || !props.photos.length || props.busy) return;
  if (invalidQuorum.value) { error.value = '出席人数须严格超过团员总数的三分之二。'; return; }
  if (!candidates.value.length) { error.value = '请先添加至少一名候选人。'; return; }
  const input: MeetingMaterialInput = { ...form.value, classId: classId.value,
    meetingId: form.value.meetingId || form.value.meetingDate + '-' + form.value.time.replace(':', ''),
    candidates: candidates.value.map(({ profile, ...candidate }) => ({
      ...candidate, ...(candidate.passed ? { profile: { ...profile } } : {}),
    })),
  };
  const payload = { snapshot: input, photos: props.photos, attendance: props.attendance };
  const key = JSON.stringify(payload);
  if (latest?.key !== key) latest = { key, id: crypto.randomUUID() };
  const requestId = latest.id;
  void work(() => partyApi.submitMaterials({ ...payload, requestId }));
}

function approve(row: MaterialRelease) {
  if (!row.revision || !window.confirm('确认这一版会议材料，并使用本人的电子签名生成归档件？')) return;
  const revision = row.revision;
  void work(() => partyApi.approveMaterials(row.id, revision));
}

function revoke(row: MaterialRelease) {
  if (!window.confirm('撤回这一版归档材料？它将从批量下载中移除。')) return;
  void work(() => partyApi.revokeMaterials(row.id));
}

async function read(row: MaterialRelease, file: MaterialRelease['files'][number]) {
  if (action.value || !row.revision) return;
  action.value = true;
  error.value = '';
  try {
    const result = await partyApi.releaseFile(row.id, row.revision, file);
    if (!open.value) return;
    if (file.name.endsWith('.pdf')) {
      clearPreview();
      preview.value = { pdf: result.blob, name: file.name, releaseId: row.id, revision: row.revision };
    } else saveBlob(result.blob, result.name);
  } catch (failure) {
    error.value = message(failure);
  } finally {
    action.value = false;
  }
}

onUnmounted(() => {
  void saveDraft();
  open.value = false;
  panelGeneration++;
  sequence++;
  clearInterval(timer);
  clearPreview();
});
</script>

<template>
  <details class="pa-card actual-materials" @toggle="toggle">
    <summary>{{ session.state.role === 'teacher' ? '会议材料审核与归档' : '生成会议材料批次' }}</summary>
    <div v-if="open" class="actual-content">
      <form v-if="session.state.role === 'secretary' && editorReady" class="actual-form" @submit.prevent="submit">
        <div class="actual-fields">
          <label>会议日期<input v-model="form.meetingDate" class="pa-input" type="date" required></label>
          <label>会议时间<input v-model="form.time" class="pa-input" type="time" required></label>
          <label>会议地点<input v-model.trim="form.location" class="pa-input" maxlength="48" required></label>
          <label>团员总数<input v-model.number="form.totalMembers" class="pa-input" type="number" min="1" max="1000" required></label>
          <label>实到人数<input v-model.number="form.attendance" class="pa-input" type="number" min="1" :max="form.totalMembers || 1000" required></label>
          <label>指导老师
            <select v-model="form.reviewerId" class="pa-input" required>
              <option value="" disabled>选择老师</option>
              <option v-for="reviewer in reviewers" :key="reviewer.id" :value="reviewer.id">{{ reviewer.name }}</option>
            </select>
          </label>
        </div>
        <p v-if="invalidQuorum" class="pa-error" role="status">出席人数须严格超过团员总数的三分之二。</p>
        <label>会议新闻稿<textarea v-model.trim="form.news" class="pa-input" rows="4" maxlength="1800" required></textarea></label>
        <details><summary>同一会议的版本编号</summary>
          <label>会议编号<input v-model.trim="form.meetingId" class="pa-input" maxlength="80" pattern="[a-zA-Z0-9][a-zA-Z0-9_\-]{0,79}"
                                 :placeholder="form.meetingDate && form.time ? form.meetingDate + '-' + form.time.replace(':', '') : '默认使用会议日期和时间'"></label>
        </details>
        <div class="actual-add">
          <label>本班候选人
            <select v-model="selected" class="pa-input">
              <option value="">选择成员</option>
              <option v-for="member in choices" :key="member.userId" :value="member.userId">{{ member.name }} · {{ member.studentNo }}</option>
            </select>
          </label>
          <button type="button" class="pa-button" :disabled="!selected || candidates.length >= 24" @click="addCandidate">添加候选人</button>
        </div>
        <section v-for="(candidate, i) in candidates" :key="candidate.userId" class="actual-candidate">
          <div class="actual-bar">
            <strong>{{ person(candidate.userId) }}</strong>
            <button type="button" class="pa-button is-small" :aria-label="'移除 ' + person(candidate.userId)" @click="candidates.splice(i, 1)">移除</button>
          </div>
          <div class="actual-fields">
            <label>申请入党日期<input v-model="candidate.applicationDate" class="pa-input" type="date" :max="form.meetingDate" required></label>
            <label>同意票数<input v-model.number="candidate.votes" class="pa-input" type="number" min="0" :max="form.attendance" required></label>
            <label class="actual-check"><input v-model="candidate.passed" type="checkbox">投票通过</label>
          </div>
          <div v-if="candidate.passed" class="actual-fields">
            <label v-for="[field, label] in profiles" :key="field">{{ label }}
              <input v-model.trim="candidate.profile[field]" :placeholder="field === 'birthMonth' ? 'YYYY-MM' : ''"
                     :pattern="field === 'birthMonth' ? '[0-9]{4}-[0-9]{2}' : undefined" class="pa-input" required>
            </label>
          </div>
        </section>
        <div>
          <button type="submit" class="pa-button is-primary" :disabled="action || working || props.busy || invalidQuorum || !photos.length || !attendance?.length">
            生成草稿并交老师确认
          </button>
          <p v-if="!photos.length || !attendance?.length" class="actual-note">请先添加现场照片并确认出席签字照。</p>
          <p v-if="draftStatus" class="actual-note" :role="draftError ? 'alert' : 'status'">{{ draftStatus }}
            <button v-if="draftError" type="button" class="pa-button is-small" @click="saveDraft">重试保存</button>
          </p>
        </div>
      </form>
      <div class="actual-bar">
        <h2>{{ session.state.role === 'teacher' ? '分配给我的批次' : '本班提交的批次' }}</h2>
        <button class="pa-button is-small" type="button" :disabled="action" @click="refresh">刷新</button>
      </div>
      <p v-if="error" class="pa-error" role="alert">{{ error }}</p>
      <p v-if="!releases.length" class="actual-note">暂无材料批次。</p>
      <article v-for="row in releases" :key="row.id" class="actual-release">
        <div class="actual-bar">
          <strong>{{ row.classLabel }} · {{ row.recommendedOn }}</strong>
          <span class="pa-tag">{{ labels[row.state] }}</span>
        </div>
        <p class="actual-note">会议编号 {{ row.meetingId }} · 通过 {{ row.passed }} 人
          <template v-if="row.state === 'archived' && session.state.role === 'secretary'"> · 下列文件为提交草稿</template>
        </p>
        <p v-if="row.message" class="pa-error">{{ row.message }}</p>
        <ul v-if="row.files.length" class="actual-files">
          <li v-for="file in row.files" :key="file.id">
            <span>{{ file.name }}</span>
            <button class="pa-button is-small" type="button" :disabled="action" @click="read(row, file)">
              {{ file.name.endsWith('.pdf') ? '预览' : '下载' }}
            </button>
          </li>
        </ul>
        <button v-if="session.state.role === 'teacher' && row.state === 'draft'" type="button" class="pa-button is-primary"
                :disabled="action || working" @click="approve(row)">确认此版本并签名归档</button>
        <button v-if="session.state.role === 'teacher' && row.state === 'archived'" type="button" class="pa-button"
                :disabled="action" @click="revoke(row)">撤回归档</button>
      </article>
      <div v-if="preview" class="actual-preview">
        <div class="actual-bar">
          <strong>{{ preview.name }}</strong>
          <button class="pa-button is-small" type="button" @click="clearPreview">关闭预览</button>
        </div>
        <PartyMaterialPdfPreview :pdf="preview.pdf" />
      </div>
    </div>
  </details>
</template>

<style scoped>
.actual-materials { margin-top: 18px; }
.actual-materials summary { cursor: pointer; font-weight: 650; }
.actual-content, .actual-form { display: grid; gap: 14px; margin-top: 12px; }
.actual-form label { display: grid; gap: 4px; font-size: 13px; }
.actual-fields { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); }
.actual-form textarea { resize: vertical; }
.actual-bar, .actual-add { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.actual-add { justify-content: flex-start; align-items: end; }
.actual-bar h2 { font-size: 16px; }
.actual-candidate, .actual-release, .actual-preview { display: grid; gap: 9px; border-top: 1px solid var(--pa-line); padding-top: 12px; }
.actual-form .actual-check { display: flex; flex-direction: row; align-items: center; gap: 7px; }
.actual-note { color: var(--pa-muted); font-size: 13px; overflow-wrap: anywhere; }
.actual-files { display: grid; gap: 6px; list-style: none; padding: 0; margin: 0; }
.actual-files li { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; overflow-wrap: anywhere; }
.actual-files li > span { min-width: 0; }
.actual-files li > button { flex: 0 0 auto; white-space: nowrap; min-height: 36px; }
</style>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PartyClassMaterials from './PartyClassMaterials.vue';
import { partyApi, saveBlob, type PersonalReport, type PersonalSampleBatch } from './api';
import { usePartySession } from './store';
import PartyIcon from './PartyIcon.vue';

type ReportFile = PersonalReport['documents'][number];
const session = usePartySession();
const route = useRoute();
const materialsView = computed(() => route.query.view === 'materials');
const materialsVisited = ref(false);
const batch = ref<PersonalSampleBatch>();
const selected = ref<string[]>([]);
const report = ref<PersonalReport>();
const current = ref<ReportFile>();
const preview = ref('');
const error = ref('');
const previewError = ref('');
const busy = ref<'load' | 'generate' | ''>('');
const downloading = ref(false);
const ready = computed(() => batch.value?.candidates.filter(row => row.passed && selected.value.includes(row.id)).length ?? 0);
let previewRequest = 0;
let mounted = true;

function releasePreview() {
  if (preview.value) URL.revokeObjectURL(preview.value);
  preview.value = '';
}

function message(value: unknown) {
  return value instanceof Error ? value.message : '操作未完成，请重试。';
}

async function load() {
  busy.value = 'load';
  error.value = '';
  try {
    batch.value = await partyApi.personalFormSamples();
    selected.value = batch.value.candidates.map(row => row.id);
  } catch (failure) {
    error.value = message(failure);
  } finally {
    busy.value = '';
  }
}

async function show(document: ReportFile) {
  current.value = document;
  const request = ++previewRequest;
  releasePreview();
  previewError.value = '';
  try {
    const { blob } = await partyApi.personalFormFile(document.id, 'page-1.png');
    if (mounted && request === previewRequest) preview.value = URL.createObjectURL(blob);
  } catch (failure) {
    if (mounted && request === previewRequest) previewError.value = message(failure);
  }
}

function invalidateReport() {
  error.value = '';
  previewError.value = '';
  current.value = undefined;
  report.value = undefined;
  previewRequest++;
  releasePreview();
}

function personLabel(id: string) {
  const candidates = batch.value?.candidates ?? [];
  const person = candidates.find(candidate => candidate.id === id);
  if (!person) return '';
  return candidates.some(candidate => candidate.id !== id && candidate.name === person.name)
    ? person.name + ' · ' + person.studentNo
    : person.name;
}

async function generate() {
  if (busy.value || !selected.value.length) return;
  invalidateReport();
  busy.value = 'generate';
  try {
    report.value = await partyApi.createPersonalForms(selected.value);
    if (mounted && report.value.documents.length) await show(report.value.documents[0]);
  } catch (failure) {
    error.value = message(failure);
  } finally {
    busy.value = '';
  }
}

async function download(extension: 'docx' | 'pdf') {
  const document = current.value;
  if (!document || downloading.value) return;
  downloading.value = true;
  error.value = '';
  try {
    const { blob } = await partyApi.personalFormFile(document.id, extension === 'pdf' ? 'personal.pdf' : 'personal.docx');
    if (!mounted) return;
    saveBlob(blob, document.name + '.' + extension);
  } catch (failure) {
    error.value = message(failure);
  } finally {
    downloading.value = false;
  }
}

watch(materialsView, visible => {
  if (visible) materialsVisited.value = true;
  else if (session.state.localMeetingPhotos && !batch.value && !busy.value) void load();
}, { immediate: true });
onUnmounted(() => {
  mounted = false;
  releasePreview();
});
</script>

<template>
  <div>
    <header class="personal-heading">
      <h1 class="pa-heading">{{ materialsView ? '班级材料打包' : '个人推优表' }}</h1>
      <p class="pa-lead">{{ materialsView ? '核对本次会议的材料清单，按班生成并下载 ZIP。' : '逐人生成入党积极分子推优登记表，核对后下载 Word 或 PDF。' }}</p>
    </header>
    <div v-if="!session.state.localMeetingPhotos" class="pa-card">当前账号无法使用此本地试用。</div>
    <nav v-if="session.state.localMeetingPhotos" class="pa-tabs personal-workflow" aria-label="推优材料">
      <RouterLink :to="{ name: 'party-personal-recommendations' }" :aria-current="materialsView ? undefined : 'page'">个人推优表</RouterLink>
      <RouterLink :to="{ name: 'party-personal-recommendations', query: { view: 'materials' } }"
        :aria-current="materialsView ? 'page' : undefined">班级材料</RouterLink>
    </nav>
    <div v-if="session.state.localMeetingPhotos && materialsVisited" v-show="materialsView">
      <PartyClassMaterials />
    </div>
    <div v-if="session.state.localMeetingPhotos && !materialsView" class="personal-grid">
      <section class="pa-card" aria-labelledby="personal-candidates">
        <h2 id="personal-candidates">推优团员</h2>
        <p v-if="batch" class="personal-muted">{{ batch.classLabel }} · {{ batch.recommendedOn }}</p>
        <p class="personal-muted">本地试用使用模拟资料和签名。</p>
        <fieldset v-if="batch" class="personal-list" :disabled="!!busy">
          <legend class="pa-sr-only">选择团员</legend>
          <label v-for="row in batch.candidates" :key="row.id">
            <input v-model="selected" type="checkbox" :value="row.id" @change="invalidateReport">
            <span class="personal-person"><strong>{{ row.name }}</strong><small>{{ row.studentNo }}</small></span>
            <span :class="['personal-vote', { 'is-passed': row.passed }]">{{ row.passed ? '已通过' : '未通过' }}</span>
          </label>
        </fieldset>
        <button v-if="batch" type="button" class="pa-button is-primary" :disabled="!selected.length || !!busy" @click="generate">
          <PartyIcon name="file" :size="16" />{{ busy === 'generate' ? '正在生成…' : '生成个人表' }}
        </button>
        <button v-else-if="error" type="button" class="pa-button" @click="load">重新加载团员</button>
        <p class="personal-muted" role="status">
          <template v-if="busy === 'load'">正在加载样例团员…</template>
          <template v-else-if="busy === 'generate'">正在生成 Word 并核对 A4 页数…</template>
          <template v-else-if="report">已生成 {{ report.documents.length }} 份。<span v-if="report.skipped.length">
            {{ report.skipped.join('、') }}投票未通过，未生成。
          </span></template>
          <template v-else-if="batch">已勾选 {{ selected.length }} 人，其中 {{ ready }} 人通过。</template>
        </p>
        <p v-if="error" class="pa-error" role="alert">{{ error }}</p>
        <ul v-if="report?.failures.length" class="pa-error" role="alert">
          <li v-for="failure in report.failures" :key="failure.candidateId">{{ failure.name }} · {{ failure.message }}</li>
        </ul>
      </section>

      <section class="pa-card personal-preview" aria-labelledby="personal-preview-title" :aria-busy="busy === 'generate'">
        <header class="personal-preview-head">
          <div><h2 id="personal-preview-title">登记表预览</h2><p class="personal-muted">A4 · 单页</p></div>
          <div v-if="current" class="personal-downloads">
            <button type="button" class="pa-button is-small" :disabled="downloading" @click="download('docx')">
              <PartyIcon name="download" :size="15" />下载 Word
            </button>
            <button type="button" class="pa-button is-small" :disabled="downloading" @click="download('pdf')">下载 PDF</button>
          </div>
        </header>
        <nav v-if="report?.documents.length" class="pa-tabs personal-tabs" aria-label="生成的个人表">
          <button v-for="item in report.documents" :key="item.id" type="button"
            :class="{ 'is-active': current?.id === item.id }" :aria-pressed="current?.id === item.id"
            @click="show(item)">{{ personLabel(item.candidateId) }}</button>
        </nav>
        <div class="personal-stage">
          <img v-if="preview" :src="preview" class="personal-paper" alt="个人推优登记表预览">
          <div v-else class="personal-placeholder">
            <PartyIcon name="file" :size="28" />
            <p v-if="previewError" role="alert">{{ previewError }}</p>
            <p v-else-if="current">正在读取预览…</p>
            <p v-else>{{ busy === 'generate' ? '正在排版个人登记表' : '生成后可在这里逐人查看登记表' }}</p>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.personal-heading { margin-bottom: 18px; }
.personal-workflow a { padding: 9px 15px; color: var(--pa-muted); border-bottom: 2px solid transparent; }
.personal-workflow a:hover { color: var(--pa-red); }
.personal-workflow a[aria-current="page"] { color: var(--pa-red); border-color: var(--pa-red); font-weight: 600; }
.personal-grid { display: grid; grid-template-columns: minmax(242px, .75fr) minmax(0, 1.6fr); gap: 18px; align-items: start; }
.personal-grid h2 { margin: 0; color: var(--pa-ink); font-size: 17px; font-weight: 650; }
.personal-grid .personal-muted { margin: 7px 0 0; color: var(--pa-muted); font-size: 12px; line-height: 1.65; }
.personal-list { margin: 16px 0; padding: 0; border: 0; min-width: 0; }
.personal-list label { display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 8px 2px; border-top: 1px solid var(--pa-line); cursor: pointer; }
.personal-list label:last-child { border-bottom: 1px solid var(--pa-line); }
.personal-list input { width: 16px; height: 16px; accent-color: var(--pa-red); flex: none; }
.personal-person { display: grid; gap: 2px; flex: 1; min-width: 0; }
.personal-person strong { color: var(--pa-ink); font-size: 14px; overflow-wrap: anywhere; }
.personal-person small, .personal-vote { color: var(--pa-muted); font-size: 12px; }
.personal-vote { flex: none; }
.personal-vote.is-passed { color: #257746; }
.personal-preview { min-width: 0; }
.personal-preview-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.personal-downloads { display: flex; flex-wrap: wrap; gap: 6px; }
.personal-tabs { display: flex; margin-top: 14px; }
.personal-stage { min-height: 315px; margin-top: 14px; padding: 18px; background: #f5f3f2; border-radius: 9px; }
.personal-paper { display: block; width: min(100%, 690px); height: auto; margin-inline: auto; background: white; box-shadow: 0 2px 12px #251b1920; }
.personal-placeholder { min-height: 275px; display: grid; align-content: center; justify-items: center; text-align: center; color: var(--pa-muted); }
.personal-placeholder p { margin: 9px 0 0; line-height: 1.55; }
@media (max-width: 850px) {
  .personal-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 560px) {
  .personal-stage { padding: 8px; }
}
</style>

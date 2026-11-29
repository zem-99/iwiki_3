<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { partyApi, PartyApiError, saveBlob, type MeetingPhoto, type MeetingReport, type MeetingSignatureSelection } from './api';
import { usePartySession } from './store';
import PartyIcon from './PartyIcon.vue';
import PartySignaturePhotos from './PartySignaturePhotos.vue';
import PartyActualMeetingMaterials from './PartyActualMeetingMaterials.vue';

type Item = MeetingPhoto & { thumb: string };
const session = usePartySession();
const selected = ref<Item[]>([]);
const picker = ref<HTMLInputElement>();
const replacement = ref<HTMLInputElement>();
const replaceId = ref('');
const dragging = ref(false);
const busy = ref<'upload' | 'render' | ''>('');
const downloadBusy = ref(false);
const errors = ref<string[]>([]);
const status = ref('');
const report = ref<MeetingReport>();
const signaturePanel = ref<HTMLDetailsElement>();
const signatures = ref<MeetingSignatureSelection>();
const confirmedAttendance = ref<MeetingSignatureSelection['attendance']>();
const editingSignatures = ref(false);
const processingSignatures = ref(false);
const pages = ref<string[]>([]);
const activePage = ref(2);
const tabs = [
  { page: 2, label: '照片栏' },
  { page: 0, label: '第 1 页 · 名单与签字' },
  { page: 1, label: '第 2 页 · 新闻稿与照片' },
];
const inputFormats = '.jpg,.jpeg,.png,.heic,.heif';
const limit = 4;
let active = true;

const canAdd = computed(() => !busy.value && selected.value.length < limit);
const preview = computed(() => pages.value[activePage.value]);
const quality = computed(() => new Map(report.value?.photos.map(item => [item.id, item]) ?? []));

function discardReport() {
  for (const page of pages.value) URL.revokeObjectURL(page);
  pages.value = [];
  report.value = undefined;
}

function editSignatures(hasPhotos: boolean) {
  const previouslyConfirmed = !!signatures.value;
  editingSignatures.value = hasPhotos;
  signatures.value = undefined;
  confirmedAttendance.value = undefined;
  if (previouslyConfirmed || hasPhotos) {
    status.value = '';
    discardReport();
  }
}

function confirmAttendance(attendance: MeetingSignatureSelection['attendance']) {
  confirmedAttendance.value = attendance;
  editingSignatures.value = false;
  errors.value = [];
  discardReport();
  if (signaturePanel.value) {
    signaturePanel.value.open = false;
    signaturePanel.value.querySelector('summary')?.focus();
  }
}

function confirmSignatures(selection: MeetingSignatureSelection) {
  signatures.value = selection;
  confirmAttendance(selection.attendance);
}

async function withThumb(photo: MeetingPhoto): Promise<Item> {
  const { blob } = await partyApi.meetingPhotoThumbnail(photo.id);
  return { ...photo, thumb: active ? URL.createObjectURL(blob) : '' };
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : '操作未完成，请稍后重试。';
}

function chooseReplacement(id: string) {
  replaceId.value = id;
  replacement.value?.click();
}

function remove(id: string) {
  const photo = selected.value.find(item => item.id === id);
  if (photo) URL.revokeObjectURL(photo.thumb);
  selected.value = selected.value.filter(item => item.id !== id);
  errors.value = [];
  status.value = '已移除照片。';
  discardReport();
}

function onPicked(event: Event, replace = false) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = '';
  const id = replace ? replaceId.value : '';
  replaceId.value = '';
  void addFiles(files, id);
}

function onDrop(event: DragEvent) {
  dragging.value = false;
  void addFiles(Array.from(event.dataTransfer?.files ?? []));
}

async function addFiles(files: File[], id = '') {
  if (!files.length || busy.value) return;
  busy.value = 'upload';
  status.value = '';
  errors.value = [];
  let count = 0;
  try {
    for (const file of files) {
      if (!id && selected.value.length >= limit) {
        errors.value.push(file.name + ' 未添加，本地试用最多 4 张。');
        continue;
      }
      try {
        if (file.size > 20 * 1024 * 1024) throw new Error(file.name + ' 超过 20 MB。');
        const photo = await withThumb(await partyApi.uploadMeetingPhoto(file));
        if (!active) return;
        if (id) {
          const index = selected.value.findIndex(item => item.id === id);
          if (index < 0) {
            URL.revokeObjectURL(photo.thumb);
            return;
          }
          URL.revokeObjectURL(selected.value[index].thumb);
          selected.value.splice(index, 1, photo);
        } else {
          selected.value.push(photo);
        }
        discardReport();
        count++;
      } catch (error) {
        const message = errorText(error);
        errors.value.push(message.includes(file.name) ? message : file.name + '：' + message);
      }
    }
    if (count) status.value = id ? '已替换照片，请重新生成。' : '已添加 ' + count + ' 张照片。';
  } finally {
    busy.value = '';
  }
}

async function loadExamples() {
  if (busy.value || selected.value.length) return;
  busy.value = 'upload';
  errors.value = [];
  status.value = '';
  try {
    const examples = await partyApi.meetingPhotoExamples();
    for (const item of examples) {
      const photo = await withThumb(item);
      if (!active) return;
      selected.value.push(photo);
    }
    status.value = '已添加示例照片。';
  } catch (error) {
    errors.value = [errorText(error)];
  } finally {
    busy.value = '';
  }
}

async function generate() {
  if (!selected.value.length || busy.value || editingSignatures.value || processingSignatures.value ||
      (confirmedAttendance.value && !signatures.value)) return;
  busy.value = 'render';
  status.value = '';
  errors.value = [];
  discardReport();
  try {
    const result = await partyApi.renderMeetingPhotos(selected.value.map(item => item.id), signatures.value);
    const images = await Promise.all([
      partyApi.meetingPhotoResult(result.id, 'page-1.png'),
      partyApi.meetingPhotoResult(result.id, 'page-2.png'),
      partyApi.meetingPhotoResult(result.id, 'photo-layout.png'),
    ]);
    if (!active) return;
    pages.value = images.map(item => URL.createObjectURL(item.blob));
    report.value = result;
    activePage.value = result.signatures ? 0 : 2;
    status.value = '已生成并核对为 A4 两页。';
  } catch (error) {
    errors.value = [errorText(error)];
    if (error instanceof PartyApiError && error.status === 422) {
      status.value = signatures.value ? '已保留照片和签字设置，请调整后重新生成。' : '已保留所选会议照片，可重新生成。';
    }
  } finally {
    busy.value = '';
  }
}

async function download(file: 'meeting.docx' | 'meeting.pdf') {
  if (!report.value || downloadBusy.value) return;
  downloadBusy.value = true;
  try {
    const { blob, name } = await partyApi.meetingPhotoResult(report.value.id, file);
    if (active) saveBlob(blob, name);
  } catch (error) {
    errors.value = [errorText(error)];
  } finally {
    downloadBusy.value = false;
  }
}

onUnmounted(() => {
  active = false;
  discardReport();
  for (const item of selected.value) URL.revokeObjectURL(item.thumb);
});
</script>

<template>
  <div>
  <header class="meeting-heading">
    <h1 class="pa-heading">会议照片</h1>
    <p class="pa-lead">上传现场照片，核对会议登记表的两页版式后下载。</p>
  </header>
  <div v-if="!session.state.localMeetingPhotos" class="pa-empty">
    <h2>会议照片暂不可用</h2>
    <p>本地试用开启后，团支书和指导老师可使用此功能。</p>
    <RouterLink :to="{ name: 'party-organization' }">返回党团组织</RouterLink>
  </div>
  <template v-else>
    <details ref="signaturePanel" class="pa-card meeting-signatures" :inert="busy === 'render'">
      <summary>
        <span>会议表签字照片</span>
        <small v-if="signatures">已确认 {{ signatures.attendance.length }} 张出席签字照及 1 张团支书确认签名</small>
        <small v-else-if="confirmedAttendance">已确认 {{ confirmedAttendance.length }} 张出席签字照</small>
        <small v-else-if="editingSignatures">待确认</small>
      </summary>
      <PartySignaturePhotos meeting @busy="processingSignatures = $event" @edit="editSignatures"
                            @confirm="confirmSignatures" @attendance="confirmAttendance" />
    </details>
  <div class="meeting-grid">
    <section class="pa-card meeting-input" aria-labelledby="meeting-input-title">
      <div class="meeting-section-head">
        <h2 id="meeting-input-title">现场照片</h2>
        <span class="pa-tag">{{ selected.length }} / {{ limit }} 张</span>
      </div>
      <p class="meeting-help">按上传顺序等比排版。支持 JPG、PNG 和 HEIC，每张最多 20 MB。</p>
      <div class="meeting-drop" :class="{ 'is-dragging': dragging }"
           @dragover.prevent="dragging = canAdd" @dragleave="dragging = false" @drop.prevent="onDrop">
        <button class="pa-button is-soft" type="button" :disabled="!canAdd" @click="picker?.click()">
          <PartyIcon name="plus" :size="16" />选择照片
        </button>
        <span>或将照片拖到这里</span>
      </div>
      <input ref="picker" type="file" hidden multiple :accept="inputFormats" @change="onPicked($event)">
      <input ref="replacement" type="file" hidden :accept="inputFormats" @change="onPicked($event, true)">
      <button v-if="!selected.length" class="meeting-example" type="button" :disabled="!!busy" @click="loadExamples">
        使用示例照片
      </button>
      <ul v-if="selected.length" class="meeting-photos" aria-label="已选照片">
        <li v-for="item in selected" :key="item.id">
          <img :src="item.thumb" alt="" width="54" height="48">
          <div class="meeting-photo-info">
            <strong>{{ item.name }}</strong>
            <small>{{ item.width }} × {{ item.height }}</small>
            <small v-if="quality.has(item.id)" :class="{ 'meeting-warning': quality.get(item.id)?.level !== 'normal' }">
              源图约 {{ quality.get(item.id)?.ppi }} PPI
              <template v-if="quality.get(item.id)?.level === 'low'"> · 建议换原图</template>
              <template v-else-if="quality.get(item.id)?.level === 'review'"> · 请检查关键细节</template>
            </small>
          </div>
          <div class="meeting-item-actions">
            <button class="pa-button is-small" type="button" :aria-label="'替换 ' + item.name"
                    :disabled="!!busy" @click="chooseReplacement(item.id)">替换</button>
            <button class="pa-button is-small" type="button" :aria-label="'移除 ' + item.name"
                    :disabled="!!busy" @click="remove(item.id)">移除</button>
          </div>
        </li>
      </ul>
      <ul v-if="errors.length" class="pa-error meeting-errors" role="alert">
        <li v-for="(message, index) in errors" :key="index">{{ message }}</li>
      </ul>
      <footer class="meeting-action">
        <button class="pa-button is-primary" type="button"
                :disabled="!selected.length || !!busy || editingSignatures || processingSignatures || (!!confirmedAttendance && !signatures)" @click="generate">
          <PartyIcon name="file" :size="16" />{{ busy === 'render' ? '正在生成…' : '生成会议表' }}
        </button>
        <p class="meeting-help">
          {{ editingSignatures ? '请先确认会议表签字照片。' :
            signatures ? '本地试用使用模拟名单和新闻稿，签字使用已确认的照片。' :
            confirmedAttendance ? '已确认出席签字，可在下方生成会议材料批次。' : '本地试用使用模拟名单、新闻稿和签字。' }}
        </p>
        <p class="meeting-status" role="status">
          {{ busy === 'upload' ? '正在读取照片…' : busy === 'render' ? '正在排版并核对 A4 页数…' : status }}
        </p>
      </footer>
    </section>
    <section class="pa-card meeting-preview" aria-labelledby="meeting-preview-title" :aria-busy="busy === 'render'">
      <header class="meeting-section-head meeting-preview-head">
        <div>
          <h2 id="meeting-preview-title">会议登记表预览</h2><p class="meeting-help">A4 · 两页</p>
          <p v-if="report?.signatures" class="meeting-help">
            签字图片分段 · 第 1 页 {{ report.signatures.counts[0] }} 段 · 第 2 页 {{ report.signatures.counts[1] }} 段
          </p>
        </div>
        <div v-if="report" class="meeting-downloads">
          <button class="pa-button is-small" type="button" :disabled="downloadBusy" @click="download('meeting.docx')">
            <PartyIcon name="download" :size="15" />下载 Word
          </button>
          <button class="pa-button is-small" type="button" :disabled="downloadBusy" @click="download('meeting.pdf')">
            下载 PDF
          </button>
        </div>
      </header>
      <div v-if="preview" class="meeting-stage">
        <nav class="pa-tabs meeting-tabs" aria-label="会议登记表页码">
          <button v-for="tab in tabs" :key="tab.page" type="button"
                  :class="{ 'is-active': activePage === tab.page }" :aria-pressed="activePage === tab.page"
                  @click="activePage = tab.page">{{ tab.label }}</button>
        </nav>
        <img class="meeting-paper" :class="{ 'meeting-photo-preview': activePage === 2 }" :src="preview"
             :alt="activePage === 2 ? '照片栏布局' : '会议登记表第 ' + (activePage + 1) + ' 页'">
      </div>
      <div v-else class="meeting-stage meeting-placeholder">
        <div>
          <PartyIcon name="file" :size="28" />
          <h3>{{ busy === 'render' ? '正在生成会议表' : '在这里核对会议表' }}</h3>
          <p>生成后可切换两页。会议照片位于第 2 页底部。</p>
        </div>
      </div>
    </section>
  </div>
  <PartyActualMeetingMaterials :photos="selected.map(photo => photo.id)" :attendance="confirmedAttendance"
                               :busy="!!busy || editingSignatures || processingSignatures" />
  </template>
</div>
</template>

<style scoped>
.meeting-heading { margin-bottom: 24px; }
.meeting-signatures { margin: 0 0 18px; }
.meeting-signatures summary { cursor: pointer; font-weight: 650; color: var(--pa-ink); }
.meeting-signatures summary small { margin-left: 10px; font-size: 12px; font-weight: 400; color: var(--pa-muted); }
.meeting-signatures[open] summary { margin-bottom: 14px; padding-bottom: 10px; border-bottom: 1px solid var(--pa-line); }
.meeting-grid { display: grid; grid-template-columns: minmax(250px, .75fr) minmax(0, 1.6fr); gap: 18px; align-items: start; }
.meeting-input { min-width: 0; }
.meeting-section-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.meeting-section-head h2 { margin: 0; color: var(--pa-ink); font-size: 17px; font-weight: 650; }
.meeting-help { color: var(--pa-muted); font-size: 12px; line-height: 1.65; margin: 7px 0 0; }
.meeting-drop { display: grid; justify-items: center; gap: 9px; padding: 21px 12px; margin-top: 14px; background: var(--pa-wash); border: 1px dashed #d7aca6; border-radius: 9px; }
.meeting-drop.is-dragging { border-color: var(--pa-red); background: var(--pa-soft); }
.meeting-drop span { color: var(--pa-muted); font-size: 12px; }
.meeting-example { margin-top: 12px; padding: 4px 0; border: 0; background: transparent; color: var(--pa-red-deep); font-size: 13px; text-decoration: underline; text-underline-offset: 3px; }
.meeting-photos { padding: 0; margin: 12px 0 0; list-style: none; }
.meeting-photos li { display: grid; grid-template-columns: 54px minmax(0, 1fr); align-items: center; gap: 6px 10px; padding: 11px 0; border-bottom: 1px solid var(--pa-line); }
.meeting-photos img { object-fit: contain; background: var(--pa-wash); border-radius: 5px; }
.meeting-photo-info { display: grid; gap: 3px; overflow-wrap: anywhere; }
.meeting-photo-info strong { font-size: 13px; font-weight: 600; }
.meeting-photo-info small { color: var(--pa-muted); font-size: 11px; }
.meeting-photo-info .meeting-warning { color: var(--pa-red-deep); }
.meeting-item-actions, .meeting-downloads { display: flex; flex-wrap: wrap; gap: 6px; }
.meeting-item-actions { grid-column: 2; }
.meeting-errors { padding-left: 28px; overflow-wrap: anywhere; }
.meeting-action { margin-top: 18px; }
.meeting-action .pa-button { width: 100%; }
.meeting-status { font-size: 12px; color: var(--pa-muted); }
.meeting-status:not(:empty) { margin-top: 8px; }
.meeting-preview { padding: 0; overflow: hidden; min-width: 0; }
.meeting-preview-head { padding: 16px 18px; }
.meeting-preview-head .meeting-help { margin: 3px 0 0; }
.meeting-stage { border-top: 1px solid var(--pa-line); background: var(--pa-wash); padding: 12px 16px 20px; }
.meeting-placeholder { min-height: 410px; display: grid; place-items: center; text-align: center; color: var(--pa-muted); }
.meeting-placeholder h3 { color: var(--pa-ink); font-size: 16px; margin: 10px 0 5px; }
.meeting-placeholder p { font-size: 12px; margin: 0; line-height: 1.6; }
.meeting-tabs { margin: 0 0 14px; }
.meeting-tabs button { padding-inline: 10px; }
.meeting-paper { display: block; max-width: 100%; width: min(100%, 720px); height: auto; margin: auto; box-shadow: 0 3px 16px #3e23151d; }
.meeting-photo-preview { background: var(--pa-paper); padding: 14px; border-radius: 4px; }
@media (max-width: 1050px) { .meeting-grid { grid-template-columns: 1fr; } .meeting-placeholder { min-height: 240px; } }
@media (max-width: 400px) { .meeting-preview-head, .meeting-stage { padding-inline: 12px; } }
</style>
